// Finds the beat in a stream of onsets and says when the next one is due.
//
//   onsets (8 s of them) ──► how far apart they repeat   = the beat's length
//                        └─► where a grid of that length fits best = when the beats are
//
// The older detector called every kick a beat and counted from wherever it happened to be. This
// keeps a grid: once the tempo is found the beats are predicted, so a change can be asked for
// before the beat instead of after it, and a missing kick does not lose the count.
//
// It does not know which beat is the first of a bar. Nothing in the sound says so reliably, so
// the caller decides where a bar starts (see `song-moments.ts`) and counts from `Beat.index`.

/** How much sound the tempo is worked out from. */
const WINDOW_SECONDS = 8
/** How often it is worked out again. */
const UPDATE_SECONDS = 0.25
// 200 and 60 beats a minute. Outside these a song is felt at half or double the number.
const SHORTEST_BEAT_SECONDS = 0.3
const LONGEST_BEAT_SECONDS = 1
// Where two tempos fit (60 and 120, say), the one nearer two beats a second wins, which is where
// most music is felt. `PRIOR_OCTAVES` is how firmly it prefers it: at this width a beat twice as
// long counts for a third as much. It has to be firm. On a real dance track the onsets repeated
// every two beats far better than every beat (a clap, a bass line), and with a gentler preference
// the clock moved between 64 and 128 all through the song. Half or double would still count
// bars, only at another pace. Changing between them is what loses the count.
const USUAL_BEAT_SECONDS = 0.5
const PRIOR_OCTAVES = 0.6
const TWO_BEATS_COUNT = 0.75
/** The least sound needed before a tempo is believed. */
const WARM_SECONDS = 4
// How well the onsets repeat at the beat's length, 0 to 1. On the test clips drums score 0.9,
// hats alone 0.7 and a voice near 0. The beat is steady after a second above the first number,
// and lost after three seconds under the second.
const LOCK = 0.3
const LOSE = 0.15
const LOCK_UPDATES = 4
const LOSE_UPDATES = 12
// A rise smaller than this is a held note wobbling, not something starting, and is left out. And
// without at least this many onsets a second there is nothing to find a beat in: a pad's ripple
// repeats neatly (it scored 0.5), and would otherwise pass for one.
const NOTICE_DB = 3
const SPARSE_ONSETS_A_SECOND = 0.75
// A new tempo within this share of the old one is the same tempo, drifting. A different one has
// to fit this much better than the one in use, this many times running, before the grid moves.
const SAME_TEMPO = 0.06
const RIVAL_FITS_BETTER = 1.3
const RIVAL_UPDATES = 4
// How much of a measured timing error is taken up each update. A grid that is off by more than
// a quarter of a beat, three times running, has slipped and is set again.
const NUDGE = 0.5
const SLIP = 0.25
const SLIP_UPDATES = 3

export type Beat = {
  /** Seconds on the audio clock. */
  time: number
  /** Counts up by one each beat for as long as the grid holds. */
  index: number
}

// A drum lands a hop early or late against a beat that is not a whole number of hops long, so the
// onsets are spread a little before they are compared with themselves.
const SPREAD = [1, 2, 3, 2, 1] as const
const SPREAD_SUM = 9

export function createBeatClock(hopSeconds: number) {
  const size = Math.round(WINDOW_SECONDS / hopSeconds)
  const shortest = Math.floor(SHORTEST_BEAT_SECONDS / hopSeconds)
  const longest = Math.ceil(LONGEST_BEAT_SECONDS / hopSeconds)
  const updateEvery = Math.max(1, Math.round(UPDATE_SECONDS / hopSeconds))
  const ring = new Float32Array(size)
  const recent = new Float32Array(size)
  const centred = new Float32Array(size)
  const repeats = new Float32Array(2 * longest + 3)
  let written = 0
  let sinceUpdate = 0
  /** The beat's length in seconds, or 0 before one is found. */
  let period = 0
  let confidence = 0
  let steady = false
  let strong = 0
  let weak = 0
  let rival = 0
  let rivalRuns = 0
  let slips = 0
  let next: number | undefined
  let index = 0

  /** How many onsets the window holds, counted by `unroll`. */
  let started = 0

  // Lays the onsets out oldest first, spread, and returns how many hops there are.
  function unroll() {
    const count = Math.min(written, size)
    started = 0
    for (let i = 0; i < count; i++) {
      recent[i] = ring[(written - count + i) % size] ?? 0
      if ((recent[i] ?? 0) > 0 && (i === 0 || recent[i - 1] === 0)) started += 1
    }

    for (let i = 0; i < count; i++) {
      let sum = 0
      for (let tap = 0; tap < SPREAD.length; tap++)
        sum += (SPREAD[tap] ?? 0) * (recent[i + tap - 2] ?? 0)
      centred[i] = sum / SPREAD_SUM
    }
    return count
  }

  // How strongly the onsets repeat `lag` hops apart, for every lag a beat or two beats could be.
  function measureRepeats(count: number) {
    let mean = 0
    for (let i = 0; i < count; i++) mean += centred[i] ?? 0
    mean /= count
    let power = 0
    for (let i = 0; i < count; i++) power += ((centred[i] ?? 0) - mean) ** 2
    power /= count
    for (let lag = shortest - 1; lag < repeats.length; lag++) {
      let sum = 0
      for (let i = lag; i < count; i++)
        sum += ((centred[i] ?? 0) - mean) * ((centred[i - lag] ?? 0) - mean)
      repeats[lag] = power > 0 && count > lag ? sum / (count - lag) / power : 0
    }
  }

  // A beat is believed more when two beats apart repeats as well, and when it is near the usual.
  // Two beats count for nearly as much as one: where the onsets only fall on every other beat
  // (an intro with a clap and no kick), the beat is still half of what repeats.
  const score = (lag: number) =>
    ((repeats[lag] ?? 0) + TWO_BEATS_COUNT * (repeats[2 * lag] ?? 0)) *
    Math.exp(-0.5 * (Math.log2((lag * hopSeconds) / USUAL_BEAT_SECONDS) / PRIOR_OCTAVES) ** 2)

  // The top of a curve through three points: how far from the middle one, -0.5 to 0.5.
  function peakOffset(before: number, at: number, after: number) {
    const bend = before - 2 * at + after
    return bend < 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (before - after)) / bend)) : 0
  }

  /**
   * The beat's length in hops, to a fraction, how well it fits, and how well the onsets repeat at
   * it. The repeat is taken at one beat or at two, whichever is better: music whose onsets fall
   * on every other beat still has a beat.
   */
  function findTempo() {
    let best = shortest
    for (let lag = shortest; lag <= longest; lag++) if (score(lag) > score(best)) best = lag
    const offset = peakOffset(score(best - 1), score(best), score(best + 1))
    const repeat = Math.max(0, repeats[best] ?? 0, repeats[2 * best] ?? 0)
    return { hops: best + offset, fit: score(best), repeat: Math.min(1, repeat) }
  }

  // The newest onsets `back` hops ago, between whole hops.
  function onsetAt(count: number, back: number) {
    const at = count - 1 - back
    if (at < 0) return 0
    const whole = Math.floor(at)
    const part = at - whole
    return (centred[whole] ?? 0) * (1 - part) + (centred[whole + 1] ?? 0) * part
  }

  /** How many hops ago the latest beat was: the offset at which a grid of `hops` fits best. */
  function findPhase(count: number, hops: number) {
    const fit = (offset: number) => {
      let sum = 0
      for (let back = offset; back < count; back += hops) sum += onsetAt(count, back)
      return sum
    }
    let best = 0
    let bestFit = -1
    const offsets = Math.ceil(hops)
    for (let offset = 0; offset < offsets; offset++) {
      const value = fit(offset)
      if (value > bestFit) {
        best = offset
        bestFit = value
      }
    }
    // The offsets wrap: one before 0 is the far end of the beat.
    const before = fit((best - 1 + offsets) % offsets)
    const after = fit((best + 1) % offsets)
    return best + peakOffset(before, bestFit, after)
  }

  function update(time: number) {
    const count = unroll()
    if (count * hopSeconds < WARM_SECONDS) return
    measureRepeats(count)
    const tempo = findTempo()
    const found = tempo.hops * hopSeconds
    const sparse = started < SPARSE_ONSETS_A_SECOND * count * hopSeconds
    confidence = sparse ? 0 : tempo.repeat
    strong = confidence >= LOCK ? strong + 1 : 0
    weak = confidence < LOSE ? weak + 1 : 0
    if (!steady && strong >= LOCK_UPDATES) steady = true
    if (steady && weak >= LOSE_UPDATES) steady = false
    if (confidence < LOSE) return

    const inUse = Math.round(period / hopSeconds)
    const holds =
      steady &&
      Math.max(score(inUse - 1), score(inUse), score(inUse + 1)) * RIVAL_FITS_BETTER >= tempo.fit
    if (period === 0 || Math.abs(found - period) <= SAME_TEMPO * period) {
      period = period === 0 ? found : period + NUDGE * (found - period)
      rivalRuns = 0
    } else if (holds) {
      // Another tempo fits a little better this time, but the one in use still fits. Stay.
      rivalRuns = 0
    } else {
      // Another tempo fits clearly better. It has to keep winning before the grid follows.
      rivalRuns = Math.abs(found - rival) <= SAME_TEMPO * found ? rivalRuns + 1 : 1
      rival = found
      if (rivalRuns < RIVAL_UPDATES && steady) return
      period = found
      rivalRuns = 0
      next = undefined
    }

    const latest = time - findPhase(count, period / hopSeconds) * hopSeconds
    if (next === undefined) {
      next = latest + period
      while (next <= time) next += period
      slips = 0
      return
    }
    // How far the grid is from the beat just measured, at most half a beat either way.
    let error = (latest - next) % period
    if (error > period / 2) error -= period
    if (error < -period / 2) error += period
    slips = Math.abs(error) > SLIP * period ? slips + 1 : 0
    if (slips >= SLIP_UPDATES) {
      next += error
      slips = 0
    } else if (Math.abs(error) <= SLIP * period) next += NUDGE * error
    while (next <= time - period / 2) next += period
  }

  return {
    /**
     * Feeds one hop's onset strength, at `time` on the audio clock. Returns the beat that passed
     * in this hop, if one did.
     */
    step(time: number, onset: number): Beat | undefined {
      ring[written % size] = onset >= NOTICE_DB ? onset : 0
      written += 1
      if (++sinceUpdate >= updateEvery) {
        sinceUpdate = 0
        update(time)
      }
      if (next === undefined || time < next) return undefined
      const beat = { time: next, index }
      index += 1
      next += period
      return beat
    },
    /** The beat that is coming, once there is a grid. */
    upcoming(): Beat | undefined {
      return next === undefined ? undefined : { time: next, index }
    },
    /** Whether the beat is steady enough to count bars on. */
    get steady() {
      return steady
    },
    /** Seconds from one beat to the next, or 0 before a tempo is found. */
    get period() {
      return period
    },
    /** How well the onsets repeat at the beat's length, 0 to 1. */
    get confidence() {
      return confidence
    },
  }
}

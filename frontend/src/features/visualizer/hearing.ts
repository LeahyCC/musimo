// What the visualizer hears of the song, for "Follow the song".
//
//   samples ──► five bands ──► level per band, every 512 samples (a hop, about 11 ms)
//                                   │
//                                   ├─► onset: how hard something just started, over all bands
//                                   └─► a hit: the low end coming back well above where it was
//
// The older detector reads four bins of a 21 ms spectrum once a frame. Two low notes held
// together ripple in those bins, and it took the ripple for a kick. Here each band's power is
// added up over every sample in a hop, so nothing is missed between frames, and a rise only counts
// when it clears the last few hops, which a ripple does not.
//
// Everything is in decibels against the sound's own recent level, so the volume slider does not
// move anything until the sound is down near silence.

/** Samples in one hop. At 48 kHz that is 10.7 ms, short enough to place a kick. */
export const HOP_SAMPLES = 512

// Where each band ends, in hertz: the kick and bass, the low mids, the mids, the presence range,
// and everything above (hats and cymbals).
const BAND_EDGES = [40, 150, 500, 2000, 6000] as const
export const BAND_COUNT = BAND_EDGES.length

// Quieter than this is silence, or the noise under it.
const FLOOR_DB = -120
export const SILENT_DB = -75
// A band must rise this far above its last few hops to count, and no single band counts for more
// than the cap, or the first note after silence would outweigh every beat after it.
const ONSET_MARGIN_DB = 1.5
const ONSET_CAP_DB = 24
/** Hops a rise is measured against: about 32 ms, one turn of the slowest ripple worth ignoring. */
const ONSET_LOOKBACK = 3

type Filter = (sample: number) => number

/** A two-pole filter (the Audio EQ Cookbook's). `q` sets how sharp the corner or the peak is. */
export function biquad(
  kind: 'lowpass' | 'highpass' | 'bandpass',
  freq: number,
  q: number,
  rate: number,
): Filter {
  const turn = (2 * Math.PI * Math.min(freq, rate * 0.45)) / rate
  const cos = Math.cos(turn)
  const alpha = Math.sin(turn) / (2 * q)
  let b0 = alpha
  let b1 = 0
  let b2 = -alpha
  if (kind === 'lowpass') {
    b0 = (1 - cos) / 2
    b1 = 1 - cos
    b2 = b0
  } else if (kind === 'highpass') {
    b0 = (1 + cos) / 2
    b1 = -(1 + cos)
    b2 = b0
  }
  const a0 = 1 + alpha
  const a1 = (-2 * cos) / a0
  const a2 = (1 - alpha) / a0
  b0 /= a0
  b1 /= a0
  b2 /= a0
  let x1 = 0
  let x2 = 0
  let y1 = 0
  let y2 = 0
  return (sample) => {
    const out = b0 * sample + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2
    x2 = x1
    x1 = sample
    y2 = y1
    y1 = out
    return out
  }
}

function bandFilters(rate: number): Filter[] {
  return BAND_EDGES.map((low, band) => {
    const high = BAND_EDGES[band + 1]
    // The top band is everything above its edge, so it works at any sample rate.
    if (high === undefined) return biquad('highpass', low, Math.SQRT1_2, rate)
    const centre = Math.sqrt(low * high)
    return biquad('bandpass', centre, centre / (high - low), rate)
  })
}

const decibels = (power: number) => Math.max(FLOOR_DB, 10 * Math.log10(power + 1e-12))

/** One hop of sound: when it ended, how loud each band was, and how loud the whole was. */
export type Hop = {
  /** Seconds on the audio clock at the end of the hop. */
  time: number
  /** Decibels per band, lowest band first. The array is reused: copy it to keep it. */
  bands: Float32Array
  /** Decibels over the whole sound. */
  level: number
}

/**
 * Splits the sound into bands and reports each hop. `listen` is given the analyser's newest
 * samples every frame; frames overlap, so it works out which samples are new from `end`, the
 * count of samples played so far (the audio clock times the sample rate).
 */
export function createEar(rate: number) {
  const filters = bandFilters(rate)
  const sums = new Float64Array(BAND_COUNT)
  const bands = new Float32Array(BAND_COUNT)
  // The next sample to hear, counted from the start of the audio clock. Hops sit on whole
  // multiples of HOP_SAMPLES on that clock, so a hop's time needs no bookkeeping.
  let heard: number | undefined

  return {
    listen(window: Float32Array, end: number, onHop: (hop: Hop) => void) {
      const start = end - window.length
      // The first call, or a stalled tab: samples were lost, so pick up at the next whole hop.
      if (heard === undefined || heard < start) heard = Math.ceil(start / HOP_SAMPLES) * HOP_SAMPLES
      while (heard + HOP_SAMPLES <= end) {
        sums.fill(0)
        let whole = 0
        for (let i = heard - start; i < heard - start + HOP_SAMPLES; i++) {
          const sample = window[i] ?? 0
          whole += sample * sample
          for (let band = 0; band < BAND_COUNT; band++) {
            const value = filters[band]?.(sample) ?? 0
            sums[band] = (sums[band] ?? 0) + value * value
          }
        }
        heard += HOP_SAMPLES
        for (let band = 0; band < BAND_COUNT; band++)
          bands[band] = decibels((sums[band] ?? 0) / HOP_SAMPLES)
        onHop({ time: heard / rate, bands, level: decibels(whole / HOP_SAMPLES) })
      }
    },
  }
}

/** What one hop added up to. */
export type Onset = {
  /** How hard something just started: decibels of rise, summed over the bands. 0 for nothing. */
  strength: number
  /** The same for the lowest band alone: a kick or a bass note. */
  low: number
}

/**
 * Turns band levels into onsets. A band counts when it is louder than each of its last few hops
 * by a margin, so a held note that wobbles adds nothing and a drum adds its whole jump.
 */
export function createOnsets() {
  const past = new Float32Array(BAND_COUNT * ONSET_LOOKBACK).fill(FLOOR_DB)
  let slot = 0

  return (bands: Float32Array): Onset => {
    let strength = 0
    let low = 0
    for (let band = 0; band < BAND_COUNT; band++) {
      const level = bands[band] ?? FLOOR_DB
      let before = FLOOR_DB
      for (let back = 0; back < ONSET_LOOKBACK; back++)
        before = Math.max(before, past[band * ONSET_LOOKBACK + back] ?? FLOOR_DB)
      past[band * ONSET_LOOKBACK + slot] = level
      if (level < SILENT_DB) continue
      const rise = Math.min(ONSET_CAP_DB, level - Math.max(before, SILENT_DB) - ONSET_MARGIN_DB)
      if (rise <= 0) continue
      strength += rise
      if (band === 0) low = rise
    }
    slot = (slot + 1) % ONSET_LOOKBACK
    return { strength, low }
  }
}

// How long the watch remembers how hard the low end has been hitting.
const HIT_MEMORY_SECONDS = 4
// A hit is a low onset that lands this many decibels above the hardest the low end has hit
// lately. A kick in a groove lands level with the ones before it. A drop lands well above the
// build before it, though not by much: on a real song the build's low end peaked 9 dB under the
// drop's, so this cannot ask for silence first.
const HIT_RISE_DB = 6
const HIT_ONSET_DB = 6
/** A kick takes a hop or two to reach its peak, so the rise may come this many hops after the onset. */
const HIT_WINDOW_HOPS = 3

/**
 * Watches the low end for a hit: the bass and kick arriving well above where they have been, the
 * way a drop lands. Returns true on the hop it happens, once for each onset.
 *
 * It compares peaks with peaks. An average would take a third of a second to show the rise, and
 * by then the drop has gone by.
 */
export function createHitWatch(hopSeconds: number) {
  const fade = Math.exp(-hopSeconds / HIT_MEMORY_SECONDS)
  const rise = 10 ** (HIT_RISE_DB / 10)
  /** The hardest the low end has hit lately, as power, fading with time. */
  let peak = 0
  /** That peak as it stood when the onset now being judged began, and the hops since. */
  let before = 0
  let age = Infinity
  // Nothing is a hit until there is a past to compare with: the first notes of a song are not.
  let run = 0

  return (lowDecibels: number, lowOnset: number): boolean => {
    const power = 10 ** (lowDecibels / 10)
    run += hopSeconds
    if (lowOnset >= HIT_ONSET_DB) {
      before = peak
      age = 0
    } else age += 1
    const hit =
      age <= HIT_WINDOW_HOPS &&
      run >= HIT_MEMORY_SECONDS &&
      lowDecibels >= SILENT_DB &&
      power >= before * rise
    peak = Math.max(power, peak * fade)
    // One hit an onset: the hops after it are the same kick still rising.
    if (hit) age = Infinity
    return hit
  }
}

// "Follow the song": decides when the visualizer moves, from the song's shape and its beat.
//
//   song map ──► which part this is, and when the next one starts
//   listener ──► the beat, a hit, whether there is a beat at all
//                     │
//     a part starts ──► new picture          (on a hit at a drop: the loud pile, a quick melt)
//     every 8 bars  ──► new picture          (16 in a quiet part and in the outro)
//     every 4 bars  ──► new split            (full parts only; nothing to load, so it is instant)
//     a build       ──► nothing: the picture holds until the drop
//     no beat       ──► a new picture every 22 to 28 s, slowly, on a phrase when one starts
//
// Bars are counted from where a part starts, since that is where a phrase starts. The sound does
// not say which beat is the first of a bar, so between those points the count is a guess that is
// right about the beat and may be off about the bar.
//
// `music-moments.ts` is the older detector, which paces by how far through the song it is. It
// stays the default, and is what someone who asked for less motion gets.
import { createBeatClock } from './beat-clock'
import type { Beat } from './beat-clock'
import { createEar, createHitWatch, createOnsets, HOP_SAMPLES, SILENT_DB } from './hearing'
import type { Hop } from './hearing'
import { sectionAt } from './song-map'
import type { SectionKind, SongMap } from './song-map'
import type { Scene } from './visualizer-scenes'

/** What was heard since the last frame. */
export type Sound = {
  /** Seconds on the audio clock at the newest hop. */
  time: number
  /** False in silence. */
  sounding: boolean
  /** The beat that passed since the last frame, and the one that is coming. */
  beat?: Beat
  upcoming?: Beat
  /** Whether there is a beat steady enough to count on, and for how many seconds there has been. */
  steady: boolean
  steadyFor: number
  /** Seconds from one beat to the next, or 0 with no tempo yet. */
  period: number
  /** The low end just came back well above where it was. */
  hit: boolean
  /** Something started clearly: a note after a gap, a chord, a drum. */
  struck: boolean
  /** Things starting, a second: how busy the sound is. */
  busy: number
}

// An onset this strong is something starting, for counting how busy the sound is, and one this
// strong is plain enough to land a change on where there is no beat.
const BUSY_ONSET_DB = 6
const STRUCK_ONSET_DB = 12
const BUSY_SECONDS = 4
/** This long under the silent level is silence. */
const SILENCE_SECONDS = 0.5

/**
 * Hears the sound and keeps what the detector needs. Live, `listen` is given the analyser's
 * samples each frame; a recorded trace is replayed through `hear`. `take` hands over what was
 * heard since it was last called.
 */
export function createListener(rate: number) {
  const hopSeconds = HOP_SAMPLES / rate
  const ear = createEar(rate)
  const onsets = createOnsets()
  const hitWatch = createHitWatch(hopSeconds)
  const clock = createBeatClock(hopSeconds)
  const busyStep = 1 - Math.exp(-hopSeconds / BUSY_SECONDS)
  let time = 0
  let lastLoud = -Infinity
  let beat: Beat | undefined
  let hit = false
  let struck = false
  let busy = 0
  let wasStrong = false
  let steadySince: number | undefined

  const hear = (hop: Hop) => {
    time = hop.time
    if (hop.level >= SILENT_DB) lastLoud = time
    const onset = onsets(hop.bands)
    if (hitWatch(hop.bands[0] ?? SILENT_DB, onset.low)) hit = true
    beat = clock.step(time, onset.strength) ?? beat
    if (onset.strength >= STRUCK_ONSET_DB) struck = true
    const strong = onset.strength >= BUSY_ONSET_DB
    busy += ((strong && !wasStrong ? 1 / hopSeconds : 0) - busy) * busyStep
    wasStrong = strong
    if (!clock.steady) steadySince = undefined
    else steadySince ??= time
  }

  return {
    /** `tap` is given each hop as it is heard, for a trace. */
    listen(window: Float32Array, end: number, tap?: (hop: Hop) => void) {
      ear.listen(window, end, (hop) => {
        hear(hop)
        tap?.(hop)
      })
    },
    hear,
    take(): Sound {
      const sound: Sound = {
        time,
        sounding: time - lastLoud < SILENCE_SECONDS,
        beat,
        upcoming: clock.upcoming(),
        steady: clock.steady,
        steadyFor: steadySince === undefined ? 0 : time - steadySince,
        period: clock.period,
        hit,
        struck,
        busy,
      }
      beat = undefined
      hit = false
      struck = false
      return sound
    },
  }
}

export type SongMoment =
  /** A new preset from the pile that fits, melting in over `blend` seconds. */
  | { kind: 'preset'; scene: Scene; blend: number }
  /** The same two presets, split along a new line. */
  | { kind: 'split' }

export type SongOptions = {
  /** Bars between pictures in a full part, and in a quiet part or the outro. */
  fullBars: number
  quietBars: number
  /** Bars between new splits in a full part. */
  splitBars: number
  /**
   * With no beat to count: seconds from one picture until the next is wanted, and how much longer
   * it may wait for something to start (a phrase, a chord) so it lands there.
   */
  driftSeconds: number
  driftWaitSeconds: number
  /** The least time from one picture to the next, and the least in the outro. */
  gapSeconds: number
  outroGapSeconds: number
  /** The least time from any picture to one a hit asks for, and to the next after one by hand. */
  hitGapSeconds: number
  handGapSeconds: number
  /** A beat must have held this long before bars are counted on it. */
  trustSeconds: number
  /**
   * No scheduled picture this close before a new part, since that part's own picture is coming,
   * and no picture for a new part this soon after another.
   */
  clearSeconds: number
  blendDrop: number
  blendFull: number
  blendQuiet: number
}

export const SONG_DEFAULTS: SongOptions = {
  fullBars: 8,
  quietBars: 16,
  splitBars: 4,
  driftSeconds: 22,
  driftWaitSeconds: 6,
  gapSeconds: 2,
  outroGapSeconds: 8,
  hitGapSeconds: 8,
  handGapSeconds: 8,
  // About four bars: long enough that a pad's ripple, which can pass for a beat for a few
  // seconds while two chords cross, is not counted on.
  trustSeconds: 8,
  clearSeconds: 4,
  blendDrop: 0.35,
  blendFull: 0.9,
  blendQuiet: 2.7,
}

const BEATS_IN_BAR = 4
// A jump in the song's position bigger than this is a seek, not playback.
const SEEK_SECONDS = 2
// A new song's first note reads as a hit against the silence before it. It is not one.
const SETTLE_SECONDS = 3
// Things starting a second. On the test clips a pad scores 0.1, a solo voice 0.5 and strummed
// strings 3 or more, so anything over one a second has something struck in it.
const SOME_DRUMS = 1
// With no map, sound this busy is treated as a full part, and anything calmer as quiet.
const BUSY_ENOUGH = 2.5
// No two moments of any kind closer than this, so nothing can flash faster than once a second.
const FLASH_SECONDS = 1

export function createSongDetector(options: SongOptions = SONG_DEFAULTS) {
  let map: SongMap | undefined
  /** The last section whose start has been dealt with. */
  let handled = 0
  let lastPosition = 0
  /** `Beat.index` of a beat that starts a bar. Bars and phrases are counted from it. */
  let anchor: number | undefined
  /** The newest beat a scheduled change has been decided for. */
  let decided = -1
  let lastBeat: Beat | undefined
  let lastPicture = -Infinity
  let lastMoment = -Infinity
  /** No scheduled picture before this: the last one is still melting, or was just chosen. */
  let waitUntil = 0
  /** When the sound last started after a silence, and when this song's sound first did. */
  let soundFrom: number | undefined
  let songFrom: number | undefined
  let wasSounding = false
  // How far ahead of a beat to ask, in seconds, so the picture lands on it: a preset takes a
  // moment to load, and the sound reaches the ear a moment after it is analysed.
  const lead = { preset: 0, split: 0 }
  let kind: SectionKind = 'quiet'
  let build: number | undefined

  // The beat nearest `now`: the one bars are counted from when a part starts here.
  function nearestBeat(sound: Sound) {
    const coming = sound.upcoming
    if (!lastBeat) return coming?.index
    if (coming && coming.time - sound.time < sound.time - lastBeat.time) return coming.index
    return lastBeat.index
  }

  function picture(sound: Sound, scene: Scene, blend: number, gap: number): SongMoment {
    lastPicture = sound.time
    lastMoment = sound.time
    waitUntil = sound.time + Math.max(blend, gap)
    return { kind: 'preset', scene, blend }
  }

  // A part starting here: bars count from this beat.
  function startPart(sound: Sound, scene: Scene, blend: number) {
    anchor = nearestBeat(sound)
    return picture(sound, scene, blend, options.gapSeconds)
  }

  /** The change a new part asks for, once it is time, or undefined to keep waiting. */
  function atBoundary(sound: Sound, index: number, position: number): SongMoment | undefined {
    const section = map?.sections[index]
    if (!map || !section) return undefined
    const into = position - section.start
    // A build changes nothing: the picture holds until the drop.
    if (section.kind === 'build') {
      if (into >= 0) handled = index
      return undefined
    }
    const calm = section.kind === 'quiet' || section.outro
    const scene: Scene = calm ? 'soft' : 'pulse'
    const blend = calm ? options.blendQuiet : options.blendFull
    if (sound.time - lastMoment < FLASH_SECONDS) {
      if (into > map.slack) handled = index
      return undefined
    }

    // A drop is cut on the hit itself. The map says roughly where; the sound says exactly when.
    if (section.drop && sound.hit) {
      handled = index
      return startPart(sound, 'hard', options.blendDrop)
    }

    // A picture that has only just changed (a hit the map placed late, a change by hand) stands
    // in for this one.
    if (sound.time - lastPicture < options.clearSeconds) {
      if (into >= 0) handled = index
      return undefined
    }
    // Otherwise on the beat nearest the boundary, a little later for a drop so its hit can come.
    const from = section.drop ? map.slack / 2 : 0
    const beat = [lastBeat, sound.upcoming].find(
      (candidate) =>
        candidate !== undefined &&
        candidate.index > decided &&
        position + (candidate.time - sound.time) >= section.start + from - sound.period / 2 &&
        sound.time >= candidate.time - lead.preset,
    )
    const late = into > (sound.steady ? map.slack : from)
    if (!(sound.steady && beat) && !late) return undefined
    handled = index
    if (beat) decided = beat.index
    // A drop whose first kick is no harder than the build's (the low end fills in under it
    // instead) is still a drop, as long as the sound has drums in it: a steady beat, or one too
    // broken to count (drum and bass) with things still starting in it. Strings that swell to a
    // peak get an ordinary change.
    const drums = sound.steady || sound.busy >= SOME_DRUMS
    if (section.drop && drums) return startPart(sound, 'hard', options.blendDrop)
    return startPart(sound, scene, blend)
  }

  /** The change a bar line asks for, if this beat is one that is due. */
  function onTheBar(sound: Sound, clear: boolean, outro: boolean): SongMoment | undefined {
    if (anchor === undefined) return undefined
    // The outro winds down like a quiet part, even while its beat carries on.
    const calm = kind === 'quiet' || outro
    const every = calm ? options.quietBars : options.fullBars
    for (const beat of [lastBeat, sound.upcoming]) {
      if (!beat || beat.index <= decided) continue
      const count = beat.index - anchor
      const bars = count / BEATS_IN_BAR
      const due = count > 0 && Number.isInteger(bars)
      const wanted = due && bars % every === 0 ? 'preset' : 'split'
      if (!due || (wanted === 'split' && (calm || bars % options.splitBars !== 0))) {
        if (beat === lastBeat) decided = beat.index
        continue
      }
      if (sound.time < beat.time - lead[wanted]) continue
      decided = beat.index
      if (wanted === 'split') {
        lastMoment = sound.time
        return { kind: 'split' }
      }
      const gap = outro ? options.outroGapSeconds : options.gapSeconds
      if (!clear || sound.time < waitUntil || sound.time - lastPicture < gap) continue
      return picture(
        sound,
        calm ? 'soft' : 'pulse',
        calm ? options.blendQuiet : options.blendFull,
        gap,
      )
    }
    return undefined
  }

  return {
    /** A new song has started: the sections, the bars and the wait for a first picture begin again. */
    newSong() {
      map = undefined
      handled = 0
      anchor = undefined
      soundFrom = undefined
      songFrom = undefined
    },
    /**
     * The song's map, when its waveform arrives, which can be some way into the song. Parts that
     * have already gone by are not played catch-up on.
     */
    setMap(next: SongMap | undefined) {
      map = next
      handled = next ? sectionAt(next, lastPosition).index : 0
    },
    /** How far ahead of a beat to ask for each kind of change, in seconds. Negative waits. */
    setLead(preset: number, split: number) {
      lead.preset = preset
      lead.split = split
    },
    /** A change made by hand at `now`: the next scheduled one waits for it. */
    restart(now: number, blendSeconds = 0) {
      lastPicture = now
      lastMoment = now
      waitUntil = now + Math.max(blendSeconds, options.handGapSeconds)
    },
    /** The part of the song playing, how far through a build it is, and the bar count. */
    where(sound: Sound) {
      const counted = anchor !== undefined && lastBeat !== undefined && sound.period > 0
      return {
        kind,
        build,
        /** Bars since the count began, with the part of a bar played, when there is a count. */
        bars: counted
          ? ((lastBeat?.index ?? 0) - (anchor ?? 0)) / BEATS_IN_BAR +
            (sound.time - (lastBeat?.time ?? 0)) / sound.period / BEATS_IN_BAR
          : undefined,
      }
    },
    /**
     * Takes what was heard this frame and where the song is, in seconds. Returns the change to
     * make, or undefined for none.
     */
    sample(sound: Sound, position: number): SongMoment | undefined {
      const now = sound.time
      if (sound.beat) lastBeat = sound.beat
      if (!sound.sounding) {
        wasSounding = false
        return undefined
      }

      if (!wasSounding || soundFrom === undefined) {
        // After a silence the count starts again: what follows a gap is usually a first beat.
        wasSounding = true
        soundFrom = now
        anchor = undefined
      }
      songFrom ??= now
      const trusted = sound.steady && sound.steadyFor >= options.trustSeconds && sound.period > 0
      // Until a part starts, bars count from the first sound, which is nearly always a first beat.
      if (anchor === undefined && trusted && lastBeat)
        anchor = lastBeat.index - Math.round((lastBeat.time - soundFrom) / sound.period)

      const here = map ? sectionAt(map, position) : undefined
      if (Math.abs(position - lastPosition) > SEEK_SECONDS) handled = here?.index ?? 0
      lastPosition = position
      const section = here?.section
      kind = section?.kind ?? (sound.busy >= BUSY_ENOUGH ? 'full' : 'quiet')
      build =
        section?.kind === 'build'
          ? (position - section.start) / (section.end - section.start)
          : undefined

      const next = map && here ? map.sections[here.index + 1] : undefined
      if (map && here) {
        let boundary: number | undefined
        if (here.index > handled) boundary = here.index
        else if (next && position >= next.start - map.slack) boundary = here.index + 1
        const moment = boundary === undefined ? undefined : atBoundary(sound, boundary, position)
        if (moment) return moment
        // Waiting on a boundary: nothing else may cut in front of it.
        if (boundary !== undefined && boundary > handled) return undefined
      }

      if (now - lastMoment < FLASH_SECONDS) return undefined
      // A hit the map did not expect is still the bass coming back.
      const settled = now - soundFrom >= SETTLE_SECONDS
      if (sound.hit && settled && now - lastPicture >= options.hitGapSeconds && now >= waitUntil)
        return startPart(sound, 'hard', options.blendDrop)
      if (kind === 'build') return undefined

      const clear = next === undefined || next.start - position > options.clearSeconds
      if (!trusted) {
        // No beat to count, so the picture drifts: a new one every so often, measured from the
        // last one, or from when the song began for the first.
        const since = now - Math.max(lastPicture, songFrom)
        if (!clear || since < options.driftSeconds || now < waitUntil) return undefined
        if (!sound.struck && since < options.driftSeconds + options.driftWaitSeconds)
          return undefined
        // Busy sound with no beat found still wants a picture that moves. A pad or a voice, or a
        // quiet part, does not.
        const calm = kind === 'quiet' || sound.busy < BUSY_ENOUGH
        return picture(
          sound,
          calm ? 'soft' : 'pulse',
          calm ? options.blendQuiet : options.blendFull,
          options.gapSeconds,
        )
      }
      return onTheBar(sound, clear, section?.outro ?? false)
    },
  }
}

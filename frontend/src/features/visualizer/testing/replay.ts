// Plays a clip through a detector the way the stage would, a frame at a time, and measures what
// came out. Both detectors go through here, so their numbers can be put side by side.
import { bassBands } from '../../player/audio-graph'
import { createMomentDetector, MOMENT_DEFAULTS } from '../music-moments'
import type { MomentOptions } from '../music-moments'
import { mapSong } from '../song-map'
import { createListener, createSongDetector, SONG_DEFAULTS } from '../song-moments'
import type { SongOptions } from '../song-moments'
import { createAnalyserModel } from './analyser-model'
import { CLIP_RATE } from './clips'
import type { Clip } from './clips'
import { waveformOf } from './waveform-model'

/** A change a detector asked for: a whole new picture, or a new split of the same two presets. */
export type Change = { at: number; kind: 'preset' | 'split'; scene?: string; blend?: number }

const FPS = 60
// What `audio-graph.ts` gives the older detector: a 1024 sample analyser, bins 1 to 4.
const CLASSIC_FFT = 1024
const CLASSIC_BINS = [1, 5] as const
/** The samples the newer detector's analyser holds (`EAR_SAMPLES` in `audio-graph.ts`). */
const LISTEN_WINDOW = 16384

/** The older detector on `clip`. It is restarted a frame after each change, as the stage does. */
export function replayClassic(clip: Clip, options: MomentOptions = MOMENT_DEFAULTS): Change[] {
  const detector = createMomentDetector(options)
  const analyser = createAnalyserModel(CLASSIC_FFT)
  const bins = new Uint8Array(CLASSIC_FFT / 2)
  const previous = new Float64Array(CLASSIC_FFT / 2)
  const changes: Change[] = []
  let restart: number | undefined
  for (let frame = 0; frame / FPS < clip.length; frame++) {
    const seconds = frame / FPS
    const now = seconds * 1000
    if (restart !== undefined) detector.restart(now, restart)
    restart = undefined
    analyser.byteFrequencyData(clip.samples, Math.round(seconds * CLIP_RATE), bins)
    const { level, flux } = bassBands(bins, previous, CLASSIC_BINS[0], CLASSIC_BINS[1])
    const moment = detector.sample(level, now, seconds / clip.length, flux)
    if (!moment) continue
    changes.push({ at: seconds, kind: 'preset', scene: moment.scene, blend: moment.blend })
    restart = moment.blend
  }
  return changes
}

/**
 * "Follow the song" on `clip`, with the map the server's waveform would give. `fps` is how often
 * the stage draws; `map: false` is a song whose waveform has not arrived.
 */
export function replaySong(
  clip: Clip,
  {
    options = SONG_DEFAULTS,
    fps = FPS,
    map = true,
  }: { options?: SongOptions; fps?: number; map?: boolean } = {},
): Change[] {
  const listener = createListener(CLIP_RATE)
  const detector = createSongDetector(options)
  const waveform = waveformOf(clip)
  detector.newSong()
  detector.setMap(map ? mapSong(waveform.peaks, waveform.bands, clip.length) : undefined)
  const changes: Change[] = []
  for (let frame = 1; frame / fps <= clip.length; frame++) {
    const end = Math.round((frame / fps) * CLIP_RATE)
    listener.listen(clip.samples.subarray(Math.max(0, end - LISTEN_WINDOW), end), end)
    const sound = listener.take()
    // The clip starts when the audio clock does, so the clock is also where the song is.
    const moment = detector.sample(sound, sound.time)
    if (moment) changes.push({ at: frame / fps, ...moment })
  }
  return changes
}

const nearest = (times: readonly number[], at: number) =>
  times.reduce((best, time) => Math.min(best, Math.abs(time - at)), Infinity)

/** Whole new pictures only: a new split keeps both presets. */
export const pictures = (changes: readonly Change[]) =>
  changes.filter((change) => change.kind === 'preset')

/** The longest stretch with no new picture, in seconds, counting both ends of the clip. */
export function longestWait(changes: readonly Change[], length: number) {
  const edges = [0, ...pictures(changes).map((change) => change.at), length]
  return Math.max(...edges.slice(1).map((edge, i) => edge - (edges[i] ?? 0)))
}

/** The shortest time between two new pictures from `from` to `to`, or Infinity for fewer than two. */
export function shortestGap(changes: readonly Change[], from = 0, to = Infinity) {
  const times = pictures(changes)
    .map((change) => change.at)
    .filter((at) => at >= from && at < to)
  return Math.min(Infinity, ...times.slice(1).map((time, i) => time - (times[i] ?? 0)))
}

/** The most changes of any kind inside one second. */
export function mostInOneSecond(changes: readonly Change[]) {
  const times = changes.map((change) => change.at)
  return Math.max(0, ...times.map((time) => times.filter((t) => t >= time && t < time + 1).length))
}

/** New pictures a minute from `from` to `to`. */
export const perMinute = (changes: readonly Change[], from: number, to: number) =>
  (pictures(changes).filter((change) => change.at >= from && change.at < to).length * 60) /
  (to - from)

/**
 * Of the changes the music's pace asked for (every picture that is not a big hit), how many
 * landed within `within` seconds of one of `lines`.
 */
export function landedOn(changes: readonly Change[], lines: readonly number[], within = 0.05) {
  const paced = pictures(changes).filter((change) => change.scene !== 'hard')
  return {
    on: paced.filter((change) => nearest(lines, change.at) <= within).length,
    of: paced.length,
  }
}

/** The big hit nearest `at`, when one landed within `within` seconds of it. */
export const hardPickNear = (changes: readonly Change[], at: number, within: number) =>
  changes.find((change) => change.scene === 'hard' && Math.abs(change.at - at) <= within)

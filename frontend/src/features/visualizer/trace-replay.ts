// Plays a recorded trace back through a detector, and scores the result against the marks the
// person watching tapped. A replay proves timing only: whether it feels right is still someone
// watching the song.
import { BAND_COUNT } from './hearing'
import { createMomentDetector, MOMENT_DEFAULTS } from './music-moments'
import { mapSong } from './song-map'
import { createListener, createSongDetector } from './song-moments'
import type { Scene } from './visualizer-scenes'
import type { TraceSong } from './visualizer-trace'

/** A change a replay came up with, at `position` seconds into the song. */
export type ReplayedChange = { position: number; kind: 'preset' | 'split'; scene?: Scene }

/** The older detector on a recorded song. Restarted a frame after each change, as the stage does. */
export function replayClassic(song: TraceSong, options = MOMENT_DEFAULTS): ReplayedChange[] {
  const detector = createMomentDetector(options)
  const changes: ReplayedChange[] = []
  let restart: number | undefined
  for (const [time = 0, position = 0, level = 0, flux = 0] of song.frames) {
    const now = time * 1000
    if (restart !== undefined) detector.restart(now, restart)
    restart = undefined
    const moment = detector.sample(level, now, song.length > 0 ? position / song.length : 0, flux)
    if (!moment) continue
    changes.push({ position, kind: 'preset', scene: moment.scene })
    restart = moment.blend
  }
  return changes
}

/** "Follow the song" on a recorded song, and the beat's usual length in seconds (0 for none). */
export function replaySong(song: TraceSong) {
  const listener = createListener(song.rate)
  const detector = createSongDetector()
  const { waveform } = song
  detector.newSong()
  detector.setMap(waveform && mapSong(waveform.peaks, waveform.bands, song.length))
  const changes: ReplayedChange[] = []
  const periods: number[] = []
  const bands = new Float32Array(BAND_COUNT)
  let next = 0
  for (const [time = 0, position = 0] of song.frames) {
    for (; next < song.hops.length && (song.hops[next]?.[0] ?? Infinity) <= time; next++) {
      const row = song.hops[next] ?? []
      for (let band = 0; band < BAND_COUNT; band++) bands[band] = row[band + 1] ?? 0
      listener.hear({ time: row[0] ?? 0, bands, level: row[BAND_COUNT + 1] ?? 0 })
    }
    const sound = listener.take()
    if (sound.steady && sound.period > 0) periods.push(sound.period)
    const moment = detector.sample(sound, position)
    if (moment) changes.push({ position, ...moment })
  }
  periods.sort((a, b) => a - b)
  return { changes, beat: periods[Math.floor(periods.length / 2)] ?? 0 }
}

/**
 * How a detector's changes sit against the marks: the share of marks with a change within
 * `within` seconds, and the changes a minute that are near no mark.
 */
export function scoreAgainstMarks(
  song: TraceSong,
  changes: readonly ReplayedChange[],
  within: number,
) {
  const marks = song.marks.map((mark) => mark.position)
  const near = (list: readonly number[], at: number) => list.some((t) => Math.abs(t - at) <= within)
  const places = changes.map((change) => change.position)
  const played = (song.frames[song.frames.length - 1]?.[0] ?? 0) - (song.frames[0]?.[0] ?? 0)
  return {
    marks: marks.length,
    met: marks.filter((mark) => near(places, mark)).length,
    extraPerMinute:
      played > 0 ? (places.filter((place) => !near(marks, place)).length * 60) / played : 0,
  }
}

import { afterEach, describe, expect, it } from 'vitest'

import { BAND_COUNT } from './hearing'
import { replayClassic, replaySong, scoreAgainstMarks } from './trace-replay'
import { traceRecorder } from './visualizer-trace'
import type { TraceSong } from './visualizer-trace'

const song = (id: string) => ({
  id,
  title: `Song ${id}`,
  artist: 'Nobody',
  length: 60,
  rate: 48_000,
  outputLatency: 0.03,
  timing: 'classic',
})

const hop = (time: number, level = -20) => ({
  time,
  bands: new Float32Array(BAND_COUNT).fill(level),
  level,
})

afterEach(() => void traceRecorder.stop())

describe('the trace recorder', () => {
  it('records nothing until it is started', () => {
    traceRecorder.song(song('a'))
    traceRecorder.frame(1, 1, 0.5, 0)
    traceRecorder.mark()
    expect(traceRecorder.on).toBe(false)
    expect(traceRecorder.stop()).toBeUndefined()
  })

  it('keeps a song’s hops, frames, changes and marks, and starts another for the next song', () => {
    traceRecorder.start()
    traceRecorder.song(song('a'))
    traceRecorder.hop(hop(0.0107, -20.04))
    traceRecorder.frame(0.01667, 0.5, 0.31234, 0.01)
    traceRecorder.change({ by: 'song', kind: 'preset', scene: 'hard' })
    traceRecorder.shown(83.4)
    traceRecorder.mark()
    // The same song again carries on with its trace.
    traceRecorder.song(song('a'))
    traceRecorder.frame(0.03333, 0.517, 0.3, 0)
    traceRecorder.song(song('b'))
    traceRecorder.frame(5, 0.2, 0.3, 0)
    const trace = traceRecorder.stop()
    expect(trace?.version).toBe(1)
    expect(trace?.songs.map((recorded) => recorded.id)).toEqual(['a', 'b'])
    const first = trace?.songs[0]
    expect(first?.hops).toEqual([[0.0107, -20, -20, -20, -20, -20, -20]])
    expect(first?.frames).toEqual([
      [0.0167, 0.5, 0.3123, 0.01],
      [0.0333, 0.517, 0.3, 0],
    ])

    expect(first?.changes).toEqual([
      { time: 0.01667, position: 0.5, by: 'song', kind: 'preset', scene: 'hard', shownAfter: 83 },
    ])
    expect(first?.marks).toEqual([{ time: 0.01667, position: 0.5 }])
    expect(trace?.songs[1]?.frames).toHaveLength(1)
  })

  it('takes the waveform when it arrives after the song has started', () => {
    traceRecorder.start()
    traceRecorder.song(song('a'))
    traceRecorder.song({ ...song('a'), waveform: { peaks: [0.1, 0.2] } })
    expect(traceRecorder.stop()?.songs[0]?.waveform).toEqual({ peaks: [0.1, 0.2] })
  })

  it('does not time a change made by hand, or a new split', () => {
    traceRecorder.start()
    traceRecorder.song(song('a'))
    traceRecorder.change({ by: 'hand', kind: 'preset' })
    traceRecorder.shown(50)
    traceRecorder.change({ by: 'song', kind: 'split' })
    traceRecorder.shown(50)
    expect(traceRecorder.stop()?.songs[0]?.changes.every((c) => c.shownAfter === undefined)).toBe(
      true,
    )
  })

  it('tells whoever is watching when it starts, stops, and takes a mark', () => {
    const seen: { on: boolean; songs: number; marks: number }[] = []
    const stop = traceRecorder.subscribe(() => seen.push(traceRecorder.summary()))
    traceRecorder.start()
    traceRecorder.song(song('a'))
    traceRecorder.mark()
    traceRecorder.stop()
    stop()
    traceRecorder.start()
    expect(seen).toEqual([
      { on: true, songs: 0, marks: 0 },
      { on: true, songs: 1, marks: 0 },
      { on: true, songs: 1, marks: 1 },
      { on: false, songs: 0, marks: 0 },
    ])
    // The same object between changes, so a component reading it does not re-render for nothing.
    expect(traceRecorder.summary()).toBe(traceRecorder.summary())
  })
})

/**
 * A minute of recorded sound, written by hand: a kick every half second and a hat every quarter,
 * at 60 frames a second.
 */
function recorded(): TraceSong {
  const hops: number[][] = []
  const frames: number[][] = []
  const hopSeconds = 512 / 48_000
  for (let time = hopSeconds; time <= 60; time += hopSeconds) {
    const kick = time % 0.5 < hopSeconds
    const hat = time % 0.25 < hopSeconds
    const low = kick ? -12 : -40
    hops.push([time, low, low, -45, -45, hat ? -25 : -50, kick ? -14 : -42])
  }

  for (let frame = 1; frame <= 60 * 60; frame++) {
    const time = frame / 60
    const kick = time % 0.5 < 1 / 60
    frames.push([time, time, kick ? 0.85 : 0.5, kick ? 0.25 : 0])
  }
  return { ...song('a'), hops, frames, changes: [], marks: [] }
}

describe('replaying a trace', () => {
  it('runs the older detector on what it read at the time', () => {
    const changes = replayClassic(recorded())
    // Only a big hit in the first third, then every 8 beats, then every 4.
    expect(changes.filter((c) => c.position < 20).every((c) => c.scene === 'hard')).toBe(true)
    expect(changes.filter((c) => c.position >= 20 && c.position < 40)).toHaveLength(5)
    expect(changes.filter((c) => c.position >= 40).length).toBeGreaterThanOrEqual(9)
  })

  it('runs "Follow the song" on the recorded bands, and finds the beat', () => {
    const { changes, beat } = replaySong(recorded())
    expect(beat).toBeCloseTo(0.5, 2)
    const pictures = changes.filter((change) => change.kind === 'preset')
    // No waveform, so no map: a picture every 8 bars from the first sound.
    expect(pictures.map((change) => Math.round(change.position))).toEqual([16, 32, 48])
    expect(changes.filter((change) => change.kind === 'split').length).toBeGreaterThanOrEqual(3)
  })

  it('scores changes against where the listener tapped', () => {
    const played = {
      ...recorded(),
      marks: [10, 20.3, 40].map((position) => ({ time: position, position })),
    }
    const changes = [10.2, 20, 30, 50].map((position) => ({ position, kind: 'preset' as const }))
    // Two of the three taps have a change within half a second. Two changes are near no tap.
    expect(scoreAgainstMarks(played, changes, 0.5)).toEqual({
      marks: 3,
      met: 2,
      extraPerMinute: expect.closeTo(2, 1) as number,
    })
    expect(scoreAgainstMarks(played, [], 0.5)).toMatchObject({ met: 0, extraPerMinute: 0 })
  })
})

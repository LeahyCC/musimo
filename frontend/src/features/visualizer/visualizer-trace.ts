// A recording of what the visualizer heard and did, for tuning when it changes.
//
//   while recording, per song:
//     hops      what the sound was, folded to five bands, about 90 times a second
//     frames    the older detector's bass reading, once a frame
//     changes   every change of picture, who asked for it, and how long it took to show
//     marks     where the person watching tapped: "it should change here"
//
// A trace can be played back through either detector (`trace-replay.ts`), so two versions can be
// compared on the same sound and scored against the marks. It holds no audio, only levels, but a
// trace of a song is still made from that song: keep them out of the repository.
import type { Hop } from './hearing'
import type { Scene } from './visualizer-scenes'

export type TraceChange = {
  /** Seconds on the audio clock, and seconds into the song. */
  time: number
  position: number
  /** Who asked: the older detector, "Follow the song", or the person. */
  by: 'classic' | 'song' | 'hand'
  kind: 'preset' | 'split'
  scene?: Scene
  /** Milliseconds from asking for a preset to it being on screen. */
  shownAfter?: number
}

export type TraceSong = {
  id: string
  title: string
  artist: string
  /** Seconds. */
  length: number
  /** Samples a second the sound was heard at. A hop is `HOP_SAMPLES` of them. */
  rate: number
  /** Seconds between the sound being analysed and reaching the speakers, as the browser gives it. */
  outputLatency: number
  /** The settings in force: which detector was making the changes. */
  timing: string
  waveform?: {
    peaks: readonly number[]
    bands?: readonly (readonly [number, number, number])[]
  }
  /** One row a hop: its time, each band in decibels, then the whole level. */
  hops: number[][]
  /** One row a frame: audio time, seconds into the song, bass level, bass rise. */
  frames: number[][]
  changes: TraceChange[]
  marks: { time: number; position: number }[]
}

export type Trace = { version: 1; savedAt: string; songs: TraceSong[] }

const round = (value: number, places: number) => {
  const scale = 10 ** places
  return Math.round(value * scale) / scale
}

let songs: TraceSong[] | undefined
let current: TraceSong | undefined
let latest = { time: 0, position: 0 }
const watchers = new Set<() => void>()
let summary = { on: false, songs: 0, marks: 0 }

function announce() {
  summary = {
    on: songs !== undefined,
    songs: songs?.length ?? 0,
    marks: songs?.reduce((sum, song) => sum + song.marks.length, 0) ?? 0,
  }
  watchers.forEach((watch) => watch())
}

/**
 * The one recorder for the tab. The stage writes to it while it is on, the stage's keys add
 * marks, and the command palette starts it and saves it. It lives outside the stage's own file so
 * none of that pulls butterchurn into the main bundle.
 */
export const traceRecorder = {
  subscribe(watch: () => void) {
    watchers.add(watch)
    return () => watchers.delete(watch)
  },
  /** Whether it is recording, and how many songs and marks it holds. The same object until one changes. */
  summary: () => summary,
  get on() {
    return songs !== undefined
  },
  start() {
    songs = []
    current = undefined
    announce()
  },
  /** Starts a song's trace, or carries on with it if it is the one already being recorded. */
  song(details: Omit<TraceSong, 'hops' | 'frames' | 'changes' | 'marks'>) {
    if (!songs) return
    if (current?.id !== details.id) {
      current = { ...details, hops: [], frames: [], changes: [], marks: [] }
      songs.push(current)
      announce()
    } else if (!current.waveform && details.waveform) current.waveform = details.waveform
  },
  hop(hop: Hop) {
    if (!current) return
    const row = [round(hop.time, 4)]
    for (const band of hop.bands) row.push(round(band, 1))
    row.push(round(hop.level, 1))
    current.hops.push(row)
  },
  frame(time: number, position: number, level: number, flux: number) {
    latest = { time, position }
    current?.frames.push([round(time, 4), round(position, 3), round(level, 4), round(flux, 4)])
  },
  change(change: Omit<TraceChange, 'time' | 'position'>) {
    current?.changes.push({ ...latest, ...change })
  },
  /** The preset the music last asked for is on screen, `delay` milliseconds after it was asked for. */
  shown(delay: number) {
    const asked = current?.changes[current.changes.length - 1]
    if (asked?.kind === 'preset' && asked.by !== 'hand' && asked.shownAfter === undefined)
      asked.shownAfter = Math.round(delay)
  },
  /** "It should change here", at the frame on screen. */
  mark() {
    if (!current) return
    current.marks.push({ ...latest })
    announce()
  },
  /** Stops, and hands back everything recorded. */
  stop(): Trace | undefined {
    const recorded = songs
    songs = undefined
    current = undefined
    announce()
    return recorded && { version: 1, savedAt: new Date().toISOString(), songs: recorded }
  },
}

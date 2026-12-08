// Scores both detectors against traces recorded from real songs, where the listener tapped M at
// the moments the picture should change. It needs a folder of trace files, which are kept out of
// the repository (a trace is made from a song), so without one this does nothing:
//
//   MUSIMO_TRACES=<folder> npm run test --prefix frontend -- recorded-traces --silent=false
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

import { replayClassic, replaySong, scoreAgainstMarks } from './trace-replay'
import type { Trace } from './visualizer-trace'

const folder = process.env.MUSIMO_TRACES ?? ''
/** With no beat found, a tap counts as met by a change within half a second. */
const USUAL_BEAT_SECONDS = 0.5

const percent = (met: number, of: number) => (of > 0 ? `${Math.round((100 * met) / of)}%` : '')

describe.skipIf(folder === '')('recorded traces', () => {
  it('plays each song back through both detectors and scores them against the taps', () => {
    const files = readdirSync(folder).filter((name) => name.endsWith('.json'))
    expect(files.length).toBeGreaterThan(0)
    const table: Record<string, Record<string, string | number>> = {}
    for (const name of files) {
      const trace = JSON.parse(readFileSync(join(folder, name), 'utf8')) as Trace
      for (const song of trace.songs) {
        const followed = replaySong(song)
        const within = followed.beat || USUAL_BEAT_SECONDS
        const classic = scoreAgainstMarks(song, replayClassic(song), within)
        const follow = scoreAgainstMarks(song, followed.changes, within)
        const shown = song.changes
          .map((change) => change.shownAfter)
          .filter((delay): delay is number => delay !== undefined)
          .sort((a, b) => a - b)
        table[`${song.artist} - ${song.title}`.slice(0, 48)] = {
          'taps': song.marks.length,
          'beat s': Number(within.toFixed(3)),
          'classic: taps met': percent(classic.met, classic.marks),
          'classic: extra a minute': Number(classic.extraPerMinute.toFixed(1)),
          'follow: taps met': percent(follow.met, follow.marks),
          'follow: extra a minute': Number(follow.extraPerMinute.toFixed(1)),
          'preset load ms': shown[Math.floor(shown.length / 2)] ?? '',
        }
      }
    }
    console.table(table)
  })
})

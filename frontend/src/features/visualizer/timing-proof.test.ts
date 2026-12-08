// Both detectors on the same made-up clips, measured the same way. The clips have known answers
// (a bar line every two seconds, a drop at 45 s), so "did it change where it should" is a number.
// This proves timing only. Whether it feels right is someone watching a real song.
//
// Run it with `--silent=false` to see the table.
import { beforeAll, describe, expect, it } from 'vitest'

import { CALM_MOMENTS } from './music-moments'
import {
  atVolume,
  drumLoop,
  padSong,
  pluckedSong,
  SHAPED_BPM,
  shapedSong,
  swellSong,
  voiceSong,
} from './testing/clips'
import type { Clip } from './testing/clips'
import {
  hardPickNear,
  landedOn,
  longestWait,
  mostInOneSecond,
  perMinute,
  pictures,
  replayClassic,
  replaySong,
  shortestGap,
} from './testing/replay'
import type { Change } from './testing/replay'

const BEAT = 60 / SHAPED_BPM
// Making the clips and playing them through both detectors takes a few seconds each.
const SLOW = { timeout: 120_000 }

type Run = { clip: Clip; classic: Change[]; song: Change[] }

const runs = new Map<string, Run>()

function run(clip: Clip): Run {
  const known = runs.get(clip.name)
  if (known) return known
  const made = { clip, classic: replayClassic(clip), song: replaySong(clip) }
  runs.set(clip.name, made)
  return made
}

const share = ({ on, of }: { on: number; of: number }) => (of > 0 ? on / of : 1)
const times = (changes: Change[]) => changes.map((change) => change.at)

function row(clip: Clip, changes: Change[]) {
  const made = pictures(changes)
  const count = (scene: string) => made.filter((change) => change.scene === scene).length
  const bar = landedOn(changes, clip.bars)
  return {
    'pictures': made.length,
    'hard/pulse/soft': `${count('hard')}/${count('pulse')}/${count('soft')}`,
    'splits': changes.length - made.length,
    'longest wait s': Number(longestWait(changes, clip.length).toFixed(1)),
    'shortest gap s': Number(shortestGap(changes).toFixed(1)),
    'most in 1 s': mostInOneSecond(changes),
    'on a bar line': clip.bars.length > 0 ? `${bar.on}/${bar.of}` : '',
  }
}

beforeAll(() => {
  const table: Record<string, ReturnType<typeof row>> = {}
  for (const clip of [
    drumLoop(),
    shapedSong(),
    padSong(),
    pluckedSong(),
    voiceSong(),
    swellSong(),
  ]) {
    const { classic, song } = run(clip)
    table[`${clip.name} | classic`] = row(clip, classic)
    table[`${clip.name} | follow the song`] = row(clip, song)
  }
  console.table(table)
  const shaped = run(shapedSong())
  const parts: [string, number, number][] = [
    ['intro 0-30', 0, 30],
    ['build 30-45', 30, 45],
    ['drop 45-105', 45, 105],
    ['breakdown 105-135', 105, 135],
    ['build 135-150', 135, 150],
    ['drop 150-210', 150, 210],
    ['outro 210-240', 210, 240],
  ]
  console.table(
    Object.fromEntries(
      parts.map(([name, from, to]) => [
        name,
        {
          'classic, a minute': Number(perMinute(shaped.classic, from, to).toFixed(1)),
          'follow the song, a minute': Number(perMinute(shaped.song, from, to).toFixed(1)),
        },
      ]),
    ),
  )
}, SLOW.timeout)

describe('a drum loop', () => {
  it('lands at least 95% of paced changes within 50 ms of a bar line', SLOW, () => {
    const { clip, song } = run(drumLoop())
    expect(landedOn(song, clip.bars).of).toBeGreaterThanOrEqual(8)
    expect(share(landedOn(song, clip.bars))).toBeGreaterThanOrEqual(0.95)
    // The splits between them land on bar lines too.
    const splits = song.filter((change) => change.kind === 'split')
    expect(splits.length).toBeGreaterThanOrEqual(8)
    for (const split of splits)
      expect(clip.bars.some((bar) => Math.abs(bar - split.at) <= 0.05)).toBe(true)
  })

  it(
    'picks pictures that pulse, where the older detector picked the calm pile every time',
    SLOW,
    () => {
      const { classic, song } = run(drumLoop())
      expect(pictures(song).every((change) => change.scene === 'pulse')).toBe(true)
      expect(pictures(classic).every((change) => change.scene === 'soft')).toBe(true)
    },
  )

  it('makes the same changes at any volume, where the older detector does not', SLOW, () => {
    const { clip, classic, song } = run(drumLoop())
    const quiet = atVolume(clip, -20)
    const round = (changes: Change[]) => times(changes).map((at) => Math.round(at * 10) / 10)
    expect(round(replaySong(quiet))).toEqual(round(song))
    expect(replayClassic(quiet).length).not.toBe(classic.length)
  })

  it('makes the same changes however fast the stage draws', SLOW, () => {
    const { clip, song } = run(drumLoop())
    for (const fps of [30, 144]) {
      const drawn = replaySong(clip, { fps })
      expect(drawn).toHaveLength(song.length)
      drawn.forEach((change, i) =>
        expect(Math.abs(change.at - (song[i]?.at ?? 0))).toBeLessThan(0.04),
      )
    }
  })
})

describe('a song with a shape', () => {
  it('makes a hard pick within one beat of each drop', SLOW, () => {
    const { clip, song } = run(shapedSong())
    for (const drop of clip.drops) {
      const pick = hardPickNear(song, drop, BEAT)
      expect(pick).toBeDefined()
      // Well inside the beat: on the kick itself, a frame or two after it sounds.
      expect((pick?.at ?? 0) - drop).toBeGreaterThanOrEqual(0)
      expect((pick?.at ?? 0) - drop).toBeLessThan(0.05)
    }
    expect(pictures(song).filter((change) => change.scene === 'hard')).toHaveLength(2)
  })

  // With no map nothing holds the bar count back, and both drops here fall on a bar line where a
  // change was due anyway. The hard cut by ear alone is in `song-moments.test.ts`.
  it('still changes within a beat of each drop when the waveform has not arrived', SLOW, () => {
    const clip = shapedSong()
    const blind = pictures(replaySong(clip, { map: false }))
    for (const drop of clip.drops)
      expect(blind.some((change) => Math.abs(change.at - drop) <= BEAT)).toBe(true)
  })

  it('holds the picture through each build', SLOW, () => {
    const { song } = run(shapedSong())
    expect(song.filter((change) => change.at > 32 && change.at < 44.9)).toEqual([])
    expect(song.filter((change) => change.at > 137 && change.at < 149.9)).toEqual([])
  })

  it('never changes faster than every 8 s in the fading outro', SLOW, () => {
    const { clip, classic, song } = run(shapedSong())
    expect(shortestGap(song, clip.outro, clip.length)).toBeGreaterThanOrEqual(8)
    expect(shortestGap(classic, clip.outro, clip.length)).toBeLessThan(2)
  })

  it('changes more often in the middle than in the outro', SLOW, () => {
    const { clip, classic, song } = run(shapedSong())
    const outro = clip.outro ?? clip.length
    expect(perMinute(song, 150, 210)).toBeGreaterThan(perMinute(song, outro, clip.length))
    // The older detector does the reverse: the fade-out is its busiest stretch.
    expect(perMinute(classic, outro, clip.length)).toBeGreaterThan(perMinute(classic, 150, 210))
  })

  it(
    'treats the same music the same way both times, where the older detector does not',
    SLOW,
    () => {
      const { classic, song } = run(shapedSong())
      expect(perMinute(song, 45, 105)).toBeCloseTo(perMinute(song, 150, 210), 0)
      expect(perMinute(classic, 150, 210)).toBeGreaterThan(2 * perMinute(classic, 45, 105))
    },
  )
})

describe('music with no drums', () => {
  it('changes a pad at least every 30 s and no more than every 15', SLOW, () => {
    const { clip, song } = run(padSong())
    expect(longestWait(song, clip.length)).toBeLessThanOrEqual(30)
    expect(shortestGap(song)).toBeGreaterThanOrEqual(15)
    expect(pictures(song).every((change) => change.scene === 'soft')).toBe(true)
  })

  // The older detector hears a beat in the pad's ripple, and waits out the whole first third.
  it('is where the older detector goes wrong both ways', SLOW, () => {
    const { clip, classic } = run(padSong())
    expect(longestWait(classic, clip.length)).toBeGreaterThan(30)
    expect(shortestGap(classic)).toBeLessThan(2)
  })

  it('changes a solo voice on its phrases, with no hard cuts', SLOW, () => {
    const { clip, classic, song } = run(voiceSong())
    expect(pictures(song).filter((change) => change.scene === 'hard')).toEqual([])
    expect(pictures(classic).filter((change) => change.scene === 'hard').length).toBeGreaterThan(5)
    expect(longestWait(song, clip.length)).toBeLessThanOrEqual(30)
    // A phrase starts every 8 s in this clip.
    for (const change of pictures(song)) expect(change.at % 8).toBeLessThan(0.1)
  })

  it('follows strummed strings on their own bar lines', SLOW, () => {
    const { clip, song } = run(pluckedSong())
    expect(landedOn(song, clip.bars).of).toBeGreaterThanOrEqual(3)
    expect(share(landedOn(song, clip.bars))).toBeGreaterThanOrEqual(0.95)
  })
})

describe('in every clip', () => {
  // Three changes of the whole picture in a second is the flash limit in WCAG 2.3.1.
  it('never makes more than one change in a second, where three is the limit', SLOW, () => {
    for (const clip of [
      drumLoop(),
      shapedSong(),
      padSong(),
      pluckedSong(),
      voiceSong(),
      swellSong(),
    ]) {
      const { classic, song } = run(clip)
      expect(mostInOneSecond(song)).toBeLessThanOrEqual(1)
      expect(mostInOneSecond(classic)).toBeLessThanOrEqual(3)
    }
  })

  it('leaves the calm pace for reduced motion as it was: 8 s apart, slow melts', SLOW, () => {
    const calm = replayClassic(shapedSong(), CALM_MOMENTS)
    expect(shortestGap(calm)).toBeGreaterThanOrEqual(8)
    expect(calm.every((change) => (change.blend ?? 0) >= 2.7)).toBe(true)
  })
})

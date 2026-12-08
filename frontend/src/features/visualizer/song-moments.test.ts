import { describe, expect, it } from 'vitest'

import type { Beat } from './beat-clock'
import type { Section, SongMap } from './song-map'
import { createSongDetector, SONG_DEFAULTS } from './song-moments'
import type { SongMoment, Sound } from './song-moments'

const FPS = 60
// 120 beats a minute: a beat is half a second and a bar is two.
const BEAT = 0.5
const BAR = 4 * BEAT

type Detector = ReturnType<typeof createSongDetector>
type Made = SongMoment & { at: number }

type Playing = {
  /** Seconds between beats, or 0 for music with no beat. The beat is steady from the first frame. */
  beat?: number
  /** When the low end hits, and when something plainly starts. */
  hits?: number[]
  struck?: number[]
  /** Stretches of silence, as [from, to]. */
  silent?: [number, number][]
  busy?: number
  /** Seconds into the song at time 0, for a stage that mounts part way through. */
  offset?: number
}

/**
 * Plays `from` to `to` seconds to a detector, a frame at a time, as the listener would describe
 * it. Beats fall on whole multiples of `beat` and are numbered from 0 at time 0. A frame lands on
 * every beat here, so a change asked for on a beat is made at that beat's time exactly.
 */
function play(detector: Detector, from: number, to: number, playing: Playing = {}): Made[] {
  const { beat = BEAT, hits = [], struck = [], silent = [], busy = 4, offset = 0 } = playing
  const made: Made[] = []
  const crossed = (times: number[], before: number, now: number) =>
    times.some((time) => time > before && time <= now)
  for (let frame = Math.round(from * FPS) + 1; frame <= Math.round(to * FPS); frame++) {
    const time = frame / FPS
    const before = (frame - 1) / FPS
    const passed = beat > 0 ? Math.floor(time / beat) : -1
    const beatNow: Beat | undefined =
      beat > 0 && passed > Math.floor(before / beat)
        ? { time: passed * beat, index: passed }
        : undefined
    const sound: Sound = {
      time,
      sounding: !silent.some(([start, end]) => time > start && time <= end),
      beat: beatNow,
      upcoming: beat > 0 ? { time: (passed + 1) * beat, index: passed + 1 } : undefined,
      steady: beat > 0,
      steadyFor: beat > 0 ? time : 0,
      period: beat,
      hit: crossed(hits, before, time),
      struck: crossed(struck, before, time),
      busy,
    }
    const moment = detector.sample(sound, time + offset)
    if (moment) made.push({ ...moment, at: time })
  }
  return made
}

const pictures = (made: Made[]) => made.filter((moment) => moment.kind === 'preset')
const splits = (made: Made[]) => made.filter((moment) => moment.kind === 'split')
const times = (made: Made[]) => made.map((moment) => Math.round(moment.at * 100) / 100)

const section = (start: number, end: number, kind: Section['kind'], extra = {}): Section => ({
  start,
  end,
  kind,
  drop: false,
  outro: false,
  ...extra,
})

const mapOf = (...sections: Section[]): SongMap => ({ sections, slack: 1 })

function detectorFor(map?: SongMap) {
  const detector = createSongDetector()
  detector.newSong()
  detector.setMap(map)
  return detector
}

describe('with no beat to count', () => {
  it('drifts to a new calm picture every 22 to 28 seconds, slowly', () => {
    const made = play(detectorFor(), 0, 90, { beat: 0, busy: 0.2 })
    expect(times(made)).toEqual([28.02, 56.02, 84.02])
    expect(made.every((m) => m.kind === 'preset' && m.scene === 'soft' && m.blend === 2.7)).toBe(
      true,
    )
  })

  it('lands the change on something starting, when something does in the wait', () => {
    const made = play(detectorFor(), 0, 60, { beat: 0, busy: 0.5, struck: [8, 16, 24, 32, 40, 48] })
    expect(times(made)).toEqual([24, 48])
  })

  it('picks a picture that moves when the sound is busy, even with no beat found', () => {
    const made = play(detectorFor(), 0, 30, { beat: 0, busy: 5 })
    expect(pictures(made)[0]).toMatchObject({ scene: 'pulse', blend: 0.9 })
  })

  it('does nothing in silence, however long it lasts', () => {
    expect(play(detectorFor(), 0, 120, { beat: 0, silent: [[0, 120]] })).toEqual([])
  })
})

describe('with a beat and no map', () => {
  it('does not count on a beat until it has held for eight seconds', () => {
    const made = play(detectorFor(), 0, 7.9)
    expect(made).toEqual([])
  })

  it('changes the picture every 8 bars and the split every 4, on the bar line', () => {
    const made = play(detectorFor(), 0, 50)
    // Bars count from the first sound. 8 bars is 16 s; the splits fall half way between.
    expect(times(pictures(made))).toEqual([16, 32, 48])
    expect(times(splits(made))).toEqual([8, 24, 40])
    expect(pictures(made).every((m) => m.kind === 'preset' && m.scene === 'pulse')).toBe(true)
  })

  it('goes at half the pace, calmly, when the sound is sparse', () => {
    const made = play(detectorFor(), 0, 70, { busy: 1 })
    expect(times(made)).toEqual([32, 64])
    expect(made.every((m) => m.kind === 'preset' && m.scene === 'soft' && m.blend === 2.7)).toBe(
      true,
    )
  })

  it('cuts hard on a hit, and counts bars again from there', () => {
    const made = play(detectorFor(), 0, 60, { hits: [27] })
    expect(pictures(made)[1]).toMatchObject({ at: 27, scene: 'hard', blend: 0.35 })
    // The next picture is 8 bars after the hit, not 8 after the last scheduled one.
    expect(times(pictures(made))).toEqual([16, 27, 43, 59])
  })

  it('leaves at least eight seconds between a picture and a hit', () => {
    const made = play(detectorFor(), 0, 30, { hits: [18, 20] })
    expect(times(pictures(made))).toEqual([16])
  })

  it('ignores a hit in the first seconds of a song', () => {
    expect(play(detectorFor(), 0, 5, { hits: [0.5, 2] })).toEqual([])
  })

  it('starts the bars again after a silence', () => {
    // Silence from 10 to 13.25: the sound comes back between beats, a quarter of a beat late.
    const made = play(detectorFor(), 0, 50, { silent: [[10, 13.25]] })
    // 13.25 is nearest the beat at 13.5 (index 27), so pictures fall 8 bars on from that.
    expect(times(pictures(made))).toEqual([29.5, 45.5])
  })
})

describe('with a map', () => {
  it('changes when a part starts, on the nearest beat, to a picture that fits it', () => {
    const map = mapOf(section(0, 40.2, 'full'), section(40.2, 200, 'quiet'))
    const made = pictures(play(detectorFor(map), 30, 45))
    // 40.2 is nearest the beat at 40.0.
    expect(made.find((m) => m.at > 39)).toMatchObject({ at: 40, scene: 'soft' })
  })

  it('counts bars from where the part starts', () => {
    const map = mapOf(section(0, 21, 'full'), section(21, 200, 'full'))
    const made = play(detectorFor(map), 0, 60)
    expect(times(pictures(made))).toEqual([16, 21, 37, 53])
  })

  it('holds the picture through a build, then cuts hard on the drop’s hit', () => {
    const map = mapOf(
      section(0, 20, 'quiet'),
      section(20, 36.4, 'build'),
      section(36.4, 200, 'full', { drop: true }),
    )
    // The map puts the drop 0.4 s late. The hit is the truth.
    const made = play(detectorFor(map), 0, 60, { hits: [36] })
    expect(made.filter((m) => m.at > 19 && m.at < 36)).toEqual([])
    expect(pictures(made).find((m) => m.at > 30)).toMatchObject({
      at: 36,
      scene: 'hard',
      blend: 0.35,
    })
    expect(times(pictures(made)).filter((at) => at > 36.1)).toEqual([52])
  })

  // In drum and bass the kick is as hard in the build as in the drop: the low end fills in under
  // it. The map still says a drop, and with a beat to land on it is cut like one.
  it('cuts hard on a mapped drop with no hit, on the beat just after it was due', () => {
    const map = mapOf(section(0, 30, 'quiet'), section(30, 200, 'full', { drop: true }))
    const made = pictures(play(detectorFor(map), 20, 40))
    expect(made).toHaveLength(1)
    expect(made[0]).toMatchObject({ scene: 'hard', blend: 0.35 })
    expect(made[0]?.at).toBeGreaterThan(30)
    expect(made[0]?.at).toBeLessThan(31.1)
  })

  it('still cuts hard when the beat is too broken to count but the sound is busy', () => {
    const map = mapOf(section(0, 30, 'quiet'), section(30, 200, 'full', { drop: true }))
    const made = pictures(play(detectorFor(map), 20, 40, { beat: 0, busy: 1.5 }))
    expect(made).toHaveLength(1)
    expect(made[0]).toMatchObject({ scene: 'hard', blend: 0.35 })
  })

  it('starts a drop with no hit and no drums as an ordinary part', () => {
    const map = mapOf(section(0, 30, 'quiet'), section(30, 200, 'full', { drop: true }))
    const made = pictures(play(detectorFor(map), 20, 40, { beat: 0, busy: 0.3 }))
    expect(made).toHaveLength(1)
    expect(made[0]).toMatchObject({ scene: 'pulse', blend: 0.9 })
  })

  it('does not change twice for a drop the map placed late', () => {
    const map = mapOf(
      section(0, 20, 'quiet'),
      section(20, 39, 'build'),
      section(39, 200, 'full', { drop: true }),
    )
    // The hit comes three seconds before the map expects the drop, outside its slack.
    const made = pictures(play(detectorFor(map), 0, 50, { hits: [36] }))
    expect(times(made).filter((at) => at > 30 && at < 50)).toEqual([36])
    expect(made.find((m) => m.at === 36)).toMatchObject({ scene: 'hard' })
  })

  it('makes no scheduled change just before a new part', () => {
    // Bar 8 is at 16 s, and the next part starts at 18.
    const map = mapOf(section(0, 18, 'full'), section(18, 200, 'full'))
    const made = pictures(play(detectorFor(map), 0, 30))
    expect(times(made)).toEqual([18])
  })

  it('slows down in the outro: 16 bars, and never closer than eight seconds', () => {
    const map = mapOf(section(0, 20, 'full'), section(20, 200, 'quiet', { outro: true }))
    const made = pictures(play(detectorFor(map), 0, 120))
    const outro = times(made).filter((at) => at >= 20)
    expect(outro).toEqual([20, 52, 84, 116])
    expect(made.filter((m) => m.at >= 20).every((m) => m.scene === 'soft')).toBe(true)
  })

  it('winds down in an outro that still has its beat: calm pictures, 16 bars, no new splits', () => {
    const map = mapOf(section(0, 20, 'full'), section(20, 200, 'full', { outro: true }))
    const made = play(detectorFor(map), 0, 120)
    const outro = made.filter((m) => m.at >= 20)
    expect(times(pictures(outro))).toEqual([20, 52, 84, 116])
    expect(pictures(outro).every((m) => m.kind === 'preset' && m.scene === 'soft')).toBe(true)
    expect(splits(outro)).toEqual([])
  })

  it('changes at a part’s start with no beat, when the song gets there', () => {
    const map = mapOf(section(0, 10, 'quiet'), section(10, 200, 'full'))
    const made = pictures(play(detectorFor(map), 0, 15, { beat: 0 }))
    expect(made).toHaveLength(1)
    expect(made[0]?.at).toBeCloseTo(10, 1)
  })

  it('does not replay the parts it was not there for', () => {
    const map = mapOf(section(0, 30, 'quiet'), section(30, 60, 'full'), section(60, 200, 'quiet'))
    // The stage mounts 100 s into the song, and the map arrives three seconds later.
    const detector = createSongDetector()
    detector.newSong()
    play(detector, 0, 3, { offset: 100 })
    detector.setMap(map)
    expect(pictures(play(detector, 3, 12, { offset: 100 }))).toEqual([])
  })

  it('picks up at the part a seek lands in', () => {
    const map = mapOf(section(0, 30, 'quiet'), section(30, 60, 'full'), section(60, 200, 'quiet'))
    const detector = detectorFor(map)
    play(detector, 0, 5)
    // A jump from 5 s to 75 s: the two boundaries passed over are not played catch-up on.
    expect(pictures(play(detector, 5, 12, { offset: 70 }))).toEqual([])
  })
})

describe('whatever the music', () => {
  it('never makes two changes within a second', () => {
    const map = mapOf(section(0, 16.3, 'full'), section(16.3, 200, 'full'))
    const made = play(detectorFor(map), 0, 60, { hits: [16.5, 16.9, 24.4] })
    for (let i = 1; i < made.length; i++)
      expect((made[i]?.at ?? 0) - (made[i - 1]?.at ?? 0)).toBeGreaterThanOrEqual(1)
  })

  it('waits out a change made by hand', () => {
    const detector = detectorFor()
    play(detector, 0, 15)
    detector.restart(15, 2.7)
    const made = pictures(play(detector, 15, 40))
    // Bar 8 at 16 s is inside the eight seconds, so the next is bar 16.
    expect(times(made)).toEqual([32])
  })

  it('asks ahead of the beat by the lead it is given, and after it for a lead below zero', () => {
    const early = detectorFor()
    early.setLead(0.1, 0.1)
    // The beat is only counted on from 8 s, so the first one cannot be asked for early.
    expect(times(play(early, 0, 30))).toEqual([8, 15.9, 23.9])
    const late = detectorFor()
    late.setLead(-0.1, -0.1)
    expect(times(play(late, 0, 30))).toEqual([8.1, 16.1, 24.1])
  })

  it('says which part is playing, how far through a build, and the bar count', () => {
    const map = mapOf(section(0, 20, 'quiet'), section(20, 40, 'build'), section(40, 200, 'full'))
    const detector = detectorFor(map)
    play(detector, 0, 30)
    const sound: Sound = {
      time: 30.25,
      sounding: true,
      steady: true,
      steadyFor: 30,
      period: BEAT,
      hit: false,
      struck: false,
      busy: 4,
    }
    detector.sample(sound, 30.25)
    const where = detector.where(sound)
    expect(where.kind).toBe('build')
    expect(where.build).toBeCloseTo(0.5125)
    // Fifteen bars and an eighth: 30.25 s at two seconds a bar.
    expect(where.bars).toBeCloseTo(30.25 / BAR)
  })

  it('keeps today’s numbers as its defaults', () => {
    expect(SONG_DEFAULTS).toMatchObject({ fullBars: 8, quietBars: 16, splitBars: 4 })
  })
})

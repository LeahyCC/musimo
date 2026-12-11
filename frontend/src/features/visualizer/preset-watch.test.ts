import { describe, expect, it } from 'vitest'

import scores from '../../../scripts/preset-scores.json'
import { HARD_FROM, HIT_WINDOW, KICK_HEARD, pileFor, scoreFrames, SOFT_BELOW } from './preset-watch'
import type { Frames } from './preset-watch'
import {
  WATCHED_HARD_PRESETS,
  WATCHED_PULSE_PRESETS,
  WATCHED_SOFT_PRESETS,
  WATCHED_UNSEEN_PRESETS,
} from './visualizer-scenes-watched'

const FPS = 60
const FROM = 21.5
const SECONDS = 10
// As in the drum loop: a kick on every second, a snare half way between.
const KICKS = Array.from({ length: 40 }, (_, second) => second)
const SNARES = KICKS.map((kick) => kick + 0.5)

// Ten seconds of frames, each changing by what `change` gives for its place in the clip.
function frames(change: (at: number) => number, fps = FPS): Frames {
  const at = Array.from({ length: SECONDS * fps + 1 }, (_, frame) => FROM + frame / fps)
  return { at, change: at.map(change), level: at.map(() => 0.5) }
}

// How long ago the last hit was, with hits every second starting at `first`.
const since = (at: number, first: number) => (((at - first) % 1) + 1) % 1

describe('scoring a preset from its frames', () => {
  it('gives nothing to a picture that never changes', () => {
    const still = scoreFrames(
      frames(() => 0),
      KICKS,
      SNARES,
    )
    expect(still.moves).toBe(0)
    expect(still.kick).toBe(0)
    expect(still.snare).toBe(0)
    expect(still.level).toBeCloseTo(0.5)
    expect(still.fps).toBeCloseTo(FPS)
  })

  it('counts movement by the second, and finds no kick in movement that is steady', () => {
    const steady = scoreFrames(
      frames(() => 0.01),
      KICKS,
      SNARES,
    )
    expect(steady.moves).toBeCloseTo(0.01 * FPS)
    expect(Math.abs(steady.kick)).toBeLessThan(0.05)
    expect(Math.abs(steady.snare)).toBeLessThan(0.05)
  })

  it('scores close to 1 for a picture that only moves just after a kick', () => {
    const onKick = scoreFrames(
      frames((at) => (since(at, 0) < 0.1 ? 0.05 : 0)),
      KICKS,
      SNARES,
    )
    expect(onKick.kick).toBeGreaterThan(0.95)
    // Nothing moves on either side of a snare, so there is nothing to compare.
    expect(onKick.snare).toBe(0)
  })

  it('tells a picture that follows the snare from one that follows the kick', () => {
    const onSnare = scoreFrames(
      frames((at) => (since(at, 0.5) < 0.1 ? 0.05 : 0)),
      KICKS,
      SNARES,
    )
    expect(onSnare.snare).toBeGreaterThan(0.95)
    expect(onSnare.kick).toBe(0)
  })

  it('scores a kick laid over steady movement by how much it adds', () => {
    // Twice the movement for the whole window after a kick: (2 - 1) / (2 + 1).
    const lifted = scoreFrames(
      frames((at) => (since(at, 0) < HIT_WINDOW - 0.02 ? 0.02 : 0.01)),
      KICKS,
      SNARES,
    )
    expect(lifted.kick).toBeGreaterThan(0.25)
    expect(lifted.kick).toBeLessThan(0.36)
  })

  it('goes below 0 for a picture that goes still on the kick', () => {
    const ducked = scoreFrames(
      frames((at) => (since(at, 0) < 0.2 ? 0 : 0.01)),
      KICKS,
      SNARES,
    )
    expect(ducked.kick).toBeLessThan(-0.5)
  })

  it('gives the same movement at half the frames, where each frame changes twice as much', () => {
    const full = scoreFrames(
      frames(() => 0.01),
      KICKS,
      SNARES,
    )
    const half = scoreFrames(
      frames(() => 0.02, FPS / 2),
      KICKS,
      SNARES,
    )
    expect(half.moves).toBeCloseTo(full.moves)
    expect(half.fps).toBeCloseTo(FPS / 2)
  })

  it('has nothing to say about one frame or none', () => {
    const empty = { moves: 0, kick: 0, snare: 0, level: 0, fps: 0 }
    expect(scoreFrames({ at: [], change: [], level: [] }, KICKS, SNARES)).toEqual(empty)
    expect(scoreFrames({ at: [22], change: [0.5], level: [0.5] }, KICKS, SNARES)).toEqual(empty)
  })
})

describe('filing a preset from its scores', () => {
  it('files a picture that barely moves as calm, however hard it follows the kick', () => {
    expect(pileFor({ moves: 0.05, kick: 0.97 })).toBe('soft')
    expect(pileFor({ moves: SOFT_BELOW - 0.01, kick: 0.9 })).toBe('soft')
    expect(pileFor({ moves: 0, kick: 0 })).toBe('soft')
  })

  it('files a picture that moves a lot on the kick as loud', () => {
    expect(pileFor({ moves: 2.4, kick: 0.73 })).toBe('hard')
    expect(pileFor({ moves: 1, kick: HARD_FROM })).toBe('hard')
  })

  it('files a picture that moves but gains little from the kick as middling', () => {
    expect(pileFor({ moves: SOFT_BELOW, kick: 0.3 })).toBe('pulse')
    expect(pileFor({ moves: 1, kick: HARD_FROM - 0.01 })).toBe('pulse')
    expect(pileFor({ moves: 1.2, kick: -0.3 })).toBe('pulse')
  })

  it('never calls a racing picture loud on a kick score that could be chance', () => {
    // 5 x 0.1 passes the line for loud, but 0.1 is what two watches of one preset can differ by.
    expect(pileFor({ moves: 5, kick: KICK_HEARD - 0.05 })).toBe('pulse')
    expect(pileFor({ moves: 5, kick: KICK_HEARD })).toBe('hard')
  })
})

describe('the piles the app reads', () => {
  const filed = {
    soft: WATCHED_SOFT_PRESETS as readonly string[],
    pulse: WATCHED_PULSE_PRESETS as readonly string[],
    hard: WATCHED_HARD_PRESETS as readonly string[],
  }

  it('are what the stored scores say, so neither was changed without the other', () => {
    const names = Object.keys(scores.presets)
    for (const [name, score] of Object.entries(scores.presets))
      expect(filed[pileFor(score)], name).toContain(name)
    expect(filed.soft.length + filed.pulse.length + filed.hard.length).toBe(names.length)
  })

  it('leave out exactly the presets that drew nothing', () => {
    expect([...WATCHED_UNSEEN_PRESETS].sort()).toEqual([...scores.black, ...scores.failed].sort())
  })

  it('came from a watch on a graphics card, at full speed', () => {
    expect(scores.renderer).not.toMatch(/SwiftShader/)
    // Under 58 frames a second the browser was not keeping up, and the scores cannot be trusted.
    for (const [name, score] of Object.entries(scores.presets))
      expect(score.fps, name).toBeGreaterThanOrEqual(58)
  })
})

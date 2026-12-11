// Scores a preset from how its picture changed, frame to frame, while one known clip played, and
// files it as calm, middling or loud from those scores. `scripts/watch-presets.ts` does the
// watching and `scripts/write-preset-piles.ts` the filing. Nothing in this file
// knows about a browser, so the scoring can be tested on made-up frames.
import type { Scene } from './visualizer-scenes'

/** What was kept of each frame. Frames are in order, and `at` only ever rises. */
export type Frames = {
  /** Where the clip was when the frame was drawn, in seconds. */
  at: readonly number[]
  /** How far the picture is from the frame before it: 0 the same, 1 black to white everywhere. */
  change: readonly number[]
  /** How bright the frame is: 0 black, 1 white. */
  level: readonly number[]
}

export type Watched = {
  /** How much the picture changes in a second. 1 is every pixel going from black to white. */
  moves: number
  /**
   * How much more it changes just after a kick than just before one: 0 no more, 1 only after a
   * kick. Below 0 means it moves less after a kick.
   */
  kick: number
  /** The same for the snare, kept to look at. No pile is drawn from it. */
  snare: number
  /** How bright the picture is on average, 0 to 1. */
  level: number
  /** Frames a second while it was watched, so a run that dropped frames can be told apart. */
  fps: number
}

/**
 * How long after a hit the picture is watched, and how long before it. A quarter of a second: the
 * loop has something on every quarter second, so a longer window would take in the next hit.
 */
export const HIT_WINDOW = 0.25

/**
 * How far ahead of a hit the "after" window opens. The picture answers a hit on the next frame
 * or the one after: measured, the first change shows 0 to 20 ms after the hit by the audio
 * element's clock. Nothing moves in the 10 ms before a hit, so opening the window that early costs
 * nothing and keeps a clock that reads a little late from putting the first frame in "before".
 */
export const HIT_LEAD = 0.01

// The change a second between `from` and `to`. Summed and divided by the time, so a dropped frame
// does not count twice: its change lands on the frame after it.
function rate(frames: Frames, from: number, to: number) {
  let total = 0
  for (let i = 0; i < frames.at.length; i++) {
    const at = frames.at[i] ?? 0
    if (at >= from && at < to) total += frames.change[i] ?? 0
  }
  return total / (to - from)
}

// After against before, over every hit that has both windows inside what was watched: 0 when the
// picture moves no more after a hit, 1 when it only moves after one.
function lift(frames: Frames, hits: readonly number[]) {
  const first = frames.at[0] ?? 0
  const last = frames.at[frames.at.length - 1] ?? 0
  let after = 0
  let before = 0
  for (const hit of hits) {
    const on = hit - HIT_LEAD
    if (on - HIT_WINDOW < first || on + HIT_WINDOW > last) continue
    after += rate(frames, on, on + HIT_WINDOW)
    before += rate(frames, on - HIT_WINDOW, on)
  }
  return after + before > 0 ? (after - before) / (after + before) : 0
}

/** One preset's scores. `kicks` and `snares` are when each lands in the clip, in seconds. */
export function scoreFrames(
  frames: Frames,
  kicks: readonly number[],
  snares: readonly number[],
): Watched {
  const count = frames.at.length
  const seconds = (frames.at[count - 1] ?? 0) - (frames.at[0] ?? 0)
  if (count < 2 || seconds <= 0) return { moves: 0, kick: 0, snare: 0, level: 0, fps: 0 }
  // The first frame's change is against a frame from before the watching started.
  const changed = frames.change.slice(1).reduce((sum, value) => sum + value, 0)
  return {
    moves: changed / seconds,
    kick: lift(frames, kicks),
    snare: lift(frames, snares),
    level: frames.level.reduce((sum, value) => sum + value, 0) / count,
    fps: (count - 1) / seconds,
  }
}

/**
 * Below this much movement a preset is calm, whatever its kick score says: a picture that barely
 * moves is calm even if the little it does lands on the beat.
 */
export const SOFT_BELOW = 0.5

/**
 * The least kick score that counts as following the kick at all. Two watches of one preset give
 * kick scores 0.02 apart as a rule and 0.1 apart one time in ten, so a score under this could be
 * chance.
 */
export const KICK_HEARD = 0.15

/**
 * How much of a preset's movement has to land on the kick for it to be loud. `moves` times `kick`
 * rises with both, so a small picture needs nearly all of its movement on the kick and a busy one
 * needs less: what is asked for is a kick that can be seen, not only measured.
 */
export const HARD_FROM = 0.4

/**
 * The pile a preset belongs in, from how it drew:
 *
 *   soft    it barely moves
 *   hard    it moves, and a lot of that movement lands on the kick
 *   pulse   everything between: it moves, and the kick adds little or nothing
 *
 * A picture that races but ignores the kick is `pulse`, not `hard`: it is not calm, and it has
 * nothing to give a hit.
 *
 * No line is clean. Wherever the three numbers are put, about one preset in twenty files
 * differently on a second watch, mostly the ones that start from a random picture and look
 * different every time. So they are round numbers, which leave about a quarter of the presets
 * calm, two fifths middling and a third loud. Change one and run `write-preset-piles.ts`.
 */
export function pileFor({ moves, kick }: Pick<Watched, 'moves' | 'kick'>): Scene {
  if (moves < SOFT_BELOW) return 'soft'
  return kick >= KICK_HEARD && moves * kick >= HARD_FROM ? 'hard' : 'pulse'
}

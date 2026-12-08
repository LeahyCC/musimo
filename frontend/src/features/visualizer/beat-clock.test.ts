import { describe, expect, it } from 'vitest'

import { createBeatClock } from './beat-clock'
import type { Beat } from './beat-clock'

// A hop at 48 kHz.
const HOP = 512 / 48_000

/**
 * Feeds onsets for `seconds`: `strength(time)` gives each hop's. Returns the beats that came out
 * and whether the clock ended steady.
 */
function run(
  clock: ReturnType<typeof createBeatClock>,
  from: number,
  seconds: number,
  strength: (time: number) => number,
) {
  const beats: Beat[] = []
  for (let time = from + HOP; time <= from + seconds; time += HOP) {
    const beat = clock.step(time, strength(time))
    if (beat) beats.push(beat)
  }
  return beats
}

/** An onset on the hop that holds each multiple of `period`, starting at `first`. */
const pulse =
  (period: number, first = 0, strength = 20) =>
  (time: number) => {
    const since = (time - first) % period
    return time >= first && since >= 0 && since < HOP ? strength : 0
  }

const nearestMultiple = (time: number, period: number, first = 0) =>
  Math.abs(time - first - Math.round((time - first) / period) * period)

describe('the beat clock', () => {
  it('finds the tempo of a steady pulse and puts its beats on it', () => {
    const clock = createBeatClock(HOP)
    const beats = run(clock, 0, 30, pulse(0.5))
    expect(clock.steady).toBe(true)
    expect(60 / clock.period).toBeCloseTo(120, 0)
    const settled = beats.filter((beat) => beat.time > 8)
    expect(settled.length).toBeGreaterThan(40)
    // The onset is seen at the end of its hop, so a beat may sit up to a hop after the pulse.
    for (const beat of settled) expect(nearestMultiple(beat.time, 0.5)).toBeLessThan(0.025)
  })

  it('handles a beat that is not a whole number of hops long', () => {
    const period = 60 / 128
    const clock = createBeatClock(HOP)
    const beats = run(clock, 0, 40, pulse(period)).filter((beat) => beat.time > 10)
    expect(60 / clock.period).toBeCloseTo(128, 0)
    for (const beat of beats) expect(nearestMultiple(beat.time, period)).toBeLessThan(0.03)
  })

  it('counts every beat once, in order', () => {
    const beats = run(createBeatClock(HOP), 0, 30, pulse(0.5))
    beats.forEach((beat, i) => expect(beat.index).toBe(i))
    for (let i = 1; i < beats.length; i++)
      expect((beats[i]?.time ?? 0) - (beats[i - 1]?.time ?? 0)).toBeGreaterThan(0.3)
  })

  it('says when the next beat is due before it arrives', () => {
    const clock = createBeatClock(HOP)
    run(clock, 0, 20, pulse(0.5))
    const coming = clock.upcoming()
    expect(coming).toBeDefined()
    expect((coming?.time ?? 0) - 20).toBeGreaterThan(0)
    expect((coming?.time ?? 0) - 20).toBeLessThanOrEqual(0.5 + 0.03)
    const next = run(clock, 20, 1, pulse(0.5))[0]
    expect(next?.index).toBe(coming?.index)
    expect(next?.time).toBeCloseTo(coming?.time ?? 0, 1)
  })

  it('keeps the count through a few missing kicks', () => {
    const clock = createBeatClock(HOP)
    // Two seconds with nothing, in the middle of a steady pulse.
    const gapped = (time: number) => (time > 15 && time < 17 ? 0 : pulse(0.5)(time))
    const beats = run(clock, 0, 30, gapped)
    const through = beats.filter((beat) => beat.time > 14.9 && beat.time < 17.1)
    expect(through.length).toBeGreaterThanOrEqual(4)
    expect(clock.steady).toBe(true)
    for (const beat of beats.filter((b) => b.time > 20))
      expect(nearestMultiple(beat.time, 0.5)).toBeLessThan(0.025)
  })

  it('prefers the tempo nearer two beats a second when half and double fit as well', () => {
    // An onset every quarter of a second: 240 a minute is out of range, 120 and 60 both fit.
    const clock = createBeatClock(HOP)
    run(clock, 0, 20, pulse(0.25))
    expect(60 / clock.period).toBeCloseTo(120, 0)
  })

  // A real dance track's intro: a clap on every other beat and nothing between. The onsets
  // repeat every 0.94 s and not at all every 0.47 s, and the beat is still 128.
  it('reads onsets on every other beat as the beat, at twice their rate', () => {
    const beat = 60 / 128
    const clock = createBeatClock(HOP)
    run(clock, 0, 30, pulse(2 * beat))
    expect(60 / clock.period).toBeCloseTo(128, 0)
    expect(clock.steady).toBe(true)
  })

  // The same track's drop: a kick on every beat, with a clap on every other beat that hits far
  // harder. Half the tempo fits those onsets better. Moving to it would halve the bar count.
  it('holds its tempo when every other beat hits harder', () => {
    const beat = 60 / 128
    const clock = createBeatClock(HOP)
    const groove = (time: number) => {
      const strong = pulse(2 * beat, beat)(time)
      return strong > 0 ? 60 : pulse(beat)(time)
    }
    run(clock, 0, 20, pulse(beat))
    const tempos: number[] = []
    for (let from = 20; from < 80; from += 2) {
      run(clock, from, 2, groove)
      tempos.push(Math.round(60 / clock.period))
    }
    expect(new Set(tempos)).toEqual(new Set([128]))
  })

  it('follows the music to a new tempo', () => {
    const clock = createBeatClock(HOP)
    run(clock, 0, 20, pulse(0.5))
    run(clock, 20, 20, pulse(0.4, 20))
    expect(60 / clock.period).toBeCloseTo(150, 0)
    expect(clock.steady).toBe(true)
  })

  it('finds no beat in silence, or in a few scattered onsets', () => {
    const silent = createBeatClock(HOP)
    expect(run(silent, 0, 20, () => 0)).toEqual([])
    expect(silent.steady).toBe(false)
    const sparse = createBeatClock(HOP)
    // One every four seconds: too few to call a beat, however evenly they fall.
    run(sparse, 0, 40, pulse(4))
    expect(sparse.steady).toBe(false)
  })

  // A pad's ripple repeats neatly, and without this it passed for a beat.
  it('finds no beat in rises too small to be something starting', () => {
    const clock = createBeatClock(HOP)
    run(clock, 0, 30, pulse(0.5, 0, 2))
    expect(clock.steady).toBe(false)
  })

  it('loses the beat a few seconds after the pulse stops', () => {
    const clock = createBeatClock(HOP)
    run(clock, 0, 20, pulse(0.5))
    expect(clock.steady).toBe(true)
    run(clock, 20, 14, () => 0)
    expect(clock.steady).toBe(false)
  })
})

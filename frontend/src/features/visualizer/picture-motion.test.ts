import { describe, expect, it } from 'vitest'

import { createPictureMotion, mixMotion } from './picture-motion'
import type { Feel } from './picture-motion'
import { MIX_MAX, MIX_MIN } from './visualizer-pairs'

const FPS = 60

/** Runs the motion for `seconds` at `period` seconds a beat, and returns what `read` saw each frame. */
function run<T>(
  motion: ReturnType<typeof createPictureMotion>,
  seconds: number,
  period: number,
  read: (feel: Feel, bars: number) => T,
  extra: Partial<Feel> = {},
  from = 0,
) {
  const seen: { time: number; value: T }[] = []
  for (
    let frame = Math.round(from * FPS) + 1;
    frame <= Math.round((from + seconds) * FPS);
    frame++
  ) {
    const time = frame / FPS
    const onBeat = period > 0 && Math.floor(time / period) > Math.floor((time - 1 / FPS) / period)
    const feel: Feel = {
      time,
      beat: onBeat ? Math.floor(time / period) * period : undefined,
      period,
      busy: 3,
      ...extra,
    }
    const bars = motion.step(feel)
    seen.push({ time, value: read(feel, bars) })
  }
  return seen
}

/** The times the mix starts a push: where it turns from easing back to moving out again. */
function pushes(seen: { time: number; value: number }[]) {
  return seen
    .filter((frame, i) => {
      const before = seen[i - 1]?.value ?? frame.value
      return frame.value > before + 1e-9 && before <= (seen[i - 2]?.value ?? before)
    })
    .map((frame) => frame.time)
}

describe('the mix', () => {
  it('stays where it was put with the motion off', () => {
    const motion = createPictureMotion()
    const seen = run(motion, 10, 0.5, (feel) => motion.mix(0.5, 'off', feel), { build: 0.8 })
    expect(seen.every((frame) => frame.value === 0.5)).toBe(true)
  })

  it('pushes towards the front preset on each beat and eases back before the next', () => {
    const motion = createPictureMotion()
    // 100 beats a minute: a beat every 0.6 s.
    const seen = run(motion, 6, 0.6, (feel) => motion.mix(0.5, 'pulse', feel))
    const peak = Math.max(...seen.map((frame) => frame.value))
    expect(peak).toBeGreaterThan(0.58)
    expect(peak).toBeLessThanOrEqual(0.62)
    // Just before each beat it is nearly back.
    const settled = seen.filter((frame) => frame.time > 1)
    for (const frame of settled.filter((f) => Math.abs((f.time % 0.6) - 0.58) < 0.005))
      expect(frame.value).toBeLessThan(0.52)
  })

  // Three flashes a second is where it becomes a risk to some people.
  it('never pushes more than twice a second, whatever the tempo', () => {
    for (const bpm of [90, 100, 117, 120, 123, 128, 150, 174, 200]) {
      const motion = createPictureMotion()
      const seen = run(motion, 20, 60 / bpm, (feel) => motion.mix(0.5, 'pulse', feel))
      const starts = pushes(seen).filter((time) => time > 2)
      expect(starts.length).toBeGreaterThan(8)
      for (let second = 2; second < 19; second += 0.1)
        expect(starts.filter((time) => time >= second && time < second + 1).length).toBeLessThan(3)
    }
  })

  it('pulses on every beat up to 115 a minute and every other beat when faster', () => {
    const spacing = (bpm: number) => {
      const motion = createPictureMotion()
      const seen = run(motion, 20, 60 / bpm, (feel) => motion.mix(0.5, 'pulse', feel))
      const starts = pushes(seen).filter((time) => time > 2)
      return ((starts.at(-1) ?? 0) - (starts[0] ?? 0)) / (starts.length - 1)
    }
    expect(spacing(100)).toBeCloseTo(0.6, 1)
    expect(spacing(115)).toBeCloseTo(60 / 115, 1)
    expect(spacing(128)).toBeCloseTo(120 / 128, 1)
    expect(spacing(174)).toBeCloseTo(120 / 174, 1)
  })

  it('does not pulse without a beat', () => {
    const motion = createPictureMotion()
    const seen = run(motion, 10, 0, (feel) => motion.mix(0.5, 'pulse', feel))
    expect(seen.every((frame) => frame.value === 0.5)).toBe(true)
  })

  it('sweeps across and back over eight bars', () => {
    const motion = createPictureMotion()
    const seen = run(motion, 16, 0.5, (feel) => motion.mix(0.5, 'sweep', feel))
    const at = (time: number) => seen.find((frame) => frame.time >= time)?.value ?? 0
    // Eight bars is 16 s: out by a quarter of the way through, back by half, the other way after.
    expect(at(4)).toBeCloseTo(0.7, 1)
    expect(at(8)).toBeCloseTo(0.5, 1)
    expect(at(12)).toBeCloseTo(0.3, 1)
    // It drifts: no frame moves it far.
    for (let i = 1; i < seen.length; i++)
      expect(Math.abs((seen[i]?.value ?? 0) - (seen[i - 1]?.value ?? 0))).toBeLessThan(0.005)
  })

  it('keeps sweeping, slowly, without a beat', () => {
    const motion = createPictureMotion()
    const seen = run(motion, 64, 0, (feel) => motion.mix(0.5, 'sweep', feel))
    expect(Math.max(...seen.map((frame) => frame.value))).toBeCloseTo(0.7, 1)
    expect(Math.min(...seen.map((frame) => frame.value))).toBeCloseTo(0.3, 1)
  })

  it('closes in on the front preset through a build', () => {
    const motion = createPictureMotion()
    const at = (build: number) =>
      run(motion, 0.1, 0.5, (feel) => motion.mix(0.4, 'sweep', feel), { build }).at(-1)?.value ?? 0
    expect(at(1)).toBeCloseTo(MIX_MAX)
    expect(at(0.5)).toBeGreaterThan(0.45)
    expect(at(0.5)).toBeLessThan(at(0.9))
  })

  it('stays inside the mix slider’s range', () => {
    for (const base of [MIX_MIN, MIX_MAX]) {
      const motion = createPictureMotion()
      const seen = [
        ...run(motion, 20, 0.5, (feel) => motion.mix(base, 'pulse', feel)),
        ...run(motion, 20, 0.5, (feel) => motion.mix(base, 'sweep', feel), {}, 20),
      ]
      for (const frame of seen) {
        expect(frame.value).toBeGreaterThanOrEqual(MIX_MIN)
        expect(frame.value).toBeLessThanOrEqual(MIX_MAX)
      }
    }
  })

  it('reads a stored choice, and takes anything else as off', () => {
    expect(mixMotion('pulse')).toBe('pulse')
    expect(mixMotion('sweep')).toBe('sweep')
    expect(mixMotion('')).toBe('off')
    expect(mixMotion('strobe')).toBe('off')
  })
})

describe('the split and the speed', () => {
  it('counts a bar every four beats, for the split to turn by', () => {
    const motion = createPictureMotion()
    const seen = run(motion, 8, 0.5, (_feel, bars) => bars)
    expect(seen.at(-1)?.value).toBeCloseTo(4, 1)
  })

  it('counts a slow bar every eight seconds without a beat', () => {
    const motion = createPictureMotion()
    const seen = run(motion, 16, 0, (_feel, bars) => bars)
    expect(seen.at(-1)?.value).toBeCloseTo(2, 1)
  })

  it('does not leap when a stalled tab comes back', () => {
    const motion = createPictureMotion()
    run(motion, 2, 0.5, (_feel, bars) => bars)
    const after = motion.step({ time: 62, period: 0.5, busy: 3 })
    expect(after).toBeLessThan(1.1)
  })

  it('runs the presets slower in sparse music and faster in busy music', () => {
    const sparse = createPictureMotion()
    run(sparse, 30, 0.5, () => 0, { busy: 0.5 })
    expect(sparse.speed(true)).toBeCloseTo(0.75, 2)
    const busy = createPictureMotion()
    run(busy, 30, 0.5, () => 0, { busy: 8 })
    expect(busy.speed(true)).toBeCloseTo(1.25, 2)
    expect(busy.speed(false)).toBe(1)
  })

  it('changes speed gradually', () => {
    const motion = createPictureMotion()
    const seen = run(motion, 10, 0.5, () => motion.speed(true), { busy: 8 })
    for (let i = 1; i < seen.length; i++)
      expect(Math.abs((seen[i]?.value ?? 1) - (seen[i - 1]?.value ?? 1))).toBeLessThan(0.002)
  })
})

import { describe, expect, it } from 'vitest'

import {
  BAND_COUNT,
  createEar,
  createHitWatch,
  createOnsets,
  HOP_SAMPLES,
  SILENT_DB,
} from './hearing'
import type { Hop } from './hearing'

const RATE = 48_000
const HOP_SECONDS = HOP_SAMPLES / RATE

type Heard = { time: number; bands: number[]; level: number }

/** Feeds `samples` to an ear in frames of `frame` samples, as the stage would, and keeps each hop. */
function hear(samples: Float32Array, frame = 800, window = 2048): Heard[] {
  const ear = createEar(RATE)
  const hops: Heard[] = []
  const keep = (hop: Hop) => hops.push({ time: hop.time, bands: [...hop.bands], level: hop.level })
  for (let end = frame; end <= samples.length; end += frame)
    ear.listen(samples.subarray(Math.max(0, end - window), end), end, keep)
  return hops
}

function tone(seconds: number, parts: [freq: number, gain: number][]) {
  const out = new Float32Array(Math.round(seconds * RATE))
  for (let i = 0; i < out.length; i++)
    for (const [freq, gain] of parts)
      out[i] = (out[i] ?? 0) + gain * Math.sin((2 * Math.PI * freq * i) / RATE)
  return out
}

/** A short low thump at each of `times`, over whatever `bed` already holds. */
function thumps(bed: Float32Array, times: number[], gain = 0.6) {
  const out = bed.slice()
  for (const time of times) {
    const start = Math.round(time * RATE)
    // Long enough to die away: a thump cut short ends in a click, which is a second onset.
    for (let i = 0; i < 0.4 * RATE && start + i < out.length; i++) {
      const t = i / RATE
      out[start + i] =
        (out[start + i] ?? 0) + gain * Math.sin(2 * Math.PI * 70 * t) * Math.exp(-t / 0.04)
    }
  }
  return out
}

/** The onset strength of every hop, and the times of the ones that are something starting. */
function onsetsOf(hops: Heard[], from = 0.2) {
  const onsets = createOnsets()
  const all = hops.map((hop) => ({ time: hop.time, ...onsets(Float32Array.from(hop.bands)) }))
  return all.filter((onset) => onset.time >= from)
}

describe('the ear', () => {
  it('reports a hop for every 512 samples, timed on the audio clock', () => {
    const hops = hear(tone(1, [[440, 0.2]]))
    expect(hops).toHaveLength(Math.floor(RATE / HOP_SAMPLES))
    expect(hops[0]?.time).toBeCloseTo(HOP_SECONDS, 6)
    expect(hops[1]?.time).toBeCloseTo(2 * HOP_SECONDS, 6)
    expect(hops[0]?.bands).toHaveLength(BAND_COUNT)
  })

  it('hears the same hops however the frames fall', () => {
    const samples = thumps(tone(2, [[220, 0.1]]), [0.5, 1, 1.5])
    const at60 = hear(samples, 800)
    // A slow frame, a fast one, and one that is not a whole number of hops.
    expect(hear(samples, 1600)).toEqual(at60.slice(0, hear(samples, 1600).length))
    expect(hear(samples, 333)).toEqual(at60.slice(0, hear(samples, 333).length))
  })

  it('picks up after a stall instead of hearing old samples twice', () => {
    const ear = createEar(RATE)
    const samples = tone(3, [[440, 0.2]])
    const times: number[] = []
    const keep = (hop: Hop) => times.push(hop.time)
    ear.listen(samples.subarray(0, 2048), 2048, keep)
    // Two seconds pass with no frame: the analyser only has the newest 2048 samples.
    ear.listen(samples.subarray(2 * RATE, 2 * RATE + 2048), 2 * RATE + 2048, keep)
    expect(times.filter((time) => time > 1)).not.toHaveLength(0)
    expect(Math.min(...times.filter((time) => time > 1))).toBeGreaterThanOrEqual(2)
    expect(new Set(times).size).toBe(times.length)
  })

  it('puts a low note in the low band and a high one in the high band', () => {
    const low = hear(tone(0.5, [[70, 0.3]])).at(-1)?.bands ?? []
    const high = hear(tone(0.5, [[9000, 0.3]])).at(-1)?.bands ?? []
    expect(low.indexOf(Math.max(...low))).toBe(0)
    expect(high.indexOf(Math.max(...high))).toBe(BAND_COUNT - 1)
  })

  it('reads silence as silence', () => {
    const hop = hear(new Float32Array(RATE)).at(-1)
    expect(hop?.level).toBeLessThan(SILENT_DB)
  })
})

describe('onsets', () => {
  it('finds each thump, within two hops of where it is', () => {
    const times = [0.5, 1, 1.5, 2, 2.5]
    const found = onsetsOf(hear(thumps(tone(3, [[440, 0.05]]), times))).filter(
      (onset) => onset.low > 6,
    )
    for (const time of times)
      expect(found.some((onset) => Math.abs(onset.time - time) <= 2 * HOP_SECONDS + 0.001)).toBe(
        true,
      )
    // Nothing between them.
    expect(found.every((onset) => times.some((time) => Math.abs(onset.time - time) < 0.05))).toBe(
      true,
    )
  })

  it('hears nothing start in a held note', () => {
    const found = onsetsOf(hear(tone(3, [[110, 0.2]])))
    expect(Math.max(...found.map((onset) => onset.strength))).toBe(0)
  })

  // The older detector took this for a kick three times a second.
  it('hears nothing start in two low notes that ripple against each other', () => {
    const found = onsetsOf(
      hear(
        tone(4, [
          [55, 0.12],
          [110, 0.09],
          [164.8, 0.09],
        ]),
      ),
    )
    expect(found.filter((onset) => onset.strength >= 3)).toHaveLength(0)
  })

  it('finds the same things starting at any volume', () => {
    const samples = thumps(tone(3, [[440, 0.05]]), [0.5, 1, 1.5, 2])
    // One thump rises over a few hops and a few bands. Each run of them is one thing starting.
    const starts = (heard: Heard[]) =>
      onsetsOf(heard)
        .filter((onset) => onset.strength >= 6)
        .map((onset) => onset.time)
        .filter((time, i, times) => i === 0 || time - (times[i - 1] ?? 0) > 0.05)
    const loud = starts(hear(samples))
    expect(loud).toHaveLength(4)
    // 30 dB down: the slider near the bottom.
    expect(starts(hear(samples.map((value) => value * 0.03)))).toEqual(loud)
  })

  it('ignores noise down in the silence', () => {
    const noise = Float32Array.from({ length: RATE }, (_, i) => 1e-5 * Math.sin(i * 12.9898) ** 3)
    expect(Math.max(...onsetsOf(hear(noise)).map((onset) => onset.strength))).toBe(0)
  })
})

describe('the hit watch', () => {
  /**
   * Feeds `seconds` of a kick every half second. `peak` is how hard each kick lands in the low
   * band, in decibels, and the low end sits 15 dB under that between kicks. Returns when it said
   * hit, in seconds from the start of this stretch.
   */
  function feed(watch: ReturnType<typeof createHitWatch>, seconds: number, peak: number) {
    const hits: number[] = []
    for (let hop = 0; hop * HOP_SECONDS < seconds; hop++) {
      const into = (hop * HOP_SECONDS) % 0.5
      // A kick takes two hops to reach its peak, as a real one does.
      const kick = into < 2 * HOP_SECONDS
      const level = into < HOP_SECONDS ? peak - 8 : peak
      if (watch(kick ? level : peak - 15, into < HOP_SECONDS ? 12 : 0)) hits.push(hop * HOP_SECONDS)
    }
    return hits
  }

  it('calls a hit when the low end comes back after a quiet stretch, once', () => {
    const watch = createHitWatch(HOP_SECONDS)
    expect(feed(watch, 20, -60)).toEqual([])
    const hits = feed(watch, 10, -20)
    expect(hits).toHaveLength(1)
    expect(hits[0]).toBeLessThan(0.1)
  })

  // On a real dance track the build's low end peaked 9 dB under the drop's. It was not silent.
  it('calls a drop a hit when the build before it still had bass', () => {
    const watch = createHitWatch(HOP_SECONDS)
    expect(feed(watch, 16, -12)).toEqual([])
    const hits = feed(watch, 8, -3)
    expect(hits).toHaveLength(1)
    // On the kick itself, as it reaches its peak.
    expect(hits[0]).toBeLessThan(0.05)
  })

  it('does not call the kicks of a steady groove hits, though each stands far above the bed', () => {
    expect(feed(createHitWatch(HOP_SECONDS), 60, -6)).toEqual([])
  })

  it('does not call the first note of a song a hit', () => {
    expect(feed(createHitWatch(HOP_SECONDS), 10, -20)).toEqual([])
  })

  it('does not call a hit when the same level comes back after a one-bar gap', () => {
    const watch = createHitWatch(HOP_SECONDS)
    feed(watch, 20, -20)
    for (let hop = 0; hop * HOP_SECONDS < 2; hop++) watch(-100, 0)
    expect(feed(watch, 5, -20)).toEqual([])
  })

  it('does call a hit when the bass comes back after four bars of nothing', () => {
    const watch = createHitWatch(HOP_SECONDS)
    feed(watch, 20, -20)
    for (let hop = 0; hop * HOP_SECONDS < 8; hop++) watch(-100, 0)
    expect(feed(watch, 5, -20)).toHaveLength(1)
  })
})

// The server's waveform (`backend/library/waveform.py`) worked out here from a clip, so the tests
// can give the song map what `player/waveform/{trackId}` would: 800 points, each how loud that
// stretch is against the song's own range, with the bass, mids and highs each against its own
// average. The numbers and rules are the Python's. The filters are not ffmpeg's exactly, which
// does not matter to a map that looks at sections many seconds long.
import { biquad } from '../hearing'
import type { Clip } from './clips'
import { CLIP_RATE } from './clips'

const POINTS = 800
const WINDOW_SECONDS = 0.0125
const BASS_TOP_HZ = 200
const HIGHS_FROM_HZ = 2000
const MIN_RANGE_DB = 6
const MAX_RANGE_DB = 30
const QUIET_SHARE = 0.05
const BAND_CEILING = 4

export type Waveform = { peaks: number[]; bands: [number, number, number][] }

// Each edge is filtered twice, as the server does, for a steeper cut.
function twice(kind: 'lowpass' | 'highpass', freq: number) {
  const first = biquad(kind, freq, Math.SQRT1_2, CLIP_RATE)
  const second = biquad(kind, freq, Math.SQRT1_2, CLIP_RATE)
  return (sample: number) => second(first(sample))
}

// The mean of each of `points` even runs of windows (`fold_windows`).
function fold(powers: Float64Array, points: number) {
  const out = new Float64Array(points)
  for (let point = 0; point < points; point++) {
    const start = Math.floor((point * powers.length) / points)
    const end = Math.max(start + 1, Math.floor(((point + 1) * powers.length) / points))
    let sum = 0
    for (let i = start; i < end; i++) sum += powers[i] ?? 0
    out[point] = sum / (end - start)
  }
  return out
}

// `loudness_levels`: decibels, stretched from the song's quiet end to its loudest point.
function loudness(folded: Float64Array) {
  const levels = Array.from(folded, (power) => (power > 0 ? 10 * Math.log10(power) : -Infinity))
  const heard = levels.filter((level) => level > -Infinity).sort((a, b) => a - b)
  const top = heard[heard.length - 1]
  if (top === undefined) return levels.map(() => 0)
  const music = heard.filter((level) => level >= top - MAX_RANGE_DB)
  const span = Math.max(MIN_RANGE_DB, top - (music[Math.floor(music.length * QUIET_SHARE)] ?? top))
  return levels.map((level) =>
    level === -Infinity
      ? 0
      : Math.round(Math.min(1, Math.max(0, (level - (top - span)) / span)) * 255) / 255,
  )
}

// `band_levels`: amplitude against the band's own average, 1 at four times the average.
function band(folded: Float64Array) {
  const amplitude = Array.from(folded, Math.sqrt)
  const usual = amplitude.reduce((sum, value) => sum + value, 0) / amplitude.length
  return amplitude.map((value) =>
    usual > 0 ? Math.round(Math.min(1, value / (usual * BAND_CEILING)) * 255) / 255 : 0,
  )
}

const cache = new Map<string, Waveform>()

/** The waveform the server would send for `clip`. */
export function waveformOf(clip: Clip): Waveform {
  const known = cache.get(clip.name)
  if (known) return known
  const window = Math.round(WINDOW_SECONDS * CLIP_RATE)
  const count = Math.ceil(clip.samples.length / window)
  const powers = [0, 1, 2, 3].map(() => new Float64Array(count))
  const bass = twice('lowpass', BASS_TOP_HZ)
  const midsLow = twice('highpass', BASS_TOP_HZ)
  const midsHigh = twice('lowpass', HIGHS_FROM_HZ)
  const highs = twice('highpass', HIGHS_FROM_HZ)
  for (let i = 0; i < clip.samples.length; i++) {
    const sample = clip.samples[i] ?? 0
    const values = [sample, bass(sample), midsHigh(midsLow(sample)), highs(sample)]
    const at = Math.floor(i / window)
    values.forEach((value, channel) => {
      const run = powers[channel]
      if (run) run[at] = (run[at] ?? 0) + (value * value) / window
    })
  }
  const [whole, ...split] = powers.map((run) => fold(run, POINTS))
  const [low, mid, high] = split.map(band)
  const peaks = whole ? loudness(whole) : []
  const waveform: Waveform = {
    peaks,
    bands: peaks.map((_, i) => [low?.[i] ?? 0, mid?.[i] ?? 0, high?.[i] ?? 0]),
  }
  cache.set(clip.name, waveform)
  return waveform
}

// Made-up audio with known answers, for testing when the visualizer changes. Every clip is built
// from a seed, so a bar line or a drop is at an exact time and the same every run. Nothing here is
// a recording: these stand in for kinds of music, and say nothing about how a real song sounds.
//
//   drum loop      kick 1 and 3, snare 2 and 4, hats, a crash every 8 bars
//   shaped song    intro, build, drop, breakdown, build, drop, outro
//   pad            slow chords, no drums at all
//   plucked        strummed strings, no drum
//   voice          one sung line with breaths
//   swell          strings that rise and fall

export const CLIP_RATE = 48_000

export type Clip = {
  name: string
  samples: Float32Array
  /** Seconds. */
  length: number
  /** Every beat and every bar line, in seconds. Empty where the clip has no pulse. */
  beats: readonly number[]
  bars: readonly number[]
  /** Where the drops land, and where the fading outro starts, in seconds. */
  drops: readonly number[]
  outro?: number
}

// mulberry32, as `blend-shapes.ts` uses: the same numbers for the same seed everywhere.
function seeded(seed: number) {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let mixed = Math.imul(state ^ (state >>> 15), state | 1)
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61)
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296
  }
}

const at = (seconds: number) => Math.round(seconds * CLIP_RATE)

function add(out: Float32Array, index: number, value: number) {
  if (index < out.length) out[index] = (out[index] ?? 0) + value
}

/** A kick: a sine that falls from 140 Hz to 50 Hz and dies in a fifth of a second. */
function addKick(out: Float32Array, start: number, gain: number) {
  const length = at(0.18)
  let phase = 0
  for (let i = 0; i < length; i++) {
    const t = i / CLIP_RATE
    phase += (2 * Math.PI * (50 + 90 * Math.exp(-t / 0.03))) / CLIP_RATE
    add(out, start + i, gain * Math.sin(phase) * Math.exp(-t / 0.07))
  }
}

/** A burst of noise with the lows taken out: a snare, a hat or a crash, by its length. */
function addNoise(
  out: Float32Array,
  start: number,
  gain: number,
  seconds: number,
  random: () => number,
  cut: number,
) {
  const length = at(seconds)
  let low = 0
  for (let i = 0; i < length; i++) {
    const white = random() * 2 - 1
    low += (white - low) * cut
    add(out, start + i, gain * (white - low) * Math.exp(-i / CLIP_RATE / (seconds / 4)))
  }
}

/** A held note that fades in and out, with `harmonics` overtones. */
function addTone(
  out: Float32Array,
  start: number,
  seconds: number,
  freq: number,
  gain: number,
  attack: number,
  release: number,
  harmonics = 1,
) {
  const length = at(seconds)
  for (let i = 0; i < length; i++) {
    const t = i / CLIP_RATE
    const envelope = Math.min(1, t / attack) * Math.min(1, (seconds - t) / release)
    let value = 0
    for (let h = 1; h <= harmonics; h++) value += Math.sin(2 * Math.PI * freq * h * t) / h
    add(out, start + i, gain * envelope * value)
  }
}

/** A plucked string: bright at the start, the overtones dying first. */
function addPluck(out: Float32Array, start: number, freq: number, gain: number) {
  const length = at(0.7)
  for (let i = 0; i < length; i++) {
    const t = i / CLIP_RATE
    let value = 0
    for (let h = 1; h <= 4; h++)
      value += (Math.sin(2 * Math.PI * freq * h * t) / h) * Math.exp(-t * h * 2.4)
    add(out, start + i, gain * value * Math.min(1, t / 0.004))
  }
}

const cache = new Map<string, Clip>()

// A clip is millions of samples, so each is made once per test run.
function once(name: string, make: () => Omit<Clip, 'name'>): Clip {
  const known = cache.get(name)
  if (known) return known
  const clip = { name, ...make() }
  cache.set(name, clip)
  return clip
}

// The kick draws no random numbers, so leaving it out changes nothing else: the snares, hats and
// crashes of the two loops are the same samples.
const drums = (name: string, kick: boolean) =>
  once(name, () => {
    const length = 180
    const beat = 0.5
    const out = new Float32Array(at(length))
    const random = seeded(1)
    const beats: number[] = []
    const bars: number[] = []
    for (let n = 0; n * beat < length; n++) {
      const t = n * beat
      const inBar = n % 4
      beats.push(t)
      if (inBar === 0) bars.push(t)
      if (inBar === 1 || inBar === 3) addNoise(out, at(t), 0.35, 0.12, random, 0.2)
      else if (kick) addKick(out, at(t), 0.8)
      addNoise(out, at(t), 0.12, 0.04, random, 0.6)
      addNoise(out, at(t + beat / 2), 0.1, 0.04, random, 0.6)
      if (n % 32 === 0) addNoise(out, at(t), 0.3, 0.8, random, 0.5)
    }
    return { samples: out, length, beats, bars, drops: [] }
  })

/** Three minutes of one drum pattern at 120 bpm. A bar is exactly two seconds. */
export const drumLoop = () => drums('drum loop, 120 bpm', true)

/**
 * The same loop with the kick taken out and everything else left as it was. A score that says a
 * preset follows the kick has to fall when the preset is drawn against this.
 */
export const drumLoopNoKick = () => drums('drum loop, no kick', false)

export const SHAPED_BPM = 128

/**
 * A song with a shape, at 128 bpm, where 16 bars is exactly 30 s:
 *
 *     0  intro       pad and hats, no kick
 *    30  build       a snare roll that speeds up under a rising note
 *    45  drop        kick, bass, hats, lead
 *   105  breakdown   pad and hats
 *   135  build
 *   150  drop
 *   210  outro       the same kick and bass, fading to nothing
 *   240  end
 */
export const shapedSong = () =>
  once('shaped song, 128 bpm', () => {
    const length = 240
    const beat = 60 / SHAPED_BPM
    const out = new Float32Array(at(length))
    const random = seeded(3)
    const roots = [55, 55, 65.4, 49]
    const beats: number[] = []
    const bars: number[] = []
    const kindAt = (t: number) => {
      if (t < 30) return 'quiet'
      if (t < 45) return 'build'
      if (t < 105) return 'drop'
      if (t < 135) return 'quiet'
      if (t < 150) return 'build'
      return t < 210 ? 'drop' : 'outro'
    }

    for (let n = 0; n * beat < length - 0.001; n++) {
      const t = n * beat
      const inBar = n % 4
      const root = roots[Math.floor(n / 4) % roots.length] ?? 55
      const kind = kindAt(t)
      beats.push(t)
      if (inBar === 0) bars.push(t)
      if (kind === 'quiet') {
        if (inBar === 0) {
          addTone(out, at(t), beat * 4, root * 4, 0.12, 0.4, 0.4, 3)
          addTone(out, at(t), beat * 4, root * 6, 0.08, 0.4, 0.4, 2)
        }
        addNoise(out, at(t + beat / 2), 0.06, 0.04, random, 0.6)
      } else if (kind === 'build') {
        const into = (t - (t < 60 ? 30 : 135)) / 15
        let hits = 8
        if (into < 0.5) hits = 2
        else if (into < 0.8) hits = 4
        for (let hit = 0; hit < hits; hit++)
          addNoise(out, at(t + (hit * beat) / hits), 0.12 + 0.25 * into, 0.06, random, 0.25)
        addTone(out, at(t), beat, root * 8 * (1 + into), 0.05 + 0.1 * into, 0.02, 0.05, 2)
      } else {
        const fade = kind === 'outro' ? Math.max(0, 1 - (t - 210) / 30) : 1
        addKick(out, at(t), 0.8 * fade)
        addTone(out, at(t + beat / 2), beat / 2, root, 0.3 * fade, 0.01, 0.05, 2)
        addNoise(out, at(t + beat / 2), 0.12 * fade, 0.04, random, 0.6)
        if (inBar === 1 || inBar === 3) addNoise(out, at(t), 0.3 * fade, 0.12, random, 0.2)
        if (kind === 'drop') addTone(out, at(t), beat * 0.9, root * 8, 0.08, 0.01, 0.1, 4)
      }
    }
    return { samples: out, length, beats, bars, drops: [45, 150], outro: 210 }
  })

/** Two minutes of slow chords with a low root under each, and nothing that hits. */
export const padSong = () =>
  once('pad, no drums', () => {
    const length = 120
    const each = 12
    const out = new Float32Array(at(length))
    const chords = [
      [110, 164.8, 220, 277.2],
      [98, 146.8, 196, 246.9],
      [87.3, 130.8, 174.6, 220],
      [103.8, 155.6, 207.7, 261.6],
    ]
    for (let n = 0; n * each < length; n++) {
      const chord = chords[n % chords.length] ?? []
      for (const freq of chord) addTone(out, at(n * each), each + 3, freq, 0.09, 4, 4, 3)
      addTone(out, at(n * each), each + 3, (chord[0] ?? 110) / 2, 0.12, 5, 5, 1)
    }
    return { samples: out, length, beats: [], bars: [], drops: [] }
  })

/**
 * Strummed strings at 100 bpm with no drum: even eighths, the beats a little harder. A pulse, but
 * nothing in the kick's range that hits.
 */
export const pluckedSong = () =>
  once('plucked strings, 100 bpm', () => {
    const length = 96
    const beat = 0.6
    const out = new Float32Array(at(length))
    const chords = [
      [82.4, 123.5, 164.8, 207.7, 246.9, 329.6],
      [110, 164.8, 220, 277.2, 329.6],
      [98, 146.8, 196, 246.9, 293.7, 392],
      [73.4, 110, 146.8, 185, 220],
    ]
    const strum = [1, 0.45, 0.7, 0.45, 0.9, 0.45, 0.7, 0.45]
    const beats: number[] = []
    const bars: number[] = []
    for (let n = 0; (n * beat) / 2 < length; n++) {
      const t = (n * beat) / 2
      if (n % 2 === 0) beats.push(t)
      if (n % 8 === 0) bars.push(t)
      const strength = strum[n % strum.length] ?? 0
      const chord = chords[Math.floor(n / 8) % chords.length] ?? []
      chord.forEach((freq, string) => addPluck(out, at(t + string * 0.008), freq, 0.09 * strength))
    }
    return { samples: out, length, beats, bars, drops: [] }
  })

/** One sung line with vibrato, in phrases of six and a half seconds with a breath between. */
export const voiceSong = () =>
  once('one voice', () => {
    const length = 96
    const out = new Float32Array(at(length))
    const notes = [220, 246.9, 261.6, 293.7, 261.6, 246.9, 220, 196]
    let phase = 0
    for (let i = 0; i < out.length; i++) {
      const t = i / CLIP_RATE
      const into = t % 8
      const sung = into < 6.5 ? Math.min(1, into / 0.3) * Math.min(1, (6.5 - into) / 0.5) : 0
      const note = notes[Math.floor(t) % notes.length] ?? 220
      phase += (2 * Math.PI * note * (1 + 0.012 * Math.sin(2 * Math.PI * 5.5 * t))) / CLIP_RATE
      let value = 0
      for (let h = 1; h <= 8; h++) value += Math.sin(phase * h) / (h === 3 || h === 4 ? h * 0.6 : h)
      out[i] = 0.12 * sung * value
    }
    return { samples: out, length, beats: [], bars: [], drops: [] }
  })

/** Strings that rise 26 dB over twenty seconds and fall back over the next twenty. */
export const swellSong = () =>
  once('string swell', () => {
    const length = 120
    const out = new Float32Array(at(length))
    const freqs = [65.4, 98, 130.8, 196, 261.6, 329.6, 392]
    for (let i = 0; i < out.length; i++) {
      const t = i / CLIP_RATE
      const cycle = (t % 40) / 40
      const up = cycle < 0.5 ? cycle * 2 : 2 - cycle * 2
      let value = 0
      for (const freq of freqs)
        value += Math.sin(2 * Math.PI * freq * t) + 0.5 * Math.sin(4 * Math.PI * freq * t)
      out[i] = 0.0025 * 10 ** ((up * 26) / 20) * value
    }
    return { samples: out, length, beats: [], bars: [], drops: [] }
  })

/** The same clip, turned down or up by `decibels`, as the volume slider would. */
export function atVolume(clip: Clip, decibels: number): Clip {
  const gain = 10 ** (decibels / 20)
  return {
    ...clip,
    name: `${clip.name}, ${decibels} dB`,
    samples: clip.samples.map((value) => value * gain),
  }
}

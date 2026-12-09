// The browser's AnalyserNode worked out by hand, as the Web Audio spec describes it, so the tests
// can give the detectors what a real page would: a Blackman window over the newest samples, a
// Fourier transform, and each bin as a byte from -100 dB (0) to -30 dB (255). No smoothing, which
// is how `audio-graph.ts` sets its analyser.

const MIN_DECIBELS = -100
const MAX_DECIBELS = -30

// In place, radix 2. `re` and `im` are the same power-of-two length.
function transform(re: Float64Array, im: Float64Array) {
  const size = re.length
  for (let i = 1, j = 0; i < size; i++) {
    let bit = size >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
    if (i < j) {
      const real = re[i] ?? 0
      const imaginary = im[i] ?? 0
      re[i] = re[j] ?? 0
      im[i] = im[j] ?? 0
      re[j] = real
      im[j] = imaginary
    }
  }

  for (let span = 2; span <= size; span <<= 1) {
    const turn = (-2 * Math.PI) / span
    const stepReal = Math.cos(turn)
    const stepImaginary = Math.sin(turn)
    for (let start = 0; start < size; start += span) {
      let real = 1
      let imaginary = 0
      for (let k = 0; k < span / 2; k++) {
        const a = start + k
        const b = a + span / 2
        const bReal = (re[b] ?? 0) * real - (im[b] ?? 0) * imaginary
        const bImaginary = (re[b] ?? 0) * imaginary + (im[b] ?? 0) * real
        re[b] = (re[a] ?? 0) - bReal
        im[b] = (im[a] ?? 0) - bImaginary
        re[a] = (re[a] ?? 0) + bReal
        im[a] = (im[a] ?? 0) + bImaginary
        const next = real * stepReal - imaginary * stepImaginary
        imaginary = real * stepImaginary + imaginary * stepReal
        real = next
      }
    }
  }
}

/** A model of one analyser, reused from frame to frame. `fftSize` is a power of two. */
export function createAnalyserModel(fftSize: number) {
  const window = Float64Array.from({ length: fftSize }, (_, n) => {
    const turn = (2 * Math.PI * n) / fftSize
    return 0.42 - 0.5 * Math.cos(turn) + 0.08 * Math.cos(2 * turn)
  })
  const re = new Float64Array(fftSize)
  const im = new Float64Array(fftSize)
  const scale = 255 / (MAX_DECIBELS - MIN_DECIBELS)

  return {
    /**
     * What `getByteFrequencyData` gives for the `fftSize` samples that end just before `end`.
     * Samples from before the clip started count as silence.
     */
    byteFrequencyData(samples: Float32Array, end: number, out: Uint8Array) {
      for (let n = 0; n < fftSize; n++) {
        const index = end - fftSize + n
        re[n] = (index >= 0 ? (samples[index] ?? 0) : 0) * (window[n] ?? 0)
        im[n] = 0
      }
      transform(re, im)
      for (let bin = 0; bin < fftSize / 2; bin++) {
        const magnitude = Math.hypot(re[bin] ?? 0, im[bin] ?? 0) / fftSize
        const decibels = magnitude > 0 ? 20 * Math.log10(magnitude) : -Infinity
        out[bin] = Math.max(0, Math.min(255, Math.floor(scale * (decibels - MIN_DECIBELS))))
      }
    },
  }
}

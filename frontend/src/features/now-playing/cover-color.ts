import type { Rgb } from '../../theme/color'

/* The cover's dominant color, for the wash behind Now Playing. The reading happens on a small
   canvas that is never attached, so a big cover costs a 24 by 24 read and no more. */

/** Pixels a side. Enough to tell what dominates, and few enough to be free. */
const SAMPLE = 24
const MAX_CACHED = 40

const CHANNEL_MAX = 255
const RGBA_STRIDE = 4
const ALPHA_OFFSET = 3
/** Pixels less opaque than this (of 255) are see-through and carry no color. */
const MIN_ALPHA = 128
/** Near-black and near-white cutoffs, of 255. */
const NEAR_BLACK = 24
const NEAR_WHITE = 232
/** Keeping the top 3 bits of each channel gives 8 levels, so 8 * 8 * 8 = 512 buckets. */
const BUCKET_DROP_BITS = 5
const BUCKET_BITS = 3
/** Extra weight a fully saturated pixel gets over a grey one (grey is 1, saturated is 3). */
const SATURATION_BONUS = 2

type Bucket = { weight: number; count: number; r: number; g: number; b: number }

/**
 * The most represented color in RGBA pixel data. Pixels are grouped into 512 coarse buckets, and a
 * saturated pixel counts for up to three times a grey one, so a cover that is mostly grey with a
 * band of red gives the red. Near-black, near-white and see-through pixels have no hue worth
 * washing with and are skipped. Returns null when nothing is left, as for a cover that is only
 * black and white.
 */
export function dominantColor(data: ArrayLike<number>): Rgb | null {
  const buckets = new Map<number, Bucket>()
  for (let at = 0; at + ALPHA_OFFSET < data.length; at += RGBA_STRIDE) {
    const r = data[at] ?? 0
    const g = data[at + 1] ?? 0
    const b = data[at + 2] ?? 0
    if ((data[at + ALPHA_OFFSET] ?? 0) < MIN_ALPHA) continue
    const high = Math.max(r, g, b)
    const low = Math.min(r, g, b)
    if (high < NEAR_BLACK || low > NEAR_WHITE) continue
    const key =
      ((r >> BUCKET_DROP_BITS) << (2 * BUCKET_BITS)) |
      ((g >> BUCKET_DROP_BITS) << BUCKET_BITS) |
      (b >> BUCKET_DROP_BITS)
    const bucket = buckets.get(key) ?? { weight: 0, count: 0, r: 0, g: 0, b: 0 }
    bucket.weight += 1 + (SATURATION_BONUS * (high - low)) / CHANNEL_MAX
    bucket.count += 1
    bucket.r += r
    bucket.g += g
    bucket.b += b
    buckets.set(key, bucket)
  }

  let best: Bucket | null = null
  for (const bucket of buckets.values()) if (!best || bucket.weight > best.weight) best = bucket
  if (!best) return null

  return { r: best.r / best.count, g: best.g / best.count, b: best.b / best.count, a: 1 }
}

/* Kept for the session, per cover: the URL is `/api/player/art/` plus the cover id, so it is the id
   in effect. A track that comes round again, or another track of the same album, is not read twice.
   Only a finished read is kept: a cover that failed to load may load next time. */
const cache = new Map<string, Rgb | null>()

/* Reads that are still under way, so the wash and the glow asking for the same cover in the same
   render share one decode. A read leaves this map when it settles, whichever way it went. */
const pending = new Map<string, Promise<Rgb | null>>()

/**
 * Reads the cover at `url` and resolves to its dominant color, or null on any failure: it does not
 * load, the canvas is unavailable, or the browser refuses the pixels. Covers come from
 * `/api/player/art/`, the page's own origin, so the canvas is never tainted.
 */
export function sampleCover(url: string): Promise<Rgb | null> {
  const known = cache.get(url)
  if (known !== undefined) return Promise.resolve(known)
  const reading = pending.get(url)
  if (reading) return reading

  const started = readCover(url).finally(() => pending.delete(url))
  pending.set(url, started)

  return started
}

function readCover(url: string): Promise<Rgb | null> {
  return new Promise((resolve) => {
    const image = new Image()
    image.onerror = () => resolve(null)
    image.onload = () => {
      try {
        const canvas = document.createElement('canvas')
        canvas.width = SAMPLE
        canvas.height = SAMPLE
        const context = canvas.getContext('2d', { willReadFrequently: true })
        if (!context) {
          resolve(null)

          return
        }
        context.drawImage(image, 0, 0, SAMPLE, SAMPLE)
        const color = dominantColor(context.getImageData(0, 0, SAMPLE, SAMPLE).data)
        if (cache.size >= MAX_CACHED) {
          const oldest = cache.keys().next()
          if (!oldest.done) cache.delete(oldest.value)
        }
        cache.set(url, color)
        resolve(color)
      } catch {
        resolve(null)
      }
    }
    image.src = url
  })
}

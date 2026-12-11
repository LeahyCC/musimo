// The shape of `preset-scores.json`: what `watch-presets.ts` writes and `write-preset-piles.ts`
// reads. Read through this, so a file from an older script fails here and not half way through.
import { z } from 'zod'

const watched = z.object({
  moves: z.number(),
  kick: z.number(),
  snare: z.number(),
  level: z.number(),
  fps: z.number(),
})

export const scoreFile = z.object({
  about: z.string(),
  clip: z.string(),
  /** Where in the clip the watching starts, and for how long, in seconds. */
  from: z.number(),
  seconds: z.number(),
  frame: z.tuple([z.number(), z.number()]),
  /** How many times each preset was watched. Its scores are the average. */
  runs: z.number(),
  /** What drew the pictures, as WebGL names it. */
  renderer: z.string(),
  presets: z.record(z.string(), watched),
  /** Presets whose picture stayed black, and presets that never appeared. In no pile. */
  black: z.array(z.string()),
  failed: z.array(z.string()),
})

export type ScoreFile = z.infer<typeof scoreFile>

/** The file `watch-presets.ts` writes by default, beside the scripts. */
export const SCORES = new URL('preset-scores.json', import.meta.url)

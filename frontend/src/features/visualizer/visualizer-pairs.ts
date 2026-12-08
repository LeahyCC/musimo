// Two presets held on screen at once, and the ones a person saved.
//
//   behind ──────────► front      a melt, stopped part way
//            │ mix
//
// The front preset is the one the pickers show. `mix` is how far the melt got before it stopped,
// so it is the front's share of the picture, and the shape and seed say where the two meet.
import { z } from 'zod'

import { isShapeId } from './blend-shapes'
import type { ShapeId } from './blend-shapes'
import { presetLabel, presetPack } from './visualizer-presets'

// Either end would leave one preset alone on screen, and butterchurn ends the melt at 1.
export const MIX_MIN = 0.1
export const MIX_MAX = 0.9
export const MIX_STEP = 0.05
export const MIX_DEFAULT = 0.5

export function clampMix(value: number) {
  if (!Number.isFinite(value)) return MIX_DEFAULT
  return Math.min(MIX_MAX, Math.max(MIX_MIN, value))
}

/** A stored mix, or the default where nothing usable was stored. */
export const mixFrom = (text: string) => (text ? clampMix(Number(text)) : MIX_DEFAULT)

export type SavedPair = {
  front: string
  behind: string
  mix: number
  shape: ShapeId
  seed: number
}

/** More than a list can show usefully, and plenty for something kept in the browser. */
export const PAIRS_MAX = 40

const storedPair = z.object({
  front: z.string(),
  behind: z.string(),
  mix: z.number(),
  shape: z.string(),
  seed: z.number(),
})

/** Whether `front` over `behind` is two different presets that the packs have. */
export const isPair = (front: string, behind: string) =>
  front !== behind && presetPack(front) !== undefined && presetPack(behind) !== undefined

/**
 * The saved pairs from what the browser stored. Anything that is not a list, and any pair whose
 * presets the packs no longer have, is dropped without a word: it is a convenience, not a record.
 */
export function parsePairs(text: string): SavedPair[] {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return []
  }
  if (!Array.isArray(raw)) return []
  const pairs: SavedPair[] = []
  for (const item of raw) {
    const parsed = storedPair.safeParse(item)
    if (!parsed.success) continue
    const { front, behind, mix, shape, seed } = parsed.data
    if (!isPair(front, behind) || !isShapeId(shape) || !Number.isFinite(seed)) continue
    if (pairs.some((pair) => samePair(pair, { front, behind }))) continue
    pairs.push({ front, behind, mix: clampMix(mix), shape, seed: Math.trunc(seed) })
  }
  return pairs.slice(0, PAIRS_MAX)
}

/** The same two presets, the same way round. Mix and shape are how it is drawn, not which it is. */
export const samePair = (
  a: Pick<SavedPair, 'front' | 'behind'>,
  b: Pick<SavedPair, 'front' | 'behind'>,
) => a.front === b.front && a.behind === b.behind

/** `pairs` with `pair` first. Saving a pair again updates how it is drawn. */
export function withPair(pairs: readonly SavedPair[], pair: SavedPair): SavedPair[] {
  return [pair, ...pairs.filter((other) => !samePair(other, pair))].slice(0, PAIRS_MAX)
}

export function withoutPair(
  pairs: readonly SavedPair[],
  pair: Pick<SavedPair, 'front' | 'behind'>,
): SavedPair[] {
  return pairs.filter((other) => !samePair(other, pair))
}

/** "Cauldron + Rewop": the front preset, then the one behind it. */
export const pairLabel = (pair: Pick<SavedPair, 'front' | 'behind'>) =>
  `${presetLabel(pair.front)} + ${presetLabel(pair.behind)}`

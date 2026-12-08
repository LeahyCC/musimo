import { describe, expect, it } from 'vitest'

import {
  clampMix,
  isPair,
  MIX_DEFAULT,
  MIX_MAX,
  MIX_MIN,
  mixFrom,
  pairLabel,
  PAIRS_MAX,
  parsePairs,
  samePair,
  withoutPair,
  withPair,
} from './visualizer-pairs'
import type { SavedPair } from './visualizer-pairs'
import { PRESET_NAMES } from './visualizer-presets'

const CAULDRON = 'Geiss - Cauldron - painterly 2 (saturation remix)'
const REWOP = 'Unchained - Rewop'
const pair: SavedPair = { front: CAULDRON, behind: REWOP, mix: 0.5, shape: 'circle', seed: 12 }

describe('the mix', () => {
  it('stays where both presets show', () => {
    expect(clampMix(0)).toBe(MIX_MIN)
    expect(clampMix(1)).toBe(MIX_MAX)
    expect(clampMix(0.35)).toBe(0.35)
    expect(clampMix(Number.NaN)).toBe(MIX_DEFAULT)
  })

  it('reads what was stored', () => {
    expect(mixFrom('')).toBe(MIX_DEFAULT)
    expect(mixFrom('0.7')).toBe(0.7)
    expect(mixFrom('lots')).toBe(MIX_DEFAULT)
    expect(mixFrom('4')).toBe(MIX_MAX)
  })
})

describe('saved pairs', () => {
  it('reads back what it stored', () => {
    expect(parsePairs(JSON.stringify([pair]))).toEqual([pair])
  })

  it('drops what it cannot use', () => {
    expect(parsePairs('')).toEqual([])
    expect(parsePairs('{"front":"a"}')).toEqual([])
    expect(
      parsePairs(
        JSON.stringify([
          { ...pair, front: 'a preset that left the pack' },
          { ...pair, behind: CAULDRON },
          { ...pair, shape: 'plasma3' },
          { front: CAULDRON },
          'Cauldron',
          pair,
          // The same two again, drawn another way: the first one stands.
          { ...pair, mix: 0.2 },
        ]),
      ),
    ).toEqual([pair])
  })

  it('brings a stored mix and seed into range', () => {
    expect(parsePairs(JSON.stringify([{ ...pair, mix: 7, seed: 3.9 }]))).toEqual([
      { ...pair, mix: MIX_MAX, seed: 3 },
    ])
  })

  it('puts a saved pair first and updates one saved before', () => {
    const other: SavedPair = { ...pair, front: REWOP, behind: CAULDRON }
    expect(withPair([other], pair)).toEqual([pair, other])
    const again = { ...pair, mix: 0.3 }
    expect(withPair([other, pair], again)).toEqual([again, other])
  })

  it('keeps no more than it can show', () => {
    const many = PRESET_NAMES.slice(0, PAIRS_MAX + 5).map((front): SavedPair => ({
      ...pair,
      front,
      behind: REWOP === front ? CAULDRON : REWOP,
    }))
    expect(many.reduce<SavedPair[]>(withPair, [])).toHaveLength(PAIRS_MAX)
  })

  it('removes one by its two presets', () => {
    const other: SavedPair = { ...pair, front: REWOP, behind: CAULDRON }
    expect(withoutPair([pair, other], { front: CAULDRON, behind: REWOP })).toEqual([other])
  })

  it('treats the two ways round as different pairs', () => {
    expect(samePair(pair, { front: REWOP, behind: CAULDRON })).toBe(false)
    const remixed: SavedPair = { ...pair, mix: 0.9 }
    expect(samePair(pair, remixed)).toBe(true)
  })

  it('names a pair by its two presets, front first', () => {
    expect(pairLabel(pair)).toBe('Cauldron + Rewop')
  })

  it('needs two different presets that the packs have', () => {
    expect(isPair(CAULDRON, REWOP)).toBe(true)
    expect(isPair(CAULDRON, CAULDRON)).toBe(false)
    expect(isPair(CAULDRON, 'plume')).toBe(false)
  })
})

import { describe, expect, it } from 'vitest'

import {
  blendShare,
  createBlendShape,
  fillBlendShape,
  isShapeId,
  newSeed,
  SHAPE_IDS,
  SHAPE_LABELS,
  shapeChoice,
  shapeFor,
  SOFT_SHAPE_IDS,
} from './blend-shapes'
import type { Grid, ShapeId } from './blend-shapes'

// butterchurn's own mesh, on a wide screen and on a tall one.
const WIDE: Grid = { width: 48, height: 36, aspectX: 1, aspectY: 9 / 16 }
const TALL: Grid = { width: 48, height: 36, aspectX: 9 / 19, aspectY: 1 }
const CORNERS = (WIDE.width + 1) * (WIDE.height + 1)

function filled(shape: ShapeId, seed: number, grid = WIDE) {
  const a = new Float32Array(CORNERS)
  const c = new Float32Array(CORNERS)
  fillBlendShape(shape, seed, grid, a, c)
  return { a, c }
}

const shares = ({ a, c }: { a: Float32Array; c: Float32Array }, progress: number) =>
  Array.from(a, (value, index) => blendShare(value, c[index] ?? 0, progress))

describe('blend shapes', () => {
  it('names every shape', () => {
    for (const id of SHAPE_IDS) expect(SHAPE_LABELS[id]).toMatch(/^[A-Z]/)
    expect(new Set(Object.values(SHAPE_LABELS)).size).toBe(SHAPE_IDS.length)
  })

  it.each(SHAPE_IDS)('%s starts all old and ends all new, on any screen', (shape) => {
    for (const grid of [WIDE, TALL]) {
      for (const seed of [0, 1, 7, 123_456]) {
        const arrays = filled(shape, seed, grid)
        expect([...arrays.a, ...arrays.c].every(Number.isFinite)).toBe(true)
        // The arrays hold 32-bit floats, so the ends are right to about one part in a million.
        expect(Math.max(...shares(arrays, 0))).toBeCloseTo(0, 5)
        expect(Math.min(...shares(arrays, 1))).toBeCloseTo(1, 5)
      }
    }
  })

  it.each(SHAPE_IDS)('%s shows both presets when held half way', (shape) => {
    const half = shares(filled(shape, 42), 0.5)
    const front = half.filter((share) => share > 0.5).length / half.length
    // Not an even split for every shape, but never one preset alone.
    expect(front).toBeGreaterThan(0.15)
    expect(front).toBeLessThan(0.85)
  })

  it('more of the picture goes to the new preset as the melt moves on', () => {
    for (const shape of SHAPE_IDS) {
      const arrays = filled(shape, 9)
      const total = (progress: number) =>
        shares(arrays, progress).reduce((sum, share) => sum + share, 0)
      expect(total(0.25)).toBeLessThan(total(0.5))
      expect(total(0.5)).toBeLessThan(total(0.75))
    }
  })

  it('draws the same picture for the same seed, and another for another', () => {
    expect(filled('clouds', 5).c).toEqual(filled('clouds', 5).c)
    expect(filled('clouds', 5).c).not.toEqual(filled('clouds', 6).c)
    expect(filled('wipe', 5).c).not.toEqual(filled('wipe', 6).c)
  })

  it('leaves arrays for another mesh alone', () => {
    const a = new Float32Array(10).fill(3)
    const c = new Float32Array(10).fill(4)
    fillBlendShape('wipe', 1, WIDE, a, c)
    expect([...a, ...c]).toEqual([...Array<number>(10).fill(3), ...Array<number>(10).fill(4)])
  })
})

describe('shapes that move', () => {
  const MOVING: ShapeId[] = ['wipe', 'blinds', 'columns', 'spiral', 'clock', 'rings', 'waves']

  function at(shape: ShapeId, phase: number, seed = 7) {
    const a = new Float32Array(CORNERS)
    const c = new Float32Array(CORNERS)
    createBlendShape(shape, seed, WIDE).fill(a, c, phase)
    return { a, c }
  }

  it('draws a shape at phase 0 as a melt draws it', () => {
    for (const shape of SHAPE_IDS) expect(at(shape, 0).c).toEqual(filled(shape, 7).c)
  })

  it('says which shapes move, and moves only those', () => {
    for (const shape of SHAPE_IDS) {
      const moves = createBlendShape(shape, 7, WIDE).moves
      expect(moves).toBe(MOVING.includes(shape))
      if (moves) expect(at(shape, 0.3).c).not.toEqual(at(shape, 0).c)
      else expect(at(shape, 0.3).c).toEqual(at(shape, 0).c)
    }
  })

  it('brings each shape back round to where it began', () => {
    // The clock and the rings repeat every bar, the slower ones every two, a wipe every eight.
    const near = (shape: ShapeId, phase: number) => {
      const moved = at(shape, phase).c
      at(shape, 0).c.forEach((value, i) => expect(moved[i]).toBeCloseTo(value, 3))
    }
    near('clock', 1)
    near('rings', 1)
    near('blinds', 2)
    near('columns', 2)
    near('spiral', 2)
    near('waves', 2)
    near('wipe', 8)
  })

  it('moves a little for a little phase, so the split glides', () => {
    // A sixtieth of a bar is about a frame. No corner of a wipe or of waves should jump.
    for (const shape of ['wipe', 'waves'] as const) {
      const before = shares(at(shape, 1), 0.5)
      const after = shares(at(shape, 1 + 1 / 60), 0.5)
      before.forEach((share, i) => expect(Math.abs(share - (after[i] ?? 0))).toBeLessThan(0.2))
    }
  })

  it('keeps every corner covered as it moves', () => {
    for (const shape of MOVING)
      for (const phase of [0.25, 1.5, 37.3]) {
        const arrays = at(shape, phase)
        expect(shares(arrays, 0).every((share) => share === 0)).toBe(true)
        expect(shares(arrays, 1).every((share) => share === 1)).toBe(true)
      }
  })

  it('draws the same picture again without working the shape out again', () => {
    const shape = createBlendShape('clouds', 3, WIDE)
    const first = { a: new Float32Array(CORNERS), c: new Float32Array(CORNERS) }
    const second = { a: new Float32Array(CORNERS), c: new Float32Array(CORNERS) }
    shape.fill(first.a, first.c)
    shape.fill(second.a, second.c)
    expect(second.c).toEqual(first.c)
    expect(second.c).toEqual(filled('clouds', 3).c)
  })
})

describe('choosing a shape', () => {
  it('keeps a chosen shape and lets the seed pick a soft one for random', () => {
    expect(shapeFor('spiral', 3)).toBe('spiral')
    expect(shapeFor('checkerboard', 3)).toBe('checkerboard')
    expect(shapeFor('random', 0)).toBe(SOFT_SHAPE_IDS[0])
    expect(shapeFor('random', SOFT_SHAPE_IDS.length + 2)).toBe(SOFT_SHAPE_IDS[2])
    const soft: readonly string[] = SOFT_SHAPE_IDS
    const drawn = new Set<string>()
    for (let seed = 0; seed < 40; seed++) drawn.add(shapeFor('random', seed))
    expect([...drawn].sort()).toEqual([...soft].sort())
  })

  it('leaves the shapes that cut the picture into blocks out of random', () => {
    const soft: readonly string[] = SOFT_SHAPE_IDS
    for (const id of soft) expect(isShapeId(id)).toBe(true)
    for (const id of ['blinds', 'columns', 'checkerboard']) expect(soft).not.toContain(id)
  })

  it('reads a stored choice, and falls back to random', () => {
    expect(shapeChoice('rings')).toBe('rings')
    expect(shapeChoice('')).toBe('random')
    expect(shapeChoice('plasma3')).toBe('random')
  })

  it('makes whole-number seeds', () => {
    expect(newSeed(0)).toBe(0)
    expect(newSeed(0.5)).toBe(500_000)
    expect(Number.isInteger(newSeed())).toBe(true)
  })
})

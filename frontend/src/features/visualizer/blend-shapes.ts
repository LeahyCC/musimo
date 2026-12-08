// The shape a melt follows. butterchurn melts from one preset to the next by giving every corner
// of its warp mesh a share of the new preset, from two numbers per corner:
//
//   share = clamp(a × progress + c, 0, 1)        progress runs 0 to 1 over the melt
//
// On its own it fills `a` and `c` with one of three patterns picked at random. The shapes here
// fill the same two arrays, so a melt can follow any of them, and a melt stopped part way (two
// presets held on screen) is split along the shape.
//
// Each shape is an order: the corners with the highest number take the new preset first. `band`
// is how wide the soft edge between old and new is, as a share of that order.

export const SHAPE_IDS = [
  'wipe',
  'circle',
  'diamond',
  'clouds',
  'curtain',
  'blinds',
  'columns',
  'checkerboard',
  'spiral',
  'clock',
  'rings',
  'corner',
  'cross',
  'star',
  'waves',
] as const

export type ShapeId = (typeof SHAPE_IDS)[number]
/** What a person picks: one shape every time, or a different one for each melt. */
export type ShapeChoice = ShapeId | 'random'

export const SHAPE_LABELS: Record<ShapeId, string> = {
  wipe: 'Wipe',
  circle: 'Circle',
  diamond: 'Diamond',
  clouds: 'Clouds',
  curtain: 'Curtain',
  blinds: 'Blinds',
  columns: 'Columns',
  checkerboard: 'Checkerboard',
  spiral: 'Spiral',
  clock: 'Clock',
  rings: 'Rings',
  corner: 'Corner',
  cross: 'Cross',
  star: 'Star',
  waves: 'Waves',
}

export const isShapeId = (value: string): value is ShapeId =>
  (SHAPE_IDS as readonly string[]).includes(value)

export const shapeChoice = (value: string): ShapeChoice => (isShapeId(value) ? value : 'random')

/**
 * The shapes "a new one each time" picks from. These look like one picture melting into the next.
 * The others cut the picture into blocks, slats or wedges, which reads as a slide transition, so
 * they come up only when picked by name.
 */
export const SOFT_SHAPE_IDS = [
  'wipe',
  'circle',
  'diamond',
  'clouds',
  'spiral',
  'rings',
  'waves',
] as const satisfies readonly ShapeId[]

/** The shape a melt with this seed follows: the one chosen, or a soft one picked by the seed. */
export function shapeFor(choice: ShapeChoice, seed: number): ShapeId {
  if (choice !== 'random') return choice
  return SOFT_SHAPE_IDS[Math.abs(Math.trunc(seed)) % SOFT_SHAPE_IDS.length] ?? 'wipe'
}

/** A seed for the next melt. Kept small so it stores and compares exactly. */
export const newSeed = (random = Math.random()) => Math.floor(random * 1_000_000)

/** The mesh a shape is drawn on, as butterchurn's renderer holds it. */
export type Grid = {
  /** Cells across and down. There is one more corner than cells each way. */
  width: number
  height: number
  /** 1 on the longer side, and the short side's share of it on the other. */
  aspectX: number
  aspectY: number
}

type Point = {
  /** 0 to 1 across and down the picture. */
  x: number
  y: number
  /** From the middle, in the same unit both ways, so a circle stays round. */
  dx: number
  dy: number
  /** 0 at the middle, 1 at the far corner. */
  radius: number
  /** Once round the middle, 0 to 1. */
  turn: number
}

type Shape = {
  order: (point: Point) => number
  band: number
  /** The order is already 0 to 1 and repeats, so it must not be stretched to fit. */
  repeats?: boolean
}

// mulberry32: small, quick, and the same numbers for the same seed in every browser.
function seeded(seed: number) {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let mixed = Math.imul(state ^ (state >>> 15), state | 1)
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61)
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296
  }
}

const frac = (value: number) => value - Math.floor(value)
const between = (random: () => number, low: number, high: number) =>
  low + Math.floor(random() * (high - low + 1))

// Smooth noise in three sizes, added up: big blobs with smaller ones on their edges.
function clouds(random: () => number): Shape['order'] {
  const layers = [3, 6, 12].map((cells, index) => ({
    cells,
    weight: 1 / 2 ** index,
    values: Array.from({ length: (cells + 1) * (cells + 1) }, () => random()),
  }))
  const ease = (value: number) => value * value * (3 - 2 * value)
  return ({ x, y }) => {
    let sum = 0
    for (const { cells, weight, values } of layers) {
      const column = Math.min(cells - 1, Math.floor(x * cells))
      const row = Math.min(cells - 1, Math.floor(y * cells))
      const across = ease(x * cells - column)
      const down = ease(y * cells - row)
      const at = (c: number, r: number) => values[r * (cells + 1) + c] ?? 0
      const top = at(column, row) * (1 - across) + at(column + 1, row) * across
      const bottom = at(column, row + 1) * (1 - across) + at(column + 1, row + 1) * across
      sum += weight * (top * (1 - down) + bottom * down)
    }
    return sum
  }
}

const SHAPES: Record<ShapeId, (random: () => number, grid: Grid) => Shape> = {
  wipe: (random) => {
    const angle = random() * Math.PI * 2
    const across = Math.cos(angle)
    const down = Math.sin(angle)
    return { order: ({ dx, dy }) => dx * across + dy * down, band: 0.1 + 0.2 * random() }
  },
  circle: (random) => ({ order: ({ radius }) => radius, band: 0.1 + 0.3 * random() }),
  diamond: (random) => ({
    order: ({ dx, dy }) => Math.abs(dx) + Math.abs(dy),
    band: 0.1 + 0.2 * random(),
  }),
  clouds: (random) => ({ order: clouds(random), band: 0.12 + 0.13 * random() }),
  curtain: (random) => ({ order: ({ dx }) => Math.abs(dx), band: 0.1 + 0.15 * random() }),
  blinds: (random) => {
    const slats = between(random, 5, 9)
    return { order: ({ y }) => frac(y * slats), band: 0.3, repeats: true }
  },
  columns: (random) => {
    const count = between(random, 6, 12)
    return { order: ({ x }) => frac(x * count), band: 0.3, repeats: true }
  },
  checkerboard: (random, grid) => {
    const columns = between(random, 4, 7)
    // Rows to match, so the cells come out close to square on any screen.
    const rows = Math.max(2, Math.round((columns * grid.aspectY) / grid.aspectX))
    return {
      // One colour of square first, each growing from its middle, then the other.
      order: ({ x, y }) => {
        const column = Math.min(columns - 1, Math.floor(x * columns))
        const row = Math.min(rows - 1, Math.floor(y * rows))
        const edge = Math.max(Math.abs(x * columns - column - 0.5), Math.abs(y * rows - row - 0.5))
        return ((column + row) % 2) * 0.5 + 0.5 * (1 - 2 * edge)
      },
      band: 0.2,
      repeats: true,
    }
  },
  spiral: (random) => {
    const turns = between(random, 2, 4)
    return { order: ({ radius, turn }) => frac(turn + radius * turns), band: 0.3, repeats: true }
  },
  clock: (random) => {
    const start = random()
    return { order: ({ turn }) => frac(turn + start), band: 0.15, repeats: true }
  },
  rings: (random) => {
    const count = between(random, 3, 5)
    return { order: ({ radius }) => frac(radius * count), band: 0.3, repeats: true }
  },
  corner: (random) => {
    const left = random() < 0.5 ? 0 : 1
    const top = random() < 0.5 ? 0 : 1
    return { order: ({ x, y }) => Math.hypot(x - left, y - top), band: 0.15 + 0.2 * random() }
  },
  cross: (random) => ({
    order: ({ dx, dy }) => Math.min(Math.abs(dx), Math.abs(dy)),
    band: 0.15 + 0.15 * random(),
  }),
  star: (random) => {
    const points = between(random, 5, 7)
    return {
      order: ({ radius, turn }) => radius * (1 + 0.3 * Math.cos(points * turn * Math.PI * 2)),
      band: 0.1 + 0.2 * random(),
    }
  },
  waves: (random) => {
    const crests = between(random, 2, 5)
    const start = random() * Math.PI * 2
    return {
      order: ({ x, y }) => y + 0.08 * Math.sin(x * crests * Math.PI * 2 + start),
      band: 0.1 + 0.15 * random(),
    }
  },
}

/**
 * Fills butterchurn's two blend arrays with `shape`. The same seed always gives the same picture,
 * so a saved pair comes back split the way it was. Arrays of the wrong length are left alone: they
 * belong to a mesh of another size, and writing past it would draw nothing useful.
 */
export function fillBlendShape(
  shape: ShapeId,
  seed: number,
  grid: Grid,
  a: Float32Array,
  c: Float32Array,
): void {
  const corners = (grid.width + 1) * (grid.height + 1)
  if (a.length !== corners || c.length !== corners) return
  const random = seeded(seed)
  const { order, band, repeats } = SHAPES[shape](random, grid)
  // Half of the time the shape runs the other way: a circle closes in instead of opening out.
  const reversed = random() < 0.5
  const reach = 0.5 * Math.hypot(grid.aspectX, grid.aspectY)

  const orders = new Float32Array(corners)
  let low = Infinity
  let high = -Infinity
  let corner = 0
  for (let row = 0; row <= grid.height; row++) {
    const y = row / grid.height
    const dy = (y - 0.5) * grid.aspectY
    for (let column = 0; column <= grid.width; column++) {
      const x = column / grid.width
      const dx = (x - 0.5) * grid.aspectX
      const value = order({
        x,
        y,
        dx,
        dy,
        radius: Math.min(1, Math.hypot(dx, dy) / reach),
        turn: Math.atan2(dy, dx) / (Math.PI * 2) + 0.5,
      })
      orders[corner] = value
      if (value < low) low = value
      if (value > high) high = value
      corner += 1
    }
  }

  const span = high - low
  const inverseBand = 1 / band
  for (let index = 0; index < corners; index++) {
    const raw = orders[index] ?? 0
    // A shape that does not repeat is stretched to fill 0 to 1, whatever the screen's shape.
    let fitted = raw
    if (!repeats) fitted = span > 0 ? (raw - low) / span : 0
    const value = reversed ? 1 - fitted : fitted
    a[index] = inverseBand * (1 + band)
    c[index] = inverseBand * (value - 1)
  }
}

/** The new preset's share at one corner, as butterchurn works it out. */
export const blendShare = (a: number, c: number, progress: number) =>
  Math.min(1, Math.max(0, a * progress + c))

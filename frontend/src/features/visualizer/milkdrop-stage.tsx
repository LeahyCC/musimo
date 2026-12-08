// The MilkDrop stage. Loaded on demand: butterchurn and its presets are close to a megabyte, and
// nothing outside Now Playing needs them.
import { useEffect, useRef, useState } from 'react'

import butterchurn from 'butterchurn'
import type { MeltRenderer, MilkdropPreset, PresetImages, Visualizer } from 'butterchurn'
import basePack from 'butterchurn-presets'
import isSupported from 'butterchurn/dist/isSupported.min.js'

import { cx } from '../../lib/cx'
import { SECOND_MS } from '../../lib/time'
import { audioGraph, bassReading } from '../player/audio-graph'
import { fillBlendShape } from './blend-shapes'
import type { ShapeId } from './blend-shapes'
import { createLatestQueue } from './latest-queue'
import {
  CALM_MOMENTS,
  createMomentDetector,
  MOMENT_DEFAULTS,
  prefersReducedMotion,
} from './music-moments'
import type { Scene } from './music-moments'
import { MIX_DEFAULT } from './visualizer-pairs'
import { presetPack } from './visualizer-presets'
import type { PresetPack } from './visualizer-presets'

// How long one preset melts into the next when the choice was made by hand.
const BLEND_SECONDS = 2.7
// Frames averaged into each `data-frame-ms` reading.
const FRAME_SAMPLE = 30
// A melt that is being held is given this long to run, so it stays where it is put.
const HELD_SECONDS = 1_000_000
// How long two held presets take to settle on the front one before the picture moves on.
const RELEASE_SECONDS = 0.35
// The most a preset takes to arrive when it is only a step on the way to a pair.
const STEP_SECONDS = 0.9
// A melt of no length ends on its first frame, so there would be nothing to hold.
const SHORTEST_HELD_BLEND = 0.3
// The other packs are fetched once the stage has been drawing this long, so the first picture is
// not kept waiting on them and a later change does not have to.
const WARM_PACKS_MS = 3 * SECOND_MS

type Presets = Record<string, MilkdropPreset>

// A pack is a webpack UMD bundle, and Vite hands it over wrapped once more than its own default
// export says, so the presets can sit one or two levels down. Unwrapped wrongly, no name is ever
// found and butterchurn draws its blank default whatever is chosen.
function unwrap(value: unknown): unknown {
  let inner = value
  for (let level = 0; level < 2; level++) {
    if (typeof inner !== 'object' || inner === null || !('default' in inner)) break
    if (typeof inner.default !== 'object' || inner.default === null) break
    inner = inner.default
  }
  return inner
}

const packs = new Map<PresetPack, Promise<Presets>>([
  ['base', Promise.resolve(unwrap(basePack) as Presets)],
])

async function fetchPack(pack: PresetPack): Promise<Presets> {
  switch (pack) {
    case 'extra':
      return unwrap(await import('butterchurn-presets/dist/extra.js')) as Presets
    case 'md1':
      return unwrap(await import('butterchurn-presets/dist/md1.js')) as Presets
    case 'image': {
      // These presets draw with pictures, which come in a file of their own.
      const [presets, images] = await Promise.all([
        import('butterchurn-presets/dist/image.js'),
        import('butterchurn-presets/dist/imageData.js'),
      ])
      shared?.loadExtraImages(unwrap(images) as PresetImages)
      return unwrap(presets) as Presets
    }
    default:
      return unwrap(basePack) as Presets
  }
}

// A pack that failed to arrive is forgotten, so the next preset that needs it asks again.
function loadPack(pack: PresetPack): Promise<Presets> {
  const known = packs.get(pack)
  if (known) return known
  const loading = fetchPack(pack).catch((error: unknown) => {
    packs.delete(pack)
    throw error
  })
  packs.set(pack, loading)
  return loading
}

async function presetNamed(name: string): Promise<MilkdropPreset> {
  const pack = presetPack(name)
  const preset = pack ? (await loadPack(pack))[name] : undefined
  if (!preset) throw new Error('no pack has this preset')
  return preset
}

// One visualizer for the life of the tab. The stage unmounts whenever nobody can see it, and a new
// visualizer each time would mean a new WebGL context and a cold start; this one only moves to the
// new canvas. Null once it is known it cannot be made here.
let shared: Visualizer | null | undefined
// The picture the shared visualizer was last asked for, so a remount does not blend into what is
// already there; the one it has actually loaded; and the load in flight. A stage can unmount and
// mount again while a preset is still loading, and the new one waits on the same load.
let loaded = ''
let loadedBehind = ''
let showing = ''
let showingBehind = ''
let pending: Promise<void> = Promise.resolve()
const loadInTurn = createLatestQueue()
// Set when the music asked for the next change, so that load uses the moment's blend.
let nextBlend: number | undefined
let frameWarned = false
// The size the shared visualizer draws at, so a remount at the same size leaves it alone.
let drawnSize = ''
// The front preset's share while two are held, or null while a melt is free to finish.
let hold: number | null = null
// What the next held melt stops at, and the shape every melt follows. They change without a new
// picture (the mix slider, a new split), so a load that is still waiting reads them when it runs.
let mixWanted = MIX_DEFAULT
let split: { shape: ShapeId; seed: number } = { shape: 'wipe', seed: 0 }
// The song title last flown across the picture, so a remount does not announce it again.
let announced: string | undefined

/**
 * butterchurn's melt between two presets, when this build keeps it where Musimo expects. Holding
 * two presets and shaping a melt both reach into the renderer, which is not a public interface, so
 * without every field there the stage draws one preset at a time, as butterchurn does on its own.
 */
function meltOf(visualizer: Visualizer): MeltRenderer | undefined {
  const renderer = visualizer.renderer
  if (!renderer) return undefined
  const numbers = [
    renderer.time,
    renderer.blendStartTime,
    renderer.blendDuration,
    renderer.blendProgress,
    renderer.mesh_width,
    renderer.mesh_height,
    renderer.aspectx,
    renderer.aspecty,
  ]
  const usable =
    numbers.every((value) => typeof value === 'number') &&
    typeof renderer.blending === 'boolean' &&
    renderer.blendPattern?.vertInfoA instanceof Float32Array &&
    renderer.blendPattern.vertInfoC instanceof Float32Array
  return usable ? (renderer as MeltRenderer) : undefined
}

// butterchurn picks one of its own three patterns for every melt. This draws the chosen shape
// over it, on the mesh as it is now.
function shapeMelt(melt: MeltRenderer) {
  fillBlendShape(
    split.shape,
    split.seed,
    {
      width: melt.mesh_width,
      height: melt.mesh_height,
      aspectX: melt.aspectx,
      aspectY: melt.aspecty,
    },
    melt.blendPattern.vertInfoA,
    melt.blendPattern.vertInfoC,
  )
}

// Called before every frame. A melt works out how far it has got from butterchurn's clock, so
// holding it means moving its start along with the clock. Until it has reached the hold it runs
// as any melt does, which is how the front preset arrives.
function keepHeld(melt: MeltRenderer) {
  if (hold === null || !melt.blending) return
  if (melt.blendDuration < HELD_SECONDS && melt.blendProgress < hold) return
  melt.blendDuration = HELD_SECONDS
  melt.blendStartTime = melt.time - hold * HELD_SECONDS
}

// Lets a held melt run out over `seconds`, leaving the front preset alone on screen.
function letGo(melt: MeltRenderer | undefined, seconds: number) {
  if (hold === null) return
  hold = null
  if (!melt?.blending) return
  const progress = Math.min(0.999, Math.max(0, melt.blendProgress))
  melt.blendDuration = seconds / (1 - progress)
  melt.blendStartTime = melt.time - progress * melt.blendDuration
}

const wait = (seconds: number) =>
  new Promise<void>((done) => window.setTimeout(done, seconds * SECOND_MS))

type Picture = { front: string; behind: string }

/**
 * Moves the visualizer to `want`. butterchurn holds two presets at most, the one it is melting
 * from and the one it is melting to, and a new preset always melts in over whatever is in front:
 *
 *   one preset     load it
 *   two            load the one behind (unless it is already in front), then the front, and stop
 *                  that melt at the mix
 *
 * Loading a third while two are held drops the older one in a single frame. A change made by hand
 * lets the held pair settle first, so nothing jumps; a change the music asked for skips that, so
 * the cut still lands on the beat.
 */
async function show(visualizer: Visualizer, want: Picture, blend: number, byMusic: boolean) {
  const melt = meltOf(visualizer)
  const behind = melt ? want.behind : ''
  const load = async (name: string, seconds: number, held: boolean) => {
    const preset = await presetNamed(name)
    const under = showing
    await visualizer.loadPreset(preset, seconds)
    if (melt) shapeMelt(melt)
    hold = held ? mixWanted : null
    showing = name
    showingBehind = held ? under : ''
  }

  if (showing === want.front && showingBehind === behind && (hold !== null || !behind)) return
  if (showing === want.front && !behind) {
    // The same preset, without the one behind it.
    letGo(melt, RELEASE_SECONDS)
    showingBehind = ''
    return
  }

  if (hold !== null) {
    if (byMusic) hold = null
    else {
      letGo(melt, RELEASE_SECONDS)
      await wait(RELEASE_SECONDS)
    }
    showingBehind = ''
  }

  if (!behind) {
    await load(want.front, blend, false)
    return
  }

  if (showing !== behind) {
    const step = showing ? Math.min(Math.max(blend, RELEASE_SECONDS), STEP_SECONDS) : 0
    await load(behind, step, false)
    if (step > 0) await wait(step)
  }
  // The melt stops at the mix, so it is given the time it would need to go all the way at the
  // speed that gets it to the mix in `blend` seconds.
  await load(want.front, Math.max(blend, SHORTEST_HELD_BLEND) / mixWanted, true)
}

// butterchurn redraws its last frame straight away when it is resized. Where there is no finished
// frame yet (seen in WebKit when the stage remounts), that redraw throws, and inside a React effect
// it would take the whole page down. The next frame draws at the new size either way.
function resize(drawing: Visualizer, width: number, height: number) {
  const next = `${width}x${height}`
  if (next === drawnSize) return
  drawnSize = next
  try {
    drawing.setRendererSize(width, height)
  } catch (error: unknown) {
    console.warn('MilkDrop could not redraw at the new size', error)
  }
  // The shape was drawn for the old proportions, and a held split would stay stretched.
  const melt = meltOf(drawing)
  if (melt && hold !== null) shapeMelt(melt)
}

function takeVisualizer(canvas: HTMLCanvasElement) {
  if (shared === undefined) {
    try {
      if (!isSupported()) shared = null
      else {
        const { context, bus } = audioGraph()
        shared = butterchurn.createVisualizer(context, canvas, {
          width: canvas.width,
          height: canvas.height,
        })
        shared.connectAudio(bus)
      }
    } catch {
      // WebGL 2 is there but a context could not be had, or butterchurn failed to build on it.
      shared = null
    }
  } else shared?.setCanvas(canvas)
  return shared
}

type Props = {
  preset: string
  /** The preset drawn behind `preset` while two share the picture. Leave it out for one. */
  behind?: string
  /** The front preset's share of the picture while two are held, 0 to 1. */
  mix?: number
  /** The shape a melt follows, and where two held presets meet. `seed` picks its details. */
  shape: ShapeId
  seed: number
  /** Flown across the picture once when it changes: the song that just started. */
  title?: string
  onUnsupported: () => void
  /** Asked for a new preset when the music has a moment. Leave it out to keep the preset still. */
  onMoment?: (scene: Scene) => void
  /** Where the song is, 0 at the start and 1 at the end. 0 when the length is not known yet. */
  progress: number
  className?: string
}

export function MilkdropStage({
  preset,
  behind,
  mix = MIX_DEFAULT,
  shape,
  seed,
  title,
  onUnsupported,
  onMoment,
  progress,
  className,
}: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [visualizer, setVisualizer] = useState<Visualizer | null>(null)
  const [shown, setShown] = useState<Picture>({ front: showing, behind: showingBehind })
  // Read from the frame loop, which is set up once per mount and must not restart on a new prop.
  const momentRef = useRef(onMoment)
  momentRef.current = onMoment
  const progressRef = useRef(progress)
  progressRef.current = progress
  // Read when the stage mounts, so a change to the system setting applies from the next one.
  const moments = useRef(
    createMomentDetector(prefersReducedMotion() ? CALM_MOMENTS : MOMENT_DEFAULTS),
  )

  // Keeps the drawing buffer the canvas's size in device pixels, and draws every frame. The popout
  // is a window of its own, so its frames and resizes come from that window: the tab's would be
  // throttled while the tab is behind it.
  useEffect(() => {
    const canvas = canvasRef.current
    const view = canvas?.ownerDocument.defaultView
    if (!canvas || !view) return
    const size = () => {
      const ratio = view.devicePixelRatio || 1
      return [
        Math.max(1, Math.round(canvas.clientWidth * ratio)),
        Math.max(1, Math.round(canvas.clientHeight * ratio)),
      ] as const
    }
    ;[canvas.width, canvas.height] = size()
    const drawing = takeVisualizer(canvas)
    if (!drawing) {
      onUnsupported()
      return
    }
    resize(drawing, canvas.width, canvas.height)
    setVisualizer(drawing)
    const melt = meltOf(drawing)

    const observer = new view.ResizeObserver(() => {
      const [width, height] = size()
      if (width === canvas.width && height === canvas.height) return
      canvas.width = width
      canvas.height = height
      resize(drawing, width, height)
    })
    observer.observe(canvas)

    // A pack that does not arrive is asked for again by the first preset that needs it.
    const warm = window.setTimeout(() => {
      for (const pack of ['extra', 'image', 'md1'] as const) loadPack(pack).catch(() => undefined)
    }, WARM_PACKS_MS)

    const { analyser } = audioGraph()
    const scratch = new Uint8Array(analyser.frequencyBinCount)
    const previous = new Float64Array(analyser.frequencyBinCount)
    let frame = 0
    let frames = 0
    let spent = 0
    const draw = () => {
      const start = performance.now()
      try {
        if (melt) keepHeld(melt)
        drawing.render()
      } catch (error: unknown) {
        // One bad frame (a preset part way through loading) skips that frame, not the picture. Said
        // once, since a preset that keeps failing would say it every frame.
        if (!frameWarned) console.warn('MilkDrop could not draw a frame', error)
        frameWarned = true
      }
      spent += performance.now() - start
      // Sample even when nothing is listening, so the averages stay warm and switching the
      // feature on mid-song does not look like a drop.
      const { level, flux } = bassReading(analyser, scratch, previous)
      const moment = moments.current.sample(level, start, progressRef.current, flux)
      if (moment && momentRef.current) {
        nextBlend = moment.blend
        momentRef.current(moment.scene)
      }

      if (++frames === FRAME_SAMPLE) {
        // Written straight onto the canvas: nothing on screen shows it, so nothing re-renders.
        canvas.dataset.frameMs = (spent / frames).toFixed(1)
        // How far the melt on screen has got, while there is one: a held pair stays put.
        if (melt?.blending) canvas.dataset.melt = melt.blendProgress.toFixed(2)
        else delete canvas.dataset.melt
        frames = 0
        spent = 0
      }
      frame = view.requestAnimationFrame(draw)
    }
    frame = view.requestAnimationFrame(draw)
    return () => {
      view.cancelAnimationFrame(frame)
      window.clearTimeout(warm)
      observer.disconnect()
    }
  }, [onUnsupported])

  // The mix can move without the picture changing. A pair that is held follows it at once.
  useEffect(() => {
    mixWanted = mix
    if (hold !== null) hold = mix
  }, [mix])

  useEffect(() => {
    if (!visualizer || !presetPack(preset)) return
    const wanted = behind && behind !== preset && presetPack(behind) ? behind : ''
    const reshaped = split.shape !== shape || split.seed !== seed
    split = { shape, seed }
    if (loaded !== preset || loadedBehind !== wanted) {
      // The first picture appears at once. A later one melts for as long as the music asked, or for
      // the ordinary MilkDrop blend when the choice was made by hand.
      const byMusic = nextBlend !== undefined
      const blend = loaded ? (nextBlend ?? BLEND_SECONDS) : 0
      nextBlend = undefined
      loaded = preset
      loadedBehind = wanted
      // Any change, by hand or by the music, starts the phrase again and waits out this melt, and
      // the steps a pair takes to arrive.
      const steps = wanted && !byMusic ? RELEASE_SECONDS + STEP_SECONDS : 0
      moments.current.restart(performance.now(), blend + steps)
      // A preset whose shaders will not compile here leaves the last one drawing.
      // butterchurn's load waits on itself part way through, so two quick changes run side by
      // side could finish in the wrong order. They go one after another, and a change that a newer
      // one replaced while it waited is dropped.
      pending = loadInTurn(async () => {
        try {
          await show(visualizer, { front: preset, behind: wanted }, blend, byMusic)
        } catch (error: unknown) {
          console.warn(`MilkDrop preset "${preset}" did not load`, error)
        }
      }).then(() => {})
    } else if (reshaped && hold !== null) {
      // The same two presets, split another way.
      const melt = meltOf(visualizer)
      if (melt) shapeMelt(melt)
    }
    let live = true
    void pending.then(() => {
      if (live && showing === preset) setShown({ front: showing, behind: showingBehind })
    })

    return () => {
      live = false
    }
  }, [visualizer, preset, behind, shape, seed])

  useEffect(() => {
    if (!visualizer || !title || title === announced) return
    announced = title
    visualizer.launchSongTitleAnim(title)
  }, [visualizer, title])

  return (
    <canvas
      ref={canvasRef}
      className={cx('absolute inset-0 block size-full', className)}
      data-preset={shown.front || undefined}
      data-behind={shown.behind || undefined}
    />
  )
}

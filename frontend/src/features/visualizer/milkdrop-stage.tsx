// The MilkDrop stage. Loaded on demand: butterchurn and its presets are close to a megabyte, and
// nothing outside Now Playing needs them.
import { useEffect, useMemo, useRef, useState } from 'react'

import butterchurn from 'butterchurn'
import type { MeltRenderer, MilkdropPreset, PresetImages, Visualizer } from 'butterchurn'
import basePack from 'butterchurn-presets'
import isSupported from 'butterchurn/dist/isSupported.min.js'

import { cx } from '../../lib/cx'
import { SECOND_MS } from '../../lib/time'
import { audioGraph, bassReading } from '../player/audio-graph'
import { createBlendShape } from './blend-shapes'
import type { BlendShape, ShapeId } from './blend-shapes'
import { createLatestQueue } from './latest-queue'
import {
  CALM_MOMENTS,
  createMomentDetector,
  MOMENT_DEFAULTS,
  prefersReducedMotion,
} from './music-moments'
import type { Scene, Timing } from './music-moments'
import { createPictureMotion } from './picture-motion'
import type { MixMotion } from './picture-motion'
import { mapSong } from './song-map'
import { createListener, createSongDetector } from './song-moments'
import type { SongMoment, Sound } from './song-moments'
import { MIX_DEFAULT } from './visualizer-pairs'
import { presetPack } from './visualizer-presets'
import type { PresetPack } from './visualizer-presets'
import { traceRecorder } from './visualizer-trace'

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
// How many of the latest preset loads the usual delay is taken from, and the most it is trusted
// for. "Follow the song" asks that much before the beat, so the picture lands on it.
const CUT_DELAYS_KEPT = 9
const LONGEST_LEAD_SECONDS = 0.3
/** About a frame: the time from asking for a picture to the screen showing it. */
const DISPLAY_SECONDS = 0.02
// butterchurn's own rule for a frame time it cannot believe (the first frames, a stalled tab).
const USUAL_FRAME_SECONDS = 1 / 30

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
// The split as it is drawn now, kept so a shape that moves is not worked out afresh every frame.
let drawn: { key: string; shape: BlendShape } | undefined
// How fast butterchurn's clock is running against the real one. Melts run on that clock too, so
// their lengths are given in its seconds.
let clockSpeed = 1
// When the music last asked for a preset, until that preset is on screen, and how long the
// latest ones took.
let askedAt: number | undefined
const cutDelays: number[] = []

function noteCutDelay(canvas: HTMLCanvasElement | null) {
  if (askedAt === undefined) return
  const delay = performance.now() - askedAt
  askedAt = undefined
  cutDelays.push(delay)
  if (cutDelays.length > CUT_DELAYS_KEPT) cutDelays.shift()
  if (canvas) canvas.dataset.cutMs = delay.toFixed(0)
  traceRecorder.shown(delay)
}

/** The usual time a preset takes to appear, in seconds: the middle one of the latest few. */
function usualCutDelay() {
  const sorted = [...cutDelays].sort((a, b) => a - b)
  return (sorted[Math.floor(sorted.length / 2)] ?? 0) / SECOND_MS
}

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
// over it, on the mesh as it is now, `phase` bars on from how it was first drawn.
function shapeMelt(melt: MeltRenderer, phase = 0) {
  const key = [
    split.shape,
    split.seed,
    melt.mesh_width,
    melt.mesh_height,
    melt.aspectx,
    melt.aspecty,
  ].join()
  if (drawn?.key !== key) {
    const grid = {
      width: melt.mesh_width,
      height: melt.mesh_height,
      aspectX: melt.aspectx,
      aspectY: melt.aspecty,
    }
    drawn = { key, shape: createBlendShape(split.shape, split.seed, grid) }
  }
  drawn.shape.fill(melt.blendPattern.vertInfoA, melt.blendPattern.vertInfoC, phase)
}

// Called before every frame. A melt works out how far it has got from butterchurn's clock, so
// holding it means moving its start along with the clock. Until it has reached the hold it runs
// as any melt does, which is how the front preset arrives. `share` is where it is held this
// frame: the mix that was chosen, or that mix moved by the music.
function keepHeld(melt: MeltRenderer, share: number | null = hold) {
  if (hold === null || share === null || !melt.blending) return
  if (melt.blendDuration < HELD_SECONDS && melt.blendProgress < hold) return
  melt.blendDuration = HELD_SECONDS
  melt.blendStartTime = melt.time - share * HELD_SECONDS
}

// Lets a held melt run out over `seconds`, leaving the front preset alone on screen.
function letGo(melt: MeltRenderer | undefined, seconds: number) {
  if (hold === null) return
  hold = null
  if (!melt?.blending) return
  const progress = Math.min(0.999, Math.max(0, melt.blendProgress))
  melt.blendDuration = (seconds * clockSpeed) / (1 - progress)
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
    await visualizer.loadPreset(preset, seconds * clockSpeed)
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

/** The song that is playing, for "Follow the song" and for a trace. */
export type StageSong = {
  id: string
  title: string
  artist: string
  /** Seconds, or 0 while it is not known. */
  length: number
  /** The seek bar's waveform, once it has arrived: the song's shape is read from it. */
  waveform?: {
    peaks: readonly number[]
    bands?: readonly (readonly [number, number, number])[]
  }
  /** Seconds into the song, read every frame. */
  position: () => number
}

/** How the picture moves between changes. All of it is off for reduced motion. */
export type StageMotion = { mix: MixMotion; split: boolean; speed: boolean }

const STILL: StageMotion = { mix: 'off', split: false, speed: false }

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
  /** Asked for a new split of the two held presets, by "Follow the song". */
  onSplit?: () => void
  /** Which detector asks: the older one, or "Follow the song". */
  timing?: Timing
  motion?: StageMotion
  song?: StageSong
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
  onSplit,
  timing = 'classic',
  motion = STILL,
  song,
  progress,
  className,
}: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [visualizer, setVisualizer] = useState<Visualizer | null>(null)
  const [shown, setShown] = useState<Picture>({ front: showing, behind: showingBehind })
  // Read from the frame loop, which is set up once per mount and must not restart on a new prop.
  const momentRef = useRef(onMoment)
  momentRef.current = onMoment
  const splitRef = useRef(onSplit)
  splitRef.current = onSplit
  const progressRef = useRef(progress)
  progressRef.current = progress
  const songRef = useRef(song)
  songRef.current = song
  // Read when the stage mounts, so a change to the system setting applies from the next one.
  // Someone who asked for less motion keeps the older detector at its calm pace, whatever is
  // chosen, and nothing moves between changes.
  const calm = useRef(prefersReducedMotion()).current
  const moments = useRef(createMomentDetector(calm ? CALM_MOMENTS : MOMENT_DEFAULTS))
  const songMoments = useRef(createSongDetector())
  const followSong = timing === 'song' && !calm
  const followRef = useRef(followSong)
  followRef.current = followSong
  const motionRef = useRef(motion)
  motionRef.current = calm ? STILL : motion

  // The song's shape, read from its waveform. It arrives a moment after the song starts.
  const songId = song?.id
  const waveform = song?.waveform
  const length = song?.length ?? 0
  const songMap = useMemo(
    () => (waveform ? mapSong(waveform.peaks, waveform.bands, length) : undefined),
    [waveform, length],
  )
  useEffect(() => songMoments.current.newSong(), [songId])
  useEffect(() => songMoments.current.setMap(songMap), [songMap])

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

    const { analyser, ear, context } = audioGraph()
    const scratch = new Uint8Array(analyser.frequencyBinCount)
    const previous = new Float64Array(analyser.frequencyBinCount)
    const samples = new Float32Array(ear.fftSize)
    const listener = createListener(context.sampleRate)
    const moving = createPictureMotion()
    let frame = 0
    let frames = 0
    let spent = 0
    let listened = 0
    let lastFrame: number | undefined
    // Whether the split on screen has been moved on from how it was first drawn.
    let turned = false
    const draw = () => {
      const start = performance.now()
      const follow = followRef.current
      const now = context.currentTime
      const playing = songRef.current
      const position = playing?.position() ?? 0
      const recording = traceRecorder.on && playing !== undefined
      if (recording) {
        traceRecorder.song({
          id: playing.id,
          title: playing.title,
          artist: playing.artist,
          length: playing.length,
          rate: context.sampleRate,
          outputLatency: context.outputLatency || 0,
          timing: follow ? 'song' : 'classic',
          waveform: playing.waveform,
        })
      }

      // The older detector hears every frame, even when nothing is listening, so its averages
      // stay warm and switching it on mid-song does not look like a drop.
      const { level, flux } = bassReading(analyser, scratch, previous)
      const moment = moments.current.sample(level, start, progressRef.current, flux)
      // The newer one hears only while something uses it: "Follow the song", a picture that moves
      // with the beat, or a trace. With all of those off a frame costs what it always did. Switched
      // on mid-song, it takes a few seconds to find the beat.
      const { mix: mixMotion, split: splitMotion, speed: speedMotion } = motionRef.current
      const moves = mixMotion !== 'off' || splitMotion || speedMotion
      let sound: Sound | undefined
      let songMoment: SongMoment | undefined
      if (follow || moves || recording) {
        ear.getFloatTimeDomainData(samples)
        listener.listen(
          samples,
          Math.round(now * context.sampleRate),
          recording ? traceRecorder.hop : undefined,
        )
        sound = listener.take()
        // The sound reaches the ear a little after it is analysed, and a preset takes a moment to
        // load, so a change is asked for that much before or after its beat.
        const late = context.outputLatency || 0
        const lead = (seconds: number) =>
          Math.max(-LONGEST_LEAD_SECONDS, Math.min(LONGEST_LEAD_SECONDS, seconds))
        songMoments.current.setLead(
          lead(usualCutDelay() + DISPLAY_SECONDS - late),
          lead(DISPLAY_SECONDS - late),
        )
        songMoment = songMoments.current.sample(sound, position)
      }
      if (recording) traceRecorder.frame(now, position, level, flux)

      const ask = (by: 'classic' | 'song', scene: Scene, blend: number) => {
        if (!momentRef.current) return
        nextBlend = blend
        askedAt = start
        momentRef.current(scene)
        if (recording) traceRecorder.change({ by, kind: 'preset', scene })
      }
      if (!follow) {
        if (moment) ask('classic', moment.scene, moment.blend)
      } else if (songMoment?.kind === 'split') {
        splitRef.current?.()
        if (recording) traceRecorder.change({ by: 'song', kind: 'split' })
      } else if (songMoment) ask('song', songMoment.scene, songMoment.blend)

      // How the picture moves between changes. It follows the beat only while "Follow the song"
      // trusts one, and carries on slowly without.
      const where = sound && songMoments.current.where(sound)
      const counted = sound?.steady && where?.bars !== undefined ? sound : undefined
      const feel = {
        time: now,
        beat: counted?.beat?.time,
        period: counted?.period ?? 0,
        build: follow ? where?.build : undefined,
        busy: sound?.busy ?? 0,
      }
      const bars = moves ? moving.step(feel) : 0
      clockSpeed = moving.speed(speedMotion)
      const drawStart = performance.now()
      listened += drawStart - start

      try {
        if (melt) {
          keepHeld(melt, hold === null ? null : moving.mix(hold, mixMotion, feel))
          if (splitMotion && hold !== null && drawn?.shape.moves) {
            shapeMelt(melt, bars)
            turned = true
          } else if (turned && hold !== null) {
            // Switched off: the split goes back to how it was first drawn.
            shapeMelt(melt)
            turned = false
          }
        }
        if (speedMotion) {
          // butterchurn takes the frame time it is given in place of its own, so a shorter one
          // runs every preset's clock slower.
          const real = lastFrame === undefined ? -1 : (start - lastFrame) / SECOND_MS
          const believed = real > 0 && real <= 1 ? real : USUAL_FRAME_SECONDS
          drawing.render({ elapsedTime: believed * clockSpeed })
        } else drawing.render()
      } catch (error: unknown) {
        // One bad frame (a preset part way through loading) skips that frame, not the picture. Said
        // once, since a preset that keeps failing would say it every frame.
        if (!frameWarned) console.warn('MilkDrop could not draw a frame', error)
        frameWarned = true
      }
      lastFrame = start
      spent += performance.now() - drawStart

      if (++frames === FRAME_SAMPLE) {
        // Written straight onto the canvas: nothing on screen shows it, so nothing re-renders.
        // Drawing and listening are timed apart, so the cost of each can be read on its own.
        canvas.dataset.frameMs = (spent / frames).toFixed(1)
        canvas.dataset.listenMs = (listened / frames).toFixed(2)
        canvas.dataset.timing = follow ? 'song' : 'classic'
        if (where) canvas.dataset.part = where.kind
        else delete canvas.dataset.part
        if (sound?.steady && sound.period > 0) canvas.dataset.tempo = (60 / sound.period).toFixed(0)
        else delete canvas.dataset.tempo
        // How far the melt on screen has got, while there is one: a held pair stays put.
        if (melt?.blending) canvas.dataset.melt = melt.blendProgress.toFixed(2)
        else delete canvas.dataset.melt
        frames = 0
        spent = 0
        listened = 0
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
      // "Follow the song" keeps its own count of what it asked for. It is only told of a change
      // made by hand, which it then waits out.
      if (!byMusic && blend > 0) {
        songMoments.current.restart(audioGraph().context.currentTime, blend + steps)
        if (traceRecorder.on) traceRecorder.change({ by: 'hand', kind: 'preset' })
      }
      if (!byMusic) askedAt = undefined
      const canvas = canvasRef.current
      // A preset whose shaders will not compile here leaves the last one drawing.
      // butterchurn's load waits on itself part way through, so two quick changes run side by
      // side could finish in the wrong order. They go one after another, and a change that a newer
      // one replaced while it waited is dropped.
      pending = loadInTurn(async () => {
        try {
          await show(visualizer, { front: preset, behind: wanted }, blend, byMusic)
          if (byMusic) noteCutDelay(canvas)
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

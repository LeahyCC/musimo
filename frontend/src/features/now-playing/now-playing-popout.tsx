import {
  createContext,
  lazy,
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import type { ReactNode, RefObject } from 'react'

import { createPortal } from 'react-dom'

import { useNavigate } from '@tanstack/react-router'
import { Disc3 } from 'lucide-react'

import { cx } from '../../lib/cx'
import { downloadJson } from '../../lib/download'
import { useLayout } from '../../lib/layout'
import { leavingStyle, useLeaving } from '../../lib/use-leaving'
import { usePhone } from '../../lib/use-phone'
import { activeTheme, applyTheme, subscribeTheme } from '../../theme/store'
import { Button } from '../../ui'
import { artUrl, remember, stored, usePlayer } from '../player/player'
import { isShapeId, newSeed, shapeChoice, shapeFor } from '../visualizer/blend-shapes'
import type { ShapeChoice, ShapeId } from '../visualizer/blend-shapes'
import type { StageMotion, StageSong } from '../visualizer/milkdrop-stage'
import { autoPresetsOn, prefersReducedMotion, timingFrom } from '../visualizer/music-moments'
import type { Scene, Timing } from '../visualizer/music-moments'
import { mixMotion as mixMotionFrom } from '../visualizer/picture-motion'
import type { MixMotion } from '../visualizer/picture-motion'
import {
  clampMix,
  isPair,
  mixFrom,
  parsePairs,
  samePair,
  withoutPair,
  withPair,
} from '../visualizer/visualizer-pairs'
import type { SavedPair } from '../visualizer/visualizer-pairs'
import {
  autoPool,
  presetForScene,
  presetOrDefault,
  randomPreset,
  stepPreset,
} from '../visualizer/visualizer-presets'
import type { AutoPool } from '../visualizer/visualizer-presets'
import { traceRecorder } from '../visualizer/visualizer-trace'
import { ArtworkMenu } from './artwork-menu'
import type { MenuPoint } from './artwork-menu'
import { NowPlayingOverlay, useOverlayIdle, useStageKeys } from './now-playing-overlay'
import type { StagePlacement, StageSize, StageView } from './now-playing-overlay'
import { NowPlayingGlow } from './now-playing-wash'
import { useWaveform } from './waveform-seek'

// butterchurn and its presets stay out of the main bundle until a stage wants them.
const MilkdropStage = lazy(() =>
  import('../visualizer/milkdrop-stage').then((m) => ({ default: m.MilkdropStage })),
)

type PictureInPictureApi = {
  requestWindow: (options?: {
    width?: number
    height?: number
    disallowReturnToOpener?: boolean
    preferInitialWindowPlacement?: boolean
  }) => Promise<Window>
  window: Window | null
}

const pictureInPicture = () =>
  (window as Window & { documentPictureInPicture?: PictureInPictureApi }).documentPictureInPicture

type PopoutValue = {
  popout: boolean
  canPopout: boolean
  openPopout: () => void
  closePopout: () => void
  popoutToFullscreen: () => void
  pendingFullscreen: boolean
  clearPendingFullscreen: () => void
  /**
   * The docked stage's element, or null while it is not mounted (another
   * route, or playing in the popout). Lets a click handler elsewhere request
   * fullscreen inside the gesture rather than after the stage has mounted.
   */
  dockedStage: RefObject<HTMLDivElement | null>
  notice: string
  setNotice: (text: string) => void
  /** Artwork or the visualizer. Lives here so it survives the stage remounting. */
  view: StageView
  setView: (view: StageView) => void
  toggleView: () => void
  /** False without WebGL 2, or once a context could not be had. */
  canVisualize: boolean
  markUnsupported: () => void
  /** The MilkDrop preset drawing, by name. */
  preset: string
  setPreset: (name: string) => void
  /** Where `[` and `]` go: -1 and 1. */
  cyclePreset: (delta: number) => void
  /** Whether the preset changes by itself with the beat. */
  autoPresets: boolean
  setAutoPresets: (on: boolean) => void
  /** Moves to a preset that fits the moment the music just had. */
  matchPreset: (scene: Scene) => void
  /** Which presets the music picks from: the ones sorted by watching them, or all of them. */
  autoPool: AutoPool
  setAutoPool: (pool: AutoPool) => void
  /**
   * Which detector decides when the preset changes: the older one, paced by how far through the
   * song it is, or "Follow the song", which reads the song's shape and counts bars.
   */
  timing: Timing
  setTiming: (timing: Timing) => void
  /** How the picture moves between changes. Each is off to begin with. */
  mixMotion: MixMotion
  setMixMotion: (motion: MixMotion) => void
  splitMotion: boolean
  setSplitMotion: (on: boolean) => void
  speedMotion: boolean
  setSpeedMotion: (on: boolean) => void
  /** Whether the system asked for less motion, under which none of the above applies. */
  reducedMotion: boolean
  /** Starts recording what the visualizer hears and does, or stops and saves it as a file. */
  toggleTrace: () => void
  /**
   * Two presets on screen at once: `preset` in front of `behind`, the one that was showing before
   * it. Each change brings a new preset in over the one in front and lets the older one go.
   */
  twoPresets: boolean
  setTwoPresets: (on: boolean) => void
  toggleTwoPresets: () => void
  /** The preset behind `preset` while two are showing, and '' while one is. */
  behind: string
  /** The front preset's share of the picture while two are showing, 0 to 1. */
  mix: number
  setMix: (mix: number) => void
  /** The shape melts follow and two presets meet along: one shape, or a new one each time. */
  shapeChoice: ShapeChoice
  setShapeChoice: (choice: ShapeChoice) => void
  /** The shape in use now, and the seed that draws its details. */
  shape: ShapeId
  seed: number
  /** Draws the split again: another seed, and another shape when the choice is random. */
  reshape: () => void
  savedPairs: readonly SavedPair[]
  /** Whether the two presets showing are one of the saved pairs. */
  pairSaved: boolean
  /** Keeps the two presets showing, with their mix and split. Does nothing with one preset. */
  savePair: () => void
  removePair: (pair: Pick<SavedPair, 'front' | 'behind'>) => void
  showPair: (pair: SavedPair) => void
  /** Whether a new song's title flies across the visualizer. */
  songTitles: boolean
  setSongTitles: (on: boolean) => void
  /**
   * The docked stage's size as chosen. A phone has one size, so read `phone` too: the choice is
   * kept there but does nothing.
   */
  size: StageSize
  setSize: (size: StageSize) => void
  toggleSize: () => void
  /** Under the phone breakpoint, where the page is one column and the stage has no size to pick. */
  phone: boolean
}

const noop = () => undefined
const PopoutContext = createContext<PopoutValue>({
  popout: false,
  canPopout: false,
  openPopout: noop,
  closePopout: noop,
  popoutToFullscreen: noop,
  pendingFullscreen: false,
  clearPendingFullscreen: noop,
  dockedStage: { current: null },
  notice: '',
  setNotice: noop,
  view: 'artwork',
  setView: noop,
  toggleView: noop,
  canVisualize: false,
  markUnsupported: noop,
  preset: presetOrDefault(''),
  setPreset: noop,
  cyclePreset: noop,
  autoPresets: true,
  setAutoPresets: noop,
  matchPreset: noop,
  timing: 'classic',
  setTiming: noop,
  mixMotion: 'off',
  setMixMotion: noop,
  splitMotion: false,
  setSplitMotion: noop,
  speedMotion: false,
  setSpeedMotion: noop,
  reducedMotion: false,
  toggleTrace: noop,
  autoPool: 'sorted',
  setAutoPool: noop,
  twoPresets: false,
  setTwoPresets: noop,
  toggleTwoPresets: noop,
  behind: '',
  mix: mixFrom(''),
  setMix: noop,
  shapeChoice: 'random',
  setShapeChoice: noop,
  shape: 'wipe',
  seed: 0,
  reshape: noop,
  savedPairs: [],
  pairSaved: false,
  savePair: noop,
  removePair: noop,
  showPair: noop,
  songTitles: false,
  setSongTitles: noop,
  size: 'small',
  setSize: noop,
  toggleSize: noop,
  phone: false,
})
export const useNowPlayingPopout = () => useContext(PopoutContext)

const POPOUT_SIZE = 420
const VIEW_KEY = 'musimo.now-playing-view'
const SIZE_KEY = 'musimo.now-playing-size'
// A paused stage draws nothing new, so after this long the visualizer gives its canvas back.
const PAUSE_REST_MS = 10_000
const PRESET_KEY = 'musimo.visualizer-preset'
const AUTO_KEY = 'musimo.visualizer-auto'
const AUTO_POOL_KEY = 'musimo.visualizer-auto-pool'
const TWO_KEY = 'musimo.visualizer-two'
const BEHIND_KEY = 'musimo.visualizer-behind'
const MIX_KEY = 'musimo.visualizer-mix'
const SHAPE_KEY = 'musimo.visualizer-shape'
const SPLIT_KEY = 'musimo.visualizer-split'
const PAIRS_KEY = 'musimo.visualizer-pairs'
const TITLES_KEY = 'musimo.visualizer-titles'
const TIMING_KEY = 'musimo.visualizer-timing'
const MIX_MOTION_KEY = 'musimo.visualizer-mix-motion'
const SPLIT_MOTION_KEY = 'musimo.visualizer-split-motion'
const SPEED_KEY = 'musimo.visualizer-speed'
const NOTICE_KEY = 'musimo.now-playing-visualizer-notice'
const UNSUPPORTED = 'This browser has no WebGL 2, so the stage shows the artwork.'

/**
 * What the visualizer shows: the preset in front, the one that was in front before it, and the
 * shape the melt between them follows. They change together, so they are kept together.
 */
type Picture = { preset: string; behind: string; shape: ShapeId; seed: number }

// The split is stored as "shape:seed", so a reload draws two held presets the way they were.
function storedPicture(): Picture {
  const preset = presetOrDefault(stored(PRESET_KEY, ''))
  const behind = stored(BEHIND_KEY, '')
  const [shape = '', seed = ''] = stored(SPLIT_KEY, '').split(':')
  const drawn = /^\d+$/.test(seed) ? Number(seed) : newSeed()
  return {
    preset,
    behind: isPair(preset, behind) ? behind : '',
    shape: isShapeId(shape) ? shape : shapeFor(shapeChoice(stored(SHAPE_KEY, '')), drawn),
    seed: drawn,
  }
}

// A cheap first answer that loads nothing and makes no context. The stage makes the real check
// when it mounts and calls `markUnsupported` if a context cannot be had.
const hasWebGl2 = () => typeof WebGL2RenderingContext !== 'undefined'

// The popout document starts empty and cannot navigate, so the tab's
// stylesheets are copied across once when it opens.
function copyStyles(target: Document) {
  for (const sheet of Array.from(document.styleSheets)) {
    try {
      const style = target.createElement('style')
      style.textContent = Array.from(sheet.cssRules, (rule) => rule.cssText).join('\n')
      target.head.append(style)
    } catch {
      if (!sheet.href) continue
      const link = target.createElement('link')
      link.rel = 'stylesheet'
      link.href = sheet.href
      target.head.append(link)
    }
  }
}

// Lives at the app root so the popout survives route changes. The audio
// element stays with the player; this only reads its clock.
export function PopoutProvider({ children }: { children: ReactNode }) {
  const navigate = useNavigate()
  const [pipWindow, setPipWindow] = useState<Window | null>(null)
  const [pendingFullscreen, setPendingFullscreen] = useState(false)
  const [notice, setNotice] = useState('')
  const popoutStage = useRef<HTMLDivElement>(null)
  const dockedStage = useRef<HTMLDivElement>(null)
  const popout = pipWindow !== null
  // Artwork until the browser has been told otherwise: the visualizer is heavy on the GPU.
  const [view, setView] = useState<StageView>(() =>
    stored(VIEW_KEY, 'artwork') === 'visualizer' ? 'visualizer' : 'artwork',
  )
  const [canVisualize, setCanVisualize] = useState(hasWebGl2)
  // A name the packs no longer have, or one left over from the old visualizer, starts on the
  // default.
  const [picture, setPicture] = useState(storedPicture)
  const { preset, shape, seed } = picture
  const [shapeChosen, setShapeChosen] = useState(() => shapeChoice(stored(SHAPE_KEY, '')))
  // Every change of preset goes through here: the one that was in front goes behind, and the melt
  // between them gets a shape of its own. The seed is rolled outside the update, which React may
  // run twice.
  const changePreset = useCallback(
    (next: (current: string) => string) => {
      const rolled = newSeed()
      setPicture((current) => {
        const name = presetOrDefault(next(current.preset))
        if (name === current.preset) return current
        return {
          preset: name,
          behind: current.preset,
          shape: shapeFor(shapeChosen, rolled),
          seed: rolled,
        }
      })
    },
    [shapeChosen],
  )
  const setPreset = useCallback((name: string) => changePreset(() => name), [changePreset])
  const cyclePreset = useCallback(
    (delta: number) => changePreset((current) => stepPreset(current, delta)),
    [changePreset],
  )
  const [size, setSize] = useState<StageSize>(() =>
    stored(SIZE_KEY, 'small') === 'large' ? 'large' : 'small',
  )
  const toggleSize = useCallback(
    () => setSize((current) => (current === 'small' ? 'large' : 'small')),
    [],
  )
  const phone = usePhone()
  useEffect(() => remember(VIEW_KEY, view), [view])
  useEffect(() => remember(SIZE_KEY, size), [size])
  useEffect(() => {
    remember(PRESET_KEY, picture.preset)
    remember(BEHIND_KEY, picture.behind)
    remember(SPLIT_KEY, `${picture.shape}:${picture.seed}`)
  }, [picture])
  // On unless it was switched off, or off to start with under reduced motion. Only a choice made
  // by hand is stored, so the system setting keeps deciding until there is one.
  const [autoPresets, setAutoPresetsState] = useState(() =>
    autoPresetsOn(stored(AUTO_KEY, ''), prefersReducedMotion()),
  )
  const setAutoPresets = useCallback((on: boolean) => {
    setAutoPresetsState(on)
    remember(AUTO_KEY, on ? 'on' : 'off')
  }, [])
  const [pool, setPool] = useState(() => autoPool(stored(AUTO_POOL_KEY, '')))
  const setAutoPool = useCallback((next: AutoPool) => {
    setPool(next)
    remember(AUTO_POOL_KEY, next)
  }, [])
  const matchPreset = useCallback(
    (scene: Scene) => changePreset((current) => presetForScene(current, scene, pool)),
    [changePreset, pool],
  )

  const [timing, setTimingState] = useState(() => timingFrom(stored(TIMING_KEY, '')))
  const setTiming = useCallback((next: Timing) => {
    setTimingState(next)
    remember(TIMING_KEY, next)
  }, [])
  const [mixMotion, setMixMotionState] = useState(() => mixMotionFrom(stored(MIX_MOTION_KEY, '')))
  const setMixMotion = useCallback((next: MixMotion) => {
    setMixMotionState(next)
    remember(MIX_MOTION_KEY, next)
  }, [])
  const [splitMotion, setSplitMotionState] = useState(() => stored(SPLIT_MOTION_KEY, '') === 'on')
  const setSplitMotion = useCallback((on: boolean) => {
    setSplitMotionState(on)
    remember(SPLIT_MOTION_KEY, on ? 'on' : 'off')
  }, [])
  const [speedMotion, setSpeedMotionState] = useState(() => stored(SPEED_KEY, '') === 'on')
  const setSpeedMotion = useCallback((on: boolean) => {
    setSpeedMotionState(on)
    remember(SPEED_KEY, on ? 'on' : 'off')
  }, [])
  // Read once: the stage reads it when it mounts too, so the two agree until a reload.
  const [reducedMotion] = useState(prefersReducedMotion)
  // A trace is for tuning the timing: it starts empty, and stopping it saves what it holds.
  const toggleTrace = useCallback(() => {
    if (!traceRecorder.on) {
      traceRecorder.start()
      return
    }
    const trace = traceRecorder.stop()
    if (!trace || trace.songs.length === 0) return
    const stamp = trace.savedAt.slice(0, 19).replace(/[T:]/g, '-')
    downloadJson(`musimo-visualizer-trace-${stamp}.json`, JSON.stringify(trace))
  }, [])

  const [twoPresets, setTwoPresetsState] = useState(() => stored(TWO_KEY, '') === 'on')
  // butterchurn can only bring a preset in over the one in front. So turning two on puts the
  // preset that was showing before back in front of the current one (or a random one, where there
  // is none) and leaves the current one behind it. Turning it off keeps the one in front.
  const setTwoPresets = useCallback(
    (on: boolean) => {
      setTwoPresetsState(on)
      remember(TWO_KEY, on ? 'on' : 'off')
      if (!on) return
      const rolled = newSeed()
      const other = Math.random()
      setPicture((current) => ({
        preset: isPair(current.behind, current.preset)
          ? current.behind
          : randomPreset(current.preset, other),
        behind: current.preset,
        shape: shapeFor(shapeChosen, rolled),
        seed: rolled,
      }))
    },
    [shapeChosen],
  )
  const toggleTwoPresets = useCallback(
    () => setTwoPresets(!twoPresets),
    [setTwoPresets, twoPresets],
  )
  const behind = twoPresets && isPair(picture.preset, picture.behind) ? picture.behind : ''

  const [mix, setMixState] = useState(() => mixFrom(stored(MIX_KEY, '')))
  const setMix = useCallback((value: number) => {
    const next = clampMix(value)
    setMixState(next)
    remember(MIX_KEY, String(next))
  }, [])

  const setShapeChoice = useCallback((choice: ShapeChoice) => {
    setShapeChosen(choice)
    remember(SHAPE_KEY, choice)
    // Two held presets take the new shape at once; one preset takes it at its next melt.
    setPicture((current) => ({ ...current, shape: shapeFor(choice, current.seed) }))
  }, [])
  const reshape = useCallback(() => {
    const rolled = newSeed()
    setPicture((current) => ({ ...current, shape: shapeFor(shapeChosen, rolled), seed: rolled }))
  }, [shapeChosen])

  const [savedPairs, setSavedPairs] = useState(() => parsePairs(stored(PAIRS_KEY, '')))
  useEffect(() => remember(PAIRS_KEY, JSON.stringify(savedPairs)), [savedPairs])
  const pairSaved = Boolean(
    behind && savedPairs.some((pair) => samePair(pair, { front: preset, behind })),
  )
  const savePair = useCallback(() => {
    if (!behind) return
    setSavedPairs((pairs) => withPair(pairs, { front: preset, behind, mix, shape, seed }))
  }, [preset, behind, mix, shape, seed])
  const removePair = useCallback(
    (pair: Pick<SavedPair, 'front' | 'behind'>) =>
      setSavedPairs((pairs) => withoutPair(pairs, pair)),
    [],
  )
  // A saved pair comes back as it was kept: its two presets, its mix and its split.
  const showPair = useCallback(
    (pair: SavedPair) => {
      if (!isPair(pair.front, pair.behind)) return
      setTwoPresetsState(true)
      remember(TWO_KEY, 'on')
      setMix(pair.mix)
      setPicture({ preset: pair.front, behind: pair.behind, shape: pair.shape, seed: pair.seed })
    },
    [setMix],
  )

  const [songTitles, setSongTitlesState] = useState(() => stored(TITLES_KEY, '') === 'on')
  const setSongTitles = useCallback((on: boolean) => {
    setSongTitlesState(on)
    remember(TITLES_KEY, on ? 'on' : 'off')
  }, [])
  const toggleView = useCallback(
    () => setView((current) => (current === 'artwork' ? 'visualizer' : 'artwork')),
    [],
  )
  // Said once per browser, then artwork without comment.
  const markUnsupported = useCallback(() => {
    setCanVisualize(false)
    if (stored(NOTICE_KEY, '') === 'shown') return
    remember(NOTICE_KEY, 'shown')
    setNotice(UNSUPPORTED)
  }, [])

  const canPopout = useMemo(() => Boolean(pictureInPicture()), [])
  const openPopout = useCallback(() => {
    const api = pictureInPicture()
    if (!api) return
    setNotice('')
    api
      .requestWindow({ width: POPOUT_SIZE, height: POPOUT_SIZE })
      .then((win) => {
        copyStyles(win.document)
        // A theme other than the default lives as inline properties on the tab's <html>, which
        // copyStyles cannot reach, so the popout document gets its own copy and every later change
        // until it closes.
        applyTheme(activeTheme(), win.document)
        const unsubscribe = subscribeTheme(() => applyTheme(activeTheme(), win.document))
        win.document.title = 'Musimo player'
        win.document.body.className = 'popout-body'
        win.addEventListener('pagehide', () => {
          unsubscribe()
          setPipWindow((current) => (current === win ? null : current))
        })
        setPipWindow(win)
      })
      .catch(() => setNotice('The popout could not open.'))
  }, [])

  // The layout's fonts key on `data-layout` on the root, which the shell only sets in the tab.
  const layout = useLayout()
  useEffect(() => {
    if (pipWindow) pipWindow.document.documentElement.dataset.layout = layout
  }, [pipWindow, layout])

  const closePopout = useCallback(() => pipWindow?.close(), [pipWindow])

  // A popout cannot go fullscreen itself, so the request travels back to the
  // tab: close the window, bring the tab forward, and let the docked stage
  // pick the request up as soon as it mounts.
  const popoutToFullscreen = useCallback(() => {
    setPendingFullscreen(true)
    pipWindow?.close()
    window.focus()
    void navigate({ to: '/now-playing' })
  }, [pipWindow, navigate])

  const clearPendingFullscreen = useCallback(() => setPendingFullscreen(false), [])

  const value = useMemo<PopoutValue>(
    () => ({
      popout,
      canPopout,
      openPopout,
      closePopout,
      popoutToFullscreen,
      pendingFullscreen,
      clearPendingFullscreen,
      dockedStage,
      notice,
      setNotice,
      view,
      setView,
      toggleView,
      canVisualize,
      markUnsupported,
      preset,
      setPreset,
      cyclePreset,
      autoPresets,
      setAutoPresets,
      matchPreset,
      timing,
      setTiming,
      mixMotion,
      setMixMotion,
      splitMotion,
      setSplitMotion,
      speedMotion,
      setSpeedMotion,
      reducedMotion,
      toggleTrace,
      autoPool: pool,
      setAutoPool,
      twoPresets,
      setTwoPresets,
      toggleTwoPresets,
      behind,
      mix,
      setMix,
      shapeChoice: shapeChosen,
      setShapeChoice,
      shape,
      seed,
      reshape,
      savedPairs,
      pairSaved,
      savePair,
      removePair,
      showPair,
      songTitles,
      setSongTitles,
      size,
      setSize,
      toggleSize,
      phone,
    }),
    [
      popout,
      canPopout,
      openPopout,
      closePopout,
      popoutToFullscreen,
      pendingFullscreen,
      dockedStage,
      notice,
      view,
      toggleView,
      canVisualize,
      markUnsupported,
      preset,
      setPreset,
      cyclePreset,
      autoPresets,
      setAutoPresets,
      matchPreset,
      timing,
      setTiming,
      mixMotion,
      setMixMotion,
      splitMotion,
      setSplitMotion,
      speedMotion,
      setSpeedMotion,
      reducedMotion,
      toggleTrace,
      pool,
      setAutoPool,
      twoPresets,
      setTwoPresets,
      toggleTwoPresets,
      behind,
      mix,
      setMix,
      shapeChosen,
      setShapeChoice,
      shape,
      seed,
      reshape,
      savedPairs,
      pairSaved,
      savePair,
      removePair,
      showPair,
      songTitles,
      setSongTitles,
      size,
      toggleSize,
      phone,
    ],
  )

  return (
    <PopoutContext.Provider value={value}>
      {children}
      {pipWindow &&
        createPortal(
          <div className="popout-root">
            <Stage
              placement="popout"
              stageRef={popoutStage}
              fullscreen={false}
              onFullscreen={popoutToFullscreen}
              onClose={closePopout}
            />
          </div>,
          pipWindow.document.body,
        )}
    </PopoutContext.Provider>
  )
}

type StageProps = {
  placement: StagePlacement
  stageRef: RefObject<HTMLDivElement | null>
  fullscreen: boolean
  onFullscreen: () => void
  onPopout?: () => void
  onClose?: () => void
  /** Layout only: the size the docked stage takes on the page. */
  className?: string
}

/* `stage` is the hook the suite and the handwritten `:fullscreen` and popout rules find it by; those
   rules sit outside every layer, so they win over the box drawn here when either applies. */
const stageClassName =
  'stage relative overflow-hidden rounded-[14px] bg-media shadow-[0_20px_60px_color-mix(in_oklab,var(--color-shadow)_47%,transparent)] outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent focus-visible:outline-solid'

/* Small: the docked stage is the smaller of two squares, as wide as its column and as tall as the
   room its column leaves above the controls. The column is a size container for that, and on a
   phone, where the page scrolls and has no height to measure, the stage is just the column's width.
   Large: the whole container, the page's width and the height the window leaves above the controls,
   and not a square; the artwork letterboxes inside it. The `:fullscreen` and popout rules in
   style.css override both, which is why the square's ratio is here and not on `stageClassName`. */
const dockedStageClassName = (large: boolean) =>
  large ? 'h-[100cqh] w-[100cqw]' : 'aspect-square w-[min(100cqw,100cqh)] max-phone:w-full'

/* The Listening room's stage sits in a card that grows with its content, so there is no height to
   share out: a square as wide as its column, or, Large, the card's width and a fixed share of the
   window, letterboxed. */
const roomStageClassName = (large: boolean) =>
  large ? 'h-[clamp(320px,62dvh,760px)] w-full' : 'aspect-square w-full'

/** How the docked stage finds its size: from the room its column leaves (Classic), or from its
    column's width alone (the Listening room's card). */
export type StageFit = 'column' | 'width'

// Whether anyone can see the docked stage: the tab is in front and the stage is on screen (not
// scrolled away, and not under the phone layout's scroll). The stage has no pause, so the caller
// unmounts the visualizer while this is false and mounts it again after. The popout window is a
// document of its own that stays on top while open, so it always counts as visible. Audio is not
// touched: nothing here reaches the player. A stage that has been paused for more than ten seconds
// rests the same way, in the popout too, and comes back on play; a shorter pause keeps the picture.
function useStageVisible(
  stageRef: RefObject<HTMLDivElement | null>,
  always: boolean,
  playing: boolean,
) {
  const [tabVisible, setTabVisible] = useState(() => document.visibilityState !== 'hidden')
  const [onScreen, setOnScreen] = useState(true)
  const [pausedLong, setPausedLong] = useState(false)

  useEffect(() => {
    if (playing) {
      setPausedLong(false)
      return
    }
    const timer = window.setTimeout(() => setPausedLong(true), PAUSE_REST_MS)
    return () => window.clearTimeout(timer)
  }, [playing])

  useEffect(() => {
    if (always) return
    const onChange = () => setTabVisible(document.visibilityState !== 'hidden')
    onChange()
    document.addEventListener('visibilitychange', onChange)
    return () => document.removeEventListener('visibilitychange', onChange)
  }, [always])

  useEffect(() => {
    const element = stageRef.current
    if (always || !element || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver((entries) => {
      const latest = entries[entries.length - 1]
      if (latest) setOnScreen(latest.isIntersecting)
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [stageRef, always])

  return (always || (tabVisible && onScreen)) && !pausedLong
}

// A blurred cover fill behind a sharp, letterboxed copy of the same artwork. `sharp` is what marks
// the live copy; a copy that is fading out is drawn without it and hidden from assistive tech.
function ArtworkLayers({ art, leaving }: { art: string; leaving?: boolean }) {
  return (
    <div
      className={cx('absolute inset-0', leaving && 'leaving')}
      style={leaving ? leavingStyle : undefined}
      aria-hidden={leaving ? true : undefined}
    >
      <div className="absolute inset-0 grid place-items-center text-on-media/50">
        {art ? (
          <img
            className="size-full scale-105 object-cover opacity-35 blur-[6px] saturate-80"
            src={art}
            alt=""
          />
        ) : (
          <Disc3 size={48} />
        )}
      </div>
      {art && (
        <img
          className={cx('absolute inset-0 size-full object-contain', !leaving && 'stage-art')}
          src={art}
          alt=""
        />
      )}
    </div>
  )
}

// The artwork, cross-fading to the next cover over about 300 ms when the track changes: the old
// copy stays on top and fades out over the new one.
function StageArtwork({ art }: { art: string }) {
  const leaving = useLeaving(art)

  return (
    <>
      <ArtworkLayers art={art} />
      {leaving && <ArtworkLayers art={leaving.value} leaving />}
    </>
  )
}

// What the visualizer needs to know about the song: which it is, where it is, and its waveform,
// which the seek bar has already asked for. The position is read from the element itself each
// frame, since the player's own copy only ticks four times a second.
function useStageSong(): StageSong | undefined {
  const player = usePlayer()
  const track = player.libraryTrack
  const waveform = useWaveform(track?.id ?? '')
  const { audio, length } = player
  return useMemo(() => {
    if (!track) return undefined
    return {
      id: track.id,
      title: track.title,
      artist: track.artist ?? '',
      length,
      waveform,
      position: () => audio()?.currentTime ?? 0,
    }
  }, [track, waveform, audio, length])
}

function useStageMotion(): StageMotion {
  const { mixMotion, splitMotion, speedMotion } = useNowPlayingPopout()
  return useMemo(
    () => ({ mix: mixMotion, split: splitMotion, speed: speedMotion }),
    [mixMotion, splitMotion, speedMotion],
  )
}

// One box: the visualizer, or the artwork, with the hover controls on top.
// Docked, full screen and popout all share it.
function Stage({
  placement,
  stageRef,
  fullscreen,
  onFullscreen,
  onPopout,
  onClose,
  className,
}: StageProps) {
  const player = usePlayer()
  const popout = useNowPlayingPopout()
  const track = player.libraryTrack
  const art = track ? artUrl(track) : (player.track?.art ?? '')
  const idle = useOverlayIdle(stageRef, player.playing)
  const view = popout.canVisualize ? popout.view : undefined
  const seen = useStageVisible(stageRef, placement === 'popout', player.playing)
  const song = useStageSong()
  const motion = useStageMotion()
  const trace = useSyncExternalStore(traceRecorder.subscribe, traceRecorder.summary)
  useStageKeys(stageRef, {
    placement,
    onFullscreen,
    onClose,
    onToggleView: view ? popout.toggleView : undefined,
    onCyclePreset: view === 'visualizer' ? popout.cyclePreset : undefined,
    onToggleTwo: view === 'visualizer' ? popout.toggleTwoPresets : undefined,
    onReshape: view === 'visualizer' && popout.behind ? popout.reshape : undefined,
    onMark: trace.on ? traceRecorder.mark : undefined,
  })
  const artwork = <StageArtwork art={art} />
  const layout = useLayout()
  const year = track?.year ?? player.track?.year
  const artLabel = [track?.album ?? player.track?.album, year ? String(year) : '']
    .filter(Boolean)
    .join(' · ')
  // Full screen, the popout and a phone each have one size, so there is nothing to switch there.
  const resizable = placement === 'docked' && !fullscreen && !popout.phone
  // Where a right-click landed, while the artwork menu is open. Docked only: in the popout there is
  // no page to go to.
  const [menu, setMenu] = useState<MenuPoint | null>(null)
  const closeMenu = useCallback(() => setMenu(null), [])
  const { preset: front, behind, removePair } = popout
  const forgetPair = useCallback(() => removePair({ front, behind }), [removePair, front, behind])

  return (
    <div
      ref={stageRef}
      className={cx(stageClassName, 'group', idle && 'idle cursor-none', className)}
      tabIndex={0}
      aria-label="Now Playing"
      onDoubleClick={(event) => {
        // The menu is drawn inside the stage in full screen, and events bubble out of it.
        if (
          event.target instanceof HTMLElement &&
          event.target.closest('.stage-overlay,[role="menu"]')
        )
          return
        onFullscreen()
      }}
      onContextMenu={(event) => {
        if (placement !== 'docked' || !track) return
        // The stage's own controls and the menu itself keep the browser's menu.
        if (
          event.target instanceof HTMLElement &&
          event.target.closest('button,select,input,a,[role="menu"]')
        )
          return
        event.preventDefault()
        // A key that opens the menu (the Menu key, Shift+F10) reports no position, so the menu
        // opens at the stage's centre instead of the window's corner.
        const box = event.currentTarget.getBoundingClientRect()
        const keyboard = event.clientX === 0 && event.clientY === 0
        setMenu({
          x: keyboard ? box.left + box.width / 2 : event.clientX,
          y: keyboard ? box.top + box.height / 2 : event.clientY,
        })
      }}
    >
      {view === 'visualizer' && seen ? (
        <Suspense fallback={artwork}>
          <MilkdropStage
            preset={popout.preset}
            behind={popout.behind || undefined}
            mix={popout.mix}
            shape={popout.shape}
            seed={popout.seed}
            title={popout.songTitles ? track?.title : undefined}
            onUnsupported={popout.markUnsupported}
            onMoment={popout.autoPresets ? popout.matchPreset : undefined}
            onSplit={popout.autoPresets && popout.behind ? popout.reshape : undefined}
            timing={popout.timing}
            motion={motion}
            song={song}
            progress={
              player.length > 0 ? Math.min(1, Math.max(0, player.position / player.length)) : 0
            }
            className="stage-visualizer"
          />
        </Suspense>
      ) : (
        artwork
      )}
      {trace.on && (
        <p
          role="status"
          className="pointer-events-none absolute top-[10px] left-[10px] z-10 rounded-md bg-scrim/80 px-[8px] py-[4px] text-tiny text-on-media"
        >
          Recording a trace: {trace.songs} {trace.songs === 1 ? 'song' : 'songs'}, {trace.marks}{' '}
          {trace.marks === 1 ? 'mark' : 'marks'}. M marks a spot.
        </p>
      )}
      <NowPlayingOverlay
        layout={layout}
        placement={placement}
        fullscreen={fullscreen}
        controls={fullscreen || placement === 'popout'}
        onFullscreen={onFullscreen}
        onPopout={onPopout}
        size={popout.size}
        onSize={resizable ? popout.toggleSize : undefined}
        view={view}
        onView={popout.setView}
        preset={popout.preset}
        onPreset={popout.setPreset}
        onCyclePreset={popout.cyclePreset}
        autoPresets={popout.autoPresets}
        onAutoPresets={popout.setAutoPresets}
        twoPresets={popout.twoPresets}
        onTwoPresets={popout.setTwoPresets}
        behind={popout.behind}
        onReshape={popout.reshape}
        savedPairs={popout.savedPairs}
        pairSaved={popout.pairSaved}
        onSavePair={popout.pairSaved ? forgetPair : popout.savePair}
        onShowPair={popout.showPair}
        artLabel={artLabel}
      />
      {menu && track && (
        <ArtworkMenu
          track={track}
          at={menu}
          fullscreen={fullscreen}
          onFullscreen={onFullscreen}
          onClose={closeMenu}
        />
      )}
    </div>
  )
}

// The Now Playing hero slot: the stage, or the dimmed artwork with a way back
// while it plays in the popout window.
export function NowPlayingStage({ fit = 'column' }: { fit?: StageFit }) {
  const popout = useNowPlayingPopout()
  const player = usePlayer()
  const container = popout.dockedStage
  const [fullscreen, setFullscreen] = useState(false)
  // iOS will not fullscreen a canvas. This fills the viewport in the page instead.
  const [immersive, setImmersive] = useState(false)
  const immersiveRef = useRef(false)
  immersiveRef.current = immersive
  const track = player.libraryTrack
  const art = track ? artUrl(track) : (player.track?.art ?? '')
  const large = popout.size === 'large' && !popout.phone
  const docked = fit === 'width' ? roomStageClassName(large) : dockedStageClassName(large)

  useEffect(() => {
    const onChange = () => setFullscreen(document.fullscreenElement === container.current)
    document.addEventListener('fullscreenchange', onChange)
    return () => document.removeEventListener('fullscreenchange', onChange)
  }, [])

  // No WebGL 2 at all is known before anything loads; say so once.
  useEffect(() => {
    if (!popout.canVisualize) popout.markUnsupported()
  }, [popout.canVisualize, popout.markUnsupported])

  useEffect(() => {
    if (!immersive) return
    const root = document.documentElement
    root.dataset.stageImmersive = ''
    const previous = root.style.overflow
    root.style.overflow = 'hidden'
    document.querySelector('#main')?.scrollTo(0, 0)
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setImmersive(false)
    }
    window.addEventListener('keydown', onKey)
    return () => {
      delete root.dataset.stageImmersive
      root.style.overflow = previous
      window.removeEventListener('keydown', onKey)
    }
  }, [immersive])

  const toggleFullscreen = useCallback(() => {
    const element = container.current
    if (!element) return
    popout.setNotice('')
    if (document.fullscreenElement === element) {
      void document.exitFullscreen()
      return
    }

    if (immersiveRef.current) {
      setImmersive(false)
      return
    }
    // A rejected request is the phone case: take the stage to the edges in the page.
    const supported = document.fullscreenEnabled && typeof element.requestFullscreen === 'function'
    if (!supported) {
      setImmersive(true)
      return
    }
    void element.requestFullscreen().catch(() => setImmersive(true))
  }, [popout.setNotice])

  useEffect(() => {
    if (!popout.pendingFullscreen || popout.popout) return
    popout.clearPendingFullscreen()
    toggleFullscreen()
  }, [popout.pendingFullscreen, popout.popout, popout.clearPendingFullscreen, toggleFullscreen])

  return (
    <div
      className={cx(
        'stage-frame flex min-h-0 min-w-0 flex-1 flex-col gap-[10px]',
        fit === 'column' && '[container-type:inline-size]',
      )}
    >
      {/* The stage's size container: it takes the height the column leaves and sets the square at
          its top left, so the art's edge lines up with the title and controls under it when a short
          window makes the square narrower than the column (Large fills it instead). It is never
          taller than the column is wide: the square cannot use more, and on a tall window the rest
          was an empty gap between the art and the title. A phone has no height to hand out, so
          there it is only a block. */}
      <div
        className={cx(
          'stage-slot relative grid min-h-0 flex-1 place-items-start',
          fit === 'column' &&
            'max-h-[100cqi] [container-type:size] max-phone:max-h-none max-phone:[container-type:normal]',
        )}
      >
        {/* Before the stage, so the stage is painted over it. It is the stage's own size and reaches
            only 16px past it, short of the title below. */}
        <NowPlayingGlow art={art} className={docked} />
        {popout.popout ? (
          <div className={cx(stageClassName, docked, 'grid place-items-center')}>
            {art && (
              <img
                className="absolute inset-0 size-full object-cover opacity-25 blur-[6px]"
                src={art}
                alt=""
              />
            )}
            <div className="relative grid justify-items-center gap-[12px]">
              <p className="text-on-media/75">Playing in the popout window.</p>
              <Button onClick={popout.closePopout}>Bring back</Button>
            </div>
          </div>
        ) : (
          <Stage
            placement="docked"
            stageRef={container}
            fullscreen={fullscreen || immersive}
            onFullscreen={toggleFullscreen}
            onPopout={popout.canPopout ? popout.openPopout : undefined}
            className={docked}
          />
        )}
      </div>
      {popout.notice && (
        <span className="text-small text-muted" role="status">
          {popout.notice}
        </span>
      )}
    </div>
  )
}

/**
 * The Listening room dock's picture: its cover, or the visualizer when the stage would show it.
 * It follows the same Art / visualizer choice, preset and Auto / Hold as Now Playing, so switching
 * in either place switches both.
 *
 * There is one butterchurn instance, which draws into whichever canvas mounted last. The dock is
 * never on screen with the page's own stage (it steps aside on Now Playing), but it can be with
 * the popout window, so the dock keeps its cover while the popout is open: two canvases would
 * fight over the one picture. A catalog preview has nothing for the visualizer to hear, so it
 * keeps its cover too.
 */
export function DockStage({ cover, className }: { cover: ReactNode; className?: string }) {
  const player = usePlayer()
  const popout = useNowPlayingPopout()
  const box = useRef<HTMLDivElement>(null)
  const seen = useStageVisible(box, false, player.playing)
  const song = useStageSong()
  const motion = useStageMotion()
  const live =
    popout.canVisualize &&
    popout.view === 'visualizer' &&
    !popout.popout &&
    Boolean(player.libraryTrack) &&
    seen
  return (
    <div ref={box} className={cx('relative overflow-hidden', className)}>
      {live ? (
        <Suspense fallback={cover}>
          <MilkdropStage
            preset={popout.preset}
            behind={popout.behind || undefined}
            mix={popout.mix}
            shape={popout.shape}
            seed={popout.seed}
            onUnsupported={popout.markUnsupported}
            onMoment={popout.autoPresets ? popout.matchPreset : undefined}
            onSplit={popout.autoPresets && popout.behind ? popout.reshape : undefined}
            timing={popout.timing}
            motion={motion}
            song={song}
            progress={
              player.length > 0 ? Math.min(1, Math.max(0, player.position / player.length)) : 0
            }
          />
        </Suspense>
      ) : (
        cover
      )}
    </div>
  )
}

import {
  createContext,
  type FormEvent,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react'
import type { CSSProperties, ReactNode, SyntheticEvent } from 'react'

import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useRouterState } from '@tanstack/react-router'
import {
  Disc3,
  ListMusic,
  Maximize2,
  Plus,
  Repeat,
  RotateCcw,
  Shuffle,
  SkipBack,
  SkipForward,
  ThumbsUp,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react'

import {
  accountPlaySchema,
  api,
  ApiError,
  diagnosticsSchema,
  libraryPlaylistDetailSchema,
  libraryPlaylistsSchema,
  librarySelectionSchema,
  libraryShuffleWindowSchema,
  playerQueueSchema,
  previewSchema,
} from '../../api'
import type { LibraryPlaylist, LibraryTrack, MusicResult } from '../../api'
import { cx } from '../../lib/cx'
import { formatMinutesSeconds } from '../../lib/format'
import { useLayout } from '../../lib/layout'
import { MINUTE_MS, SECOND_MS } from '../../lib/time'
import { usePhone } from '../../lib/use-phone'
import { IconButton, iconButtonClassName, useToast } from '../../ui'
import type { ToastAction, ToastTone } from '../../ui'
import {
  CHOSEN_KEY,
  DECK_KEY,
  placeKey,
  registerListenerPlace,
  withListener,
} from '../listener/identity'
import { CoverTint } from '../now-playing/now-playing-wash'
import {
  accountCookieReplaced,
  accountStreamStopped,
  adoptLibraryTrack,
  canAccountPlay,
  isDeezerTrack,
  toQueueTrack,
} from './account-play'
import type { DeezerListen } from './account-play'
import { audioGraph, holdPlaybackSession, resumeAudio, setPlaybackWatch } from './audio-graph'
import { crossfadeSpan } from './crossfade'
import { useCrossfadeSeconds } from './crossfade-settings'
import { fadeInGain, fadeOutGain, rampDown } from './fades'
import { HANDOVER_WINDOW_SECONDS, handoverDelay, lengthsAgree } from './handover'
import { createHandoverClock } from './handover-clock'
import type { HandoverClock } from './handover-clock'
import { NETWORK_RECOVERED_SECONDS, NETWORK_RETRIES, NETWORK_RETRY_DELAY_MS } from './network-retry'
import {
  addToHistory,
  HISTORY_LISTEN_SECONDS,
  type HistoryEntry,
  readHistory,
  writeHistory,
} from './play-history'
import { PlayIcon, playLabel } from './play-icon'
import { PlaylistPicker } from './playlist-picker'
import { HTTP_CONFLICT, type QueueSave, QueueWriter } from './queue-writer'
import {
  playsAlbumInOrder,
  replayGainHasPeak,
  replayGainMultiplier,
  splitLevel,
} from './replay-gain'
import { useReplayGainSettings } from './replay-gain-settings'
import { dropForRoom, needsMore, QUEUE_LIMIT, SHUFFLE_FETCH, stillWaiting } from './shuffle-deck'
import type { Deck } from './shuffle-deck'
import { shuffled, shuffleFrom, unshuffle } from './shuffle-order'
import { SLEEP_FADE_SECONDS, sleepChoiceLabel } from './sleep-timer'
import type { SleepChoice, SleepStatus } from './sleep-timer'
import {
  ACCOUNT_PREPARE_TIMEOUT_MS,
  accountPrepareDue,
  fetchIntoCache,
  PREFETCH_AFTER_SECONDS,
  PREFETCH_AHEAD,
  type PrefetchTask,
  TrackPrefetcher,
  upcomingIndexes,
} from './track-prefetch'

export type RepeatMode = 'off' | 'all' | 'one'
export type BotQueueAction = 'play' | 'next' | 'append' | 'replace'
type ExtendResult = 'added' | 'skipped' | 'idle' | 'failed'
export type PreviewState = 'finding' | 'none' | 'ready'
export type LikedControl = {
  isLiked: boolean
  canToggle: boolean
  busy: boolean
  toggle: () => void
}
type Playback = {
  track: MusicResult | null
  libraryTrack: LibraryTrack | null
  queue: LibraryTrack[]
  /**
   * Which collection filled the queue, so its own play button can show pause. It survives edits
   * while the playing track is one of the collection's own, and is `queue` once it is not.
   */
  source: string
  /** True once the queue has been changed by hand since it was filled from `source`. */
  edited: boolean
  currentIndex: number
  playing: boolean
  /**
   * The playing song lost its connection and is waiting to load again. Every play button shows
   * it, since only Now Playing and the Room dock have room for the line that says so.
   */
  reconnecting: boolean
  position: number
  length: number
  shuffle: boolean
  repeat: RepeatMode
  play: (track: MusicResult) => void
  playLibrary: (tracks: LibraryTrack[], index?: number, source?: string) => void
  /** Play all: the list in its own order from the top, with shuffle turned off. */
  playAll: (tracks: LibraryTrack[], source?: string) => void
  shuffleLibrary: (tracks: LibraryTrack[], source?: string) => void
  /**
   * A Tracks shuffle. `items` is the first window, already in play order. When the pass is
   * larger than the queue, `seed` names the order kept on the server and `cursor` is how far
   * into it `items` reaches. The window is refilled as it plays.
   */
  playDeck: (
    tracks: LibraryTrack[],
    seed: string,
    total: number,
    cursor: number,
    source?: string,
  ) => void
  /**
   * Queue edits. Each one saves the queue. The two that add say what happened in `notice`, and
   * refuse, adding nothing, when the queue would pass the 500 songs it keeps. Up next
   * announces the other three itself, where the listener made them.
   */
  playNext: (tracks: LibraryTrack[]) => void
  addToQueue: (tracks: LibraryTrack[]) => void
  removeFromQueue: (index: number) => void
  moveInQueue: (from: number, to: number) => void
  /** Empties the queue but for the track that is playing. */
  clearQueue: () => void
  botStamp: () => string
  applyBotQueue: (tracks: LibraryTrack[], action: BotQueueAction, expected: string) => void
  undoBotQueue: () => void
  canUndoBotQueue: boolean
  /** Library tracks that played, newest first. Kept in this browser only. */
  history: readonly HistoryEntry[]
  clearHistory: () => void
  toggle: () => void
  next: () => void
  previous: () => void
  // Transport for the Now Playing popout. It reads the element's clock and
  // drives it through these; the element itself stays here.
  ready: boolean
  volume: number
  muted: boolean
  audio: () => HTMLAudioElement | null
  seek: (seconds: number) => void
  setVolume: (value: number) => void
  toggleMute: () => void
  toggleShuffle: () => void
  cycleRepeat: () => void
  liked: LikedControl
  previewState: (trackId: number, spotifyId?: string) => PreviewState | undefined
  /** Deezer catalog Play. A Spotify row stays on its preview. */
  playCatalog: (item: MusicResult) => void
  /** Album Play, or play from here. Each track falls back on its own. */
  playCatalogFrom: (tracks: MusicResult[], index: number, source?: string) => void
  /** The Deezer id whose account file is being fetched, if any. */
  fetchingId: number | null
  cancelFetch: () => void
  listen: DeezerListen | undefined
  /** Opens the add-to-playlist sheet; a phone's mini player has no button of its own for it. */
  openPlaylistPicker: () => void
  /** The footer's status line. Now Playing hides the footer, so the page repeats it. */
  notice: string
  /** Empties the player, the footer's close button. Now Playing has one of its own. */
  stop: () => void
  /** The sleep timer while one runs, else null. It is not saved: a reload clears it. */
  sleep: SleepStatus | null
  /** Starts a sleep timer, replacing any running one. Null cancels it. */
  setSleep: (choice: SleepChoice | null) => void
  /** Saves the queue again after a failed save. One that lands takes the failure notice away. */
  retryQueueSave: () => void
  /**
   * Why the queue is not saved, until a save goes through: 'failed' for a save that did not land,
   * 'replaced' when another browser took the queue over. Up next's strip shows it.
   */
  queueTrouble: QueueTrouble
  /** A Retry is out and has not answered yet, so its button reads "Saving…" and waits. */
  queueSaving: boolean
}
const PlayerContext = createContext<Playback>({
  track: null,
  libraryTrack: null,
  queue: [],
  source: '',
  edited: false,
  currentIndex: -1,
  playing: false,
  reconnecting: false,
  position: 0,
  length: 0,
  shuffle: false,
  repeat: 'off',
  play: () => undefined,
  playLibrary: () => undefined,
  playAll: () => undefined,
  shuffleLibrary: () => undefined,
  playDeck: () => undefined,
  playNext: () => undefined,
  addToQueue: () => undefined,
  removeFromQueue: () => undefined,
  moveInQueue: () => undefined,
  clearQueue: () => undefined,
  botStamp: () => '',
  applyBotQueue: () => undefined,
  undoBotQueue: () => undefined,
  canUndoBotQueue: false,
  history: [],
  clearHistory: () => undefined,
  toggle: () => undefined,
  next: () => undefined,
  previous: () => undefined,
  ready: false,
  volume: 0.7,
  muted: false,
  audio: () => null,
  seek: () => undefined,
  setVolume: () => undefined,
  toggleMute: () => undefined,
  toggleShuffle: () => undefined,
  cycleRepeat: () => undefined,
  liked: { isLiked: false, canToggle: false, busy: false, toggle: () => undefined },
  previewState: () => undefined,
  playCatalog: () => undefined,
  playCatalogFrom: () => undefined,
  fetchingId: null,
  cancelFetch: () => undefined,
  listen: undefined,
  openPlaylistPicker: () => undefined,
  notice: '',
  stop: () => undefined,
  sleep: null,
  setSleep: () => undefined,
  retryQueueSave: () => undefined,
  queueTrouble: null,
  queueSaving: false,
})
export const usePlayer = () => useContext(PlayerContext)

/* Whether a library track is loaded, on its own. The player's context changes on every tick of the
   clock; this one only when a track loads or the player empties, so the shell can read it without
   drawing itself again four times a second. */
const LibraryLoadedContext = createContext(false)

/**
 * Whether Now Playing has the screen: its route, with a library track loaded. The page then has
 * every control the footer, the room's dock and its mini player carry, so they stand down, and on
 * a phone the top bar and tab bar too (`app/shell/phone-stage.ts`). Without a library track the
 * page is empty, and a preview's only controls are the player's, so it keeps them.
 */
export const nowPlayingTakesOver = (pathname: string, libraryLoaded: boolean) =>
  pathname === '/now-playing' && libraryLoaded

/** `nowPlayingTakesOver` for the current address, from a component inside the player. */
export function useNowPlayingTakesOver() {
  const loaded = useContext(LibraryLoadedContext)
  const pathname = useRouterState({ select: (state) => state.location.pathname })
  return nowPlayingTakesOver(pathname, loaded)
}

/** Deezer previews are 30 second clips, so that is the length of a preview before its metadata loads. */
export const PREVIEW_SECONDS = 30
const SECONDS_PER_MINUTE = 60
/** Where the volume starts, and what a stored volume that is not a number falls back to. */
const DEFAULT_VOLUME = 0.7
/** How long a diagnostics answer counts as fresh before it is fetched again. */
const DIAGNOSTICS_STALE_MS = 30 * SECOND_MS
/** Past this many toasts the dedupe map is cleared, so it cannot grow without bound. */
const TOAST_DEDUPE_CAP = 20
/** `fillThenPlay` stops asking the server for more of the deck after this many tries. */
const FILL_ATTEMPTS_MAX = 8
/** Previous restarts the song when more than this far in, and only goes back a track before it. */
const RESTART_AFTER_SECONDS = 4
/** The queue is saved each time the playing position crosses a multiple of this. */
const QUEUE_SAVE_INTERVAL_SECONDS = 10
/** The longest a new playlist name may be. */
const PLAYLIST_NAME_MAX_LENGTH = 200
/** FNV-1a 32 bit constants: the start value and the multiplier of each step. */
const FNV_OFFSET_BASIS = 0x811c9dc5
const FNV_PRIME = 0x01000193
const HEX_RADIX = 16
/** What one press of the repeat button moves to. */
const NEXT_REPEAT: Record<RepeatMode, RepeatMode> = { off: 'all', all: 'one', one: 'off' }

const LIBRARY_NOTICE = 'Your music library'
const RESTORED_NOTICE = 'Queue restored. Press play to continue.'
/** Why the queue is not saved: a save that did not land, or another browser took it over. */
export type QueueTrouble = 'failed' | 'replaced' | null
/** The notices a failed queue save leaves, so the Listening room can show them in Up next too. */
export const QUEUE_SAVE_FAILED = "Couldn't save the queue to the server."
export const QUEUE_REPLACED =
  'Another browser saved the queue. Refresh to restore it before saving more changes.'
const SLEEP_ENDED_NOTICE = 'Sleep timer ended. Playback paused.'
const SLEEP_CANCELLED_NOTICE = 'Sleep timer cancelled.'
const SLEEP_QUEUE_LOST_NOTICE =
  'Sleep timer cancelled. Shuffle and repeat never reach the end of the queue.'

export { QUEUE_LIMIT }
/** The queue's source when it is no longer any one collection: the listener's own. */
export const EDITED_SOURCE = 'queue'
/** The source of a queue brought back after a reload, which does not remember where it began. */
export const RESTORED_SOURCE = 'restored'

/**
 * What the queue counts as coming from. An edit does not take the collection away: it is still the
 * album while the playing track is one of the album's own. It is the listener's queue once the
 * playing track is one they added, and for a queue whose collection was never known.
 */
export function queueSource(origin: string, edited: boolean, playingAdded: boolean) {
  if (playingAdded) return EDITED_SOURCE
  if (edited && (origin === '' || origin === RESTORED_SOURCE)) return EDITED_SOURCE
  return origin
}

/** A fingerprint of the songs in the queue and their order, so saved positions know what they fit. */
export function queueHash(ids: readonly string[]) {
  // FNV-1a over the joined ids. Not secure, only a cheap way to notice that the queue changed.
  let hash = FNV_OFFSET_BASIS
  const text = ids.join('\n')
  for (let at = 0; at < text.length; at += 1) {
    hash = Math.imul(hash ^ text.charCodeAt(at), FNV_PRIME)
  }
  return `${ids.length}:${(hash >>> 0).toString(HEX_RADIX)}`
}

/**
 * The entries queued by hand, as text to keep. The saved queue holds ids only, so the
 * places of these entries are kept beside a fingerprint of the queue they belong to. Empty text
 * when nothing was chosen, which is nothing to keep.
 */
export function encodeChosen(queue: readonly LibraryTrack[], chosen: ReadonlySet<LibraryTrack>) {
  const at = queue.flatMap((item, place) => (chosen.has(item) ? [place] : []))
  if (!at.length) return ''
  return JSON.stringify({ hash: queueHash(queue.map((item) => item.id)), at })
}

/**
 * The entries of `queue` that `saved` (from `encodeChosen`) marks as chosen. Nothing is chosen when
 * the text is unreadable or was written for a different queue: places that no longer point at the
 * same songs would put the wrong ones first.
 */
export function decodeChosen(queue: readonly LibraryTrack[], saved: string) {
  const chosen = new Set<LibraryTrack>()
  let value: unknown
  try {
    value = JSON.parse(saved)
  } catch {
    return chosen
  }
  if (value === null || typeof value !== 'object') return chosen
  const { hash, at } = value as Record<string, unknown>
  if (hash !== queueHash(queue.map((item) => item.id)) || !Array.isArray(at)) return chosen
  for (const place of at) {
    const item = typeof place === 'number' ? queue[place] : undefined
    if (item) chosen.add(item)
  }
  return chosen
}

/** Empty when `adding` more songs fit beside `size` already queued, else the reason they do not. */
export function queueOverflow(size: number, adding: number) {
  if (size + adding <= QUEUE_LIMIT) return ''
  return `The queue is full. It holds ${QUEUE_LIMIT} songs and this would make ${size + adding}. Nothing was added.`
}

/** Where the playing track sits after `from` moves to `to`, so a reorder never loses its place. */
export function indexAfterMove(current: number, from: number, to: number) {
  if (current === from) return to
  if (from < current && to >= current) return current - 1
  if (from > current && to <= current) return current + 1
  return current
}

/**
 * Where a Play next goes: straight after the playing track, but behind any songs already queued
 * that way, so two Play nexts play in the order they were chosen.
 */
export function playNextPosition(
  queue: readonly LibraryTrack[],
  current: number,
  chosen: ReadonlySet<LibraryTrack>,
) {
  let at = current + 1
  for (let item = queue[at]; item && chosen.has(item); item = queue[at]) at += 1
  return at
}

// A queue entry is its own object, so a song queued twice is two rows with two keys. The key
// stays with the entry when it moves, which keeps focus and drag state on the right row.
const entryKeys = new WeakMap<LibraryTrack, number>()
let entryCount = 0
export function queueEntryKey(track: LibraryTrack) {
  let key = entryKeys.get(track)
  if (key === undefined) {
    entryCount += 1
    key = entryCount
    entryKeys.set(track, key)
  }
  return `${track.id}-${key}`
}

/**
 * The status lines that only say where the sound comes from or how the player woke up. The
 * footer shows them; Now Playing has the title, the source and a play button on screen already,
 * so it repeats only what is left: errors and confirmations.
 */
export const isPassiveNotice = (text: string) =>
  text === LIBRARY_NOTICE || text === RESTORED_NOTICE || text === 'Deezer account'

/** True while this exact collection owns the queue, so Play can become Pause. */
export function useCollectionPlayback(source: string) {
  const player = usePlayer()
  const active = Boolean(source) && player.source === source && Boolean(player.libraryTrack)
  return { active, playing: active && player.playing, toggle: player.toggle }
}

/**
 * Which catalog row a preview belongs to. A Spotify id is its own key, so it is never compared
 * with a Deezer track id, including when that Spotify id is only digits.
 */
export function previewIdentity(item: { id: number; spotify_id?: string }) {
  return item.spotify_id ? `spotify:${item.spotify_id}` : `deezer:${item.id}`
}

/** The same derived state for a catalog preview, which has no collection behind it. */
export function usePreviewPlayback(id: number, spotifyId = '') {
  const player = usePlayer()
  const active =
    !player.libraryTrack &&
    player.track !== null &&
    previewIdentity(player.track) === previewIdentity({ id, spotify_id: spotifyId })
  return { active, playing: active && player.playing }
}

export type PlaylistSongChange = { playlistId: string; songId?: string; index?: number }

/**
 * Adding and removing playlist songs, shared by the footer picker and the playlist page so
 * the cache writes that keep them in step cannot drift apart.
 *
 * Removal is positional, so a control must stay disabled while any change to its playlist is
 * in flight: a second click would send an index measured against the pre-change list and
 * delete the wrong song. One mutation serves every row, and its own `variables` only ever
 * describe the newest call, so in-flight playlists are counted here instead.
 */
export function usePlaylistSongs() {
  const client = useQueryClient()
  const [inFlight, setInFlight] = useState<Record<string, number>>({})
  const count = (playlistId: string, delta: number) =>
    setInFlight((counts) => ({
      ...counts,
      [playlistId]: Math.max(0, (counts[playlistId] ?? 0) + delta),
    }))
  const mutation = useMutation({
    mutationFn: ({ playlistId, songId, index }: PlaylistSongChange) =>
      api(
        `library/playlists/${encodeURIComponent(playlistId)}/songs`,
        libraryPlaylistDetailSchema,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(
            songId === undefined ? { song_index_to_remove: index } : { song_id_to_add: songId },
          ),
        },
      ),
    onMutate: (change) => count(change.playlistId, 1),
    onSettled: (_playlist, _error, change) => count(change.playlistId, -1),
    onSuccess: (playlist) => {
      client.setQueryData(['library-playlist', playlist.id], playlist)
      // The liked playlist is also read under its own key. Write both, or the thumbs up
      // re-enables against a stale list and its next click removes a different song.
      if (client.getQueryData<LibraryPlaylist>(['library-playlist-liked'])?.id === playlist.id)
        client.setQueryData(['library-playlist-liked'], playlist)
      void client.invalidateQueries({ queryKey: ['library-playlists'] })
      void client.invalidateQueries({ queryKey: ['library-playlist-liked'] })
    },
  })
  return { mutation, busy: (playlistId: string) => (inFlight[playlistId] ?? 0) > 0 }
}

export const durationText = formatMinutesSeconds

// One request per row is fine for a picker; filter the list to reach the rest.
const PICKER_ROWS = 25

/* `live-player` carries no styling of its own. It is the hook the player, playlist and popout
   specs use, and the one the seek and volume bar rules in style.css hang off. The idle footer is
   hidden on a phone where it is rendered, not here. */
const footerClassName = cx(
  'live-player fixed right-[var(--safe-right)] bottom-0 left-[calc(var(--sidebar-width)+var(--safe-left))] z-bar grid h-[76px] grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)_minmax(0,1fr)] items-center gap-[20px] border-t border-line-strong bg-raised px-[20px]',
  'max-tablet:gap-[12px] max-tablet:px-[16px]',
  // The phone's mini player is docked: a bar across the screen sitting on the tab bar, tinted with
  // the cover, where the Listening room's floats as an island. The seek line is its top edge.
  'max-phone:right-0 max-phone:bottom-[calc(var(--nav-height)+var(--safe-bottom))] max-phone:left-0 max-phone:flex max-phone:h-auto max-phone:min-h-[60px] max-phone:gap-[6px] max-phone:border-t-0 max-phone:bg-hover max-phone:py-[8px] max-phone:pr-[calc(8px+var(--safe-right))] max-phone:pl-[calc(12px+var(--safe-left))]',
)

export const songCount = (count: number) => `${count} ${count === 1 ? 'song' : 'songs'}`

export const artUrl = (track: LibraryTrack) => {
  if (!track.coverArt) return ''
  if (track.coverArt.startsWith('https://') || track.coverArt.startsWith('http://'))
    return track.coverArt
  return `/api/player/art/${encodeURIComponent(track.coverArt)}`
}

// Elements whose sound already reaches the graph's bus. A media element can be given to
// `createMediaElementSource` once only, so each is remembered for good.
const routed = new WeakSet<HTMLMediaElement>()
// The gain stage of each library element, between its source and the bus. It carries a
// ReplayGain boost past what an element's `volume` can hold.
const boosters = new WeakMap<HTMLMediaElement, GainNode>()

/**
 * Sends a library element's sound through the audio graph, where the visualizer hears it. Call it
 * from the element's `play` event, which is also what lets a suspended context resume. Each element
 * gets its own gain node, at 1 until `applyVolume` sets it, so the sound is unchanged until a boost
 * is asked for. Gapless playback has two elements that swap roles, and without both wired up the
 * stage goes flat on every other track while the music carries on. Only ever called for the library
 * pair: a preview's cross-origin audio would be silenced for good.
 */
async function routeToAnalyser(element: HTMLMediaElement) {
  if (routed.has(element)) return
  const graph = audioGraph()
  // Nothing is wired up until the context runs, since a source on a suspended context is silent.
  // The next play tries again.
  if (!(await resumeAudio()) || routed.has(element)) return
  routed.add(element)
  const booster = graph.context.createGain()
  graph.context.createMediaElementSource(element).connect(booster)
  booster.connect(graph.bus)
  boosters.set(element, booster)
}

/** The gain stage to boost through, or undefined where there is no running graph to boost in. */
const runningBooster = (element: HTMLMediaElement) => {
  const booster = boosters.get(element)
  return booster?.context.state === 'running' ? booster : undefined
}

/** How long before a track ends the next one starts loading. A shorter track loads it at once. */
export const PRELOAD_LEAD_SECONDS = 15
type NetworkRetries = {
  item: LibraryTrack | null
  count: number
  at: number
  reloading: boolean
  /** Whether the listener wants it playing once it is back. */
  resume: boolean
}
const noNetworkRetries = (): NetworkRetries => ({
  item: null,
  count: 0,
  at: 0,
  reloading: false,
  resume: false,
})
export const RECONNECTING_NOTICE = 'Lost the connection to the server. Trying again…'
export const CONNECTION_LOST_NOTICE = 'Lost the connection to the server. Press play to try again.'
/** Tracks that may fail one after another before playback stops, rather than racing the queue. */
export const MAX_FAILURES = 3
/** True once the next track should be loading: the last seconds of a track, all of a short one. */
export const preloadDue = (length: number, time: number) =>
  length > 0 && length - time <= PRELOAD_LEAD_SECONDS

export const skippedNotice = (title: string) => `Skipped ${title}, it could not be played`
export const failureLimitNotice = `Stopped after ${MAX_FAILURES} tracks in a row could not be played. Check that the music folder is mounted.`

// The prefetch key prefix of a Deezer prepare, which `loadAccount` waits on.
const ACCOUNT_PREFETCH = 'account:'
// The longest `loadAccount` waits for a prepare started ahead of time for another song. That
// prepare cannot be stopped and may be a whole download, so past this the song is asked for
// anyway: told the account is busy, rather than showing "Fetching…" for minutes. A prepare of the
// song itself is waited for longer, up to `ACCOUNT_PREPARE_TIMEOUT_MS`, since it is the download
// that song needs; a hung server is not waited on past that. Because the next Deezer song is only
// prepared in the last `ACCOUNT_PREFETCH_LEAD_SECONDS` of the playing one, a skip rarely lands on
// another song's prepare at all.
const ACCOUNT_PREFETCH_WAIT_MS = 30_000

const streamUrl = (track: LibraryTrack) =>
  track.origin === 'deezer'
    ? `/api/player/account/${encodeURIComponent(track.id)}/file`
    : `/api/player/stream/${encodeURIComponent(track.id)}`

const secondsLeft = (element: HTMLAudioElement) =>
  Number.isFinite(element.duration) ? element.duration - element.currentTime : Infinity

// Not in every browser's Navigator type. A true `saveData` is the listener asking not to spend
// data on things they have not asked for.
const dataSaverOn = () =>
  (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData === true

/** Which of the two library elements. One plays while the other holds the next track. */
type Slot = 0 | 1
type Preload = { index: number; item: LibraryTrack; slot: Slot; failed: boolean }
/**
 * A crossfade in progress. The element that is fading out keeps playing its old track after the new
 * one has taken over everywhere else; `out` and `in` are the two levels the fade holds right now,
 * and `span` is how many seconds it was set to last.
 */
type Crossfade = {
  element: HTMLAudioElement
  item: LibraryTrack
  index: number
  span: number
  out: number
  in: number
}
type SleepTimer = { choice: SleepChoice; endsAt: number }

// How often the fades are recomputed. Fine enough that a five second fade has no steps to hear.
const ENVELOPE_TICK_MS = 100
// A fading-out element with this little left is done: it is paused rather than left to its end.
const FADE_DONE_SECONDS = 0.05

export function stored(key: string, fallback: string) {
  try {
    return localStorage.getItem(key) ?? fallback
  } catch {
    return fallback
  }
}

export function remember(key: string, value: string) {
  try {
    localStorage.setItem(key, value)
  } catch {
    /* Browser storage is optional. */
  }
}

function forget(key: string) {
  try {
    localStorage.removeItem(key)
  } catch {
    /* Browser storage is optional. */
  }
}

function strings(value: unknown): string[] | null {
  if (!Array.isArray(value) || !value.every((item) => typeof item === 'string')) return null
  return value
}

/** The saved deck only belongs to the queue it was written with. */
function readDeck(queueIds: string[]): Deck | null {
  try {
    const raw: unknown = JSON.parse(stored(placeKey(DECK_KEY), ''))
    if (!raw || typeof raw !== 'object') return null
    const body = raw as { seed?: unknown; cursor?: unknown; total?: unknown; queue?: unknown }
    const queue = strings(body.queue)
    if (typeof body.seed !== 'string' || !queue) return null
    if (typeof body.cursor !== 'number' || typeof body.total !== 'number') return null
    if (!Number.isInteger(body.cursor) || !Number.isInteger(body.total)) return null
    if (body.cursor < 0 || body.total < 0) return null
    if (queue.length !== queueIds.length || queue.some((id, index) => id !== queueIds[index]))
      return null
    return { seed: body.seed, cursor: body.cursor, total: body.total }
  } catch {
    return null
  }
}

export function PlayerProvider({ children }: { children: ReactNode }) {
  // One element for previews and two for the library. Previews stream from the provider's CDN
  // without CORS headers, and the Web Audio analyser the visualizer needs would silence such media
  // for good, so only the library elements ever feed it. The library pair swap roles: one plays
  // while the other loads the next track, so a track can start the moment the last one ends.
  const previewAudio = useRef<HTMLAudioElement>(null)
  const libraryA = useRef<HTMLAudioElement>(null)
  const libraryB = useRef<HTMLAudioElement>(null)
  const activeSlot = useRef<Slot>(0)
  // What the standby element is loading, and whether that failed.
  const preload = useRef<Preload | null>(null)
  // Times the handover off the page's own timers, which a hidden tab holds to one a second. Made on
  // first use so its worker stays out of the first paint.
  const handoverClock = useRef<HandoverClock | null>(null)
  // Set while the old track is still fading out under the new one. See `Crossfade`.
  const fadingOut = useRef<Crossfade | null>(null)
  // The sleep timer, and the level its last five seconds have brought everything down to.
  const sleepRef = useRef<SleepTimer | null>(null)
  const sleepGain = useRef(1)
  // Recomputes the fades while either is running, and stops itself when neither is.
  const envelopeTimer = useRef<number | undefined>(undefined)
  const tickRef = useRef<() => void>(() => undefined)
  // Library tracks in a row that failed to load. Any track that starts playing clears it.
  const failures = useRef(0)
  // Whether the loaded track was meant to start, so a skip past a broken one on a restored queue
  // does not begin playing when the page opens.
  const wantPlay = useRef(true)
  // Set when the browser refuses to start the standby element from a script (iOS does, until an
  // element has been started by a tap). The player then loads each track into one element as before.
  const standbyBlocked = useRef(false)
  const request = useRef<AbortController | null>(null)
  const previewCurrent = useRef<MusicResult | null>(null)
  const libraryCurrent = useRef<LibraryTrack | null>(null)
  // Bumped on every library load, so a wait for more shuffle songs can tell the listener moved on.
  const libraryLoads = useRef(0)
  const queueRef = useRef<LibraryTrack[]>([])
  // Bumped when the queue or the loaded track changes. Pause and play leave it alone,
  // so a music-bot undo can survive those.
  const queueGeneration = useRef(0)
  const botUndo = useRef<{
    stamp: string
    tracks: LibraryTrack[]
    index: number
    position: number
    chosen: Set<LibraryTrack>
    source: string
    deck: Deck | null
    unshuffled: LibraryTrack[] | null
    edited: boolean
  } | null>(null)
  const [canUndoBotQueue, setCanUndoBotQueue] = useState(false)
  const indexRef = useRef(-1)
  // A library shuffle bigger than the saved queue. Null for an album, a playlist, or a short list.
  const deck = useRef<Deck | null>(null)
  const extendJob = useRef<Promise<ExtendResult> | null>(null)
  // Bumped on every queue save so an older response cannot count as the latest one.
  const queueSave = useRef(0)
  const queueWriter = useRef<QueueWriter | null>(null)
  // Fetches the songs after the playing one ahead of their turn. See `prefetchAhead`.
  const [prefetcher] = useState(() => new TrackPrefetcher())
  // The queue saves itself every 10 seconds while music plays, so a server that is down would
  // raise the same toast each time. It is said once per kind, until a save goes through again.
  // This only gates the toast; `queueTrouble` is what the page shows.
  const queueFailureShown = useRef<QueueTrouble>(null)
  // The collection that filled the queue. Edits leave it alone; `queueSource` says what it counts as.
  const sourceRef = useRef('')
  const editedRef = useRef(false)
  // The queue's order before shuffle mixed it, so turning shuffle off can put it back. Null when
  // there is none to go back to: shuffle is off, a Tracks shuffle (the server chose the order),
  // or a queue restored after a reload.
  const unshuffledOrder = useRef<LibraryTrack[] | null>(null)
  // Entries the listener queued by hand, which play straight after the playing one. Each entry is
  // its own copy of the song, so the set can tell a song queued twice apart.
  const chosen = useRef(new Set<LibraryTrack>())
  // The same entries for good: `chosen` forgets one when it plays, this remembers it was not the
  // collection's own song, so the source can follow the playing track.
  const added = useRef(new WeakSet<LibraryTrack>())
  const mode = useRef<'preview' | 'library'>('preview')
  const slots = () => [libraryA.current, libraryB.current] as const
  const library = () => slots()[activeSlot.current]
  const accountRequest = useRef<AbortController | null>(null)
  const resumeQueue = useRef(false)
  const previewAutoplay = useRef(true)
  const [fetchingId, setFetchingId] = useState<number | null>(null)
  const diagnostics = useQuery({
    queryKey: ['diagnostics'],
    queryFn: ({ signal }) => api('diagnostics', diagnosticsSchema, { signal }),
    staleTime: DIAGNOSTICS_STALE_MS,
  })
  const listen = diagnostics.data?.deezer_listen
  const listenRef = useRef(listen)
  listenRef.current = listen
  const cookieMark = useRef<string | undefined>(undefined)
  useEffect(() => {
    const next = listen ? (listen.mark ?? '') : undefined
    const previous = cookieMark.current
    if (next !== undefined) cookieMark.current = next
    const replaced =
      libraryCurrent.current?.origin === 'deezer' && accountCookieReplaced(previous, next)
    if (!accountStreamStopped(libraryCurrent.current?.origin, listen?.ready) && !replaced) return
    accountRequest.current?.abort()
    setFetchingId(null)
    const element = library()
    element?.pause()
    element?.removeAttribute('src')
    element?.load()
    endNetworkRetries()
    libraryCurrent.current = null
    setLibraryTrack(null)
    setPlaying(false)
    setReady(false)
    setNotice(listen?.detail || 'Choose a track to start listening.')
  }, [listen?.ready, listen?.detail, listen?.mark])
  const standby = () => slots()[activeSlot.current === 0 ? 1 : 0]
  const current = () => (mode.current === 'library' ? library() : previewAudio.current)
  const elements = () => [previewAudio.current, libraryA.current, libraryB.current]

  // Marks which element is which, for the e2e specs and for anyone inspecting the page.
  function activate(slot: Slot) {
    activeSlot.current = slot
    slots().forEach((element, at) => {
      if (element) element.dataset.role = at === slot ? 'active' : 'standby'
    })
  }

  // What an element's `volume` should be: the person's setting times the ReplayGain of the track it
  // holds, so the slider keeps reading what they set. The standby element is levelled for the
  // track it has preloaded. Null is "leave it": a standby element with nothing loaded may be the
  // one finishing its last moments, and changing its volume then would be heard.
  //
  // `gain` is the part of a ReplayGain boost an element's volume cannot hold, for a library element
  // that has been wired up (see `boosters`). It is 1 everywhere else: a preview, and any element
  // while there is no running graph.
  function outputLevel(element: HTMLAudioElement | null): { volume: number; gain: number } | null {
    const { volume: set, shuffle: shuffled, replay } = levelling.current
    const base = Number.isFinite(set) ? Math.max(0, Math.min(1, set)) : DEFAULT_VOLUME
    if (!element) return { volume: base, gain: 1 }
    if (element === previewAudio.current) return { volume: base * sleepGain.current, gain: 1 }
    const slot: Slot = element === libraryA.current ? 0 : 1
    let target: { item: LibraryTrack | null; index: number } | null = null
    const fading = fadingOut.current
    if (fading && element === fading.element) {
      // Still playing the track that was handed over from, though the slot now counts as standby.
      target = fading
    } else if (slot === activeSlot.current) {
      target = { item: libraryCurrent.current, index: indexRef.current }
    } else if (preload.current?.slot === slot) {
      target = preload.current
    }
    if (!target) return null
    const faded = base * envelope(element)
    if (!target.item) return { volume: faded, gain: 1 }
    const inOrder = playsAlbumInOrder(queueRef.current, target.index, shuffled)
    const multiplier = replayGainMultiplier(
      target.item.replayGain,
      replay.mode,
      inOrder,
      replay.preampDb,
    )
    // The multiplier is already held to 1 / peak, so a boost through the gain stage cannot clip. A
    // track with no peak tag has no such bound and is not boosted.
    const boostable =
      runningBooster(element) !== undefined &&
      replayGainHasPeak(target.item.replayGain, replay.mode, inOrder)
    return splitLevel(faded, multiplier, boostable)
  }

  // What the sleep timer's fade and a crossfade take off an element's level, on top of the person's
  // volume and the ReplayGain. 1 leaves it alone.
  function envelope(element: HTMLAudioElement): number {
    const fading = fadingOut.current
    let crossfade = 1
    if (fading) {
      if (element === fading.element) crossfade = fading.out
      else if (element === library()) crossfade = fading.in
    }
    return sleepGain.current * crossfade
  }

  function applyVolume() {
    for (const element of elements()) {
      if (!element) continue
      const level = outputLevel(element)
      if (level !== null) {
        element.volume = level.volume
        const booster = boosters.get(element)
        if (booster) booster.gain.value = level.gain
      }
      element.muted = levelling.current.muted
    }
  }

  const previewStage = useRef(0)
  const pendingSeek = useRef(0)
  // Reloads of the playing track after a dropped connection, where it last dropped, whether a
  // reload is still waiting for its metadata, and whether the listener wants it playing. Kept until
  // it plays NETWORK_RECOVERED_SECONDS past that point, or another track loads; `item` is null then.
  // Each retry writes a new object, so a wait can tell a newer reload has taken over from it.
  // `reloading` and `resume` are changed in place.
  const networkRetries = useRef(noNetworkRetries())
  // The wait before the next reload. Each wait also checks it still owns the element, so this is
  // cleared to stop a wait that has nothing left to do, not to keep a stale one from acting.
  const retryTimer = useRef<number | undefined>(undefined)
  // Whether "now playing" has gone out for the loaded library track. A reload after a dropped
  // connection plays it again, and that is not a new listen.
  const announced = useRef(false)
  const lastSavedSecond = useRef(-1)
  // Whether the loaded library track has been written to the history yet.
  const recorded = useRef(false)
  const historyRef = useRef<readonly HistoryEntry[]>(readHistory())
  const footerRef = useRef<HTMLElement>(null)
  const [track, setTrack] = useState<MusicResult | null>(null)
  const [libraryTrack, setLibraryTrack] = useState<LibraryTrack | null>(null)
  const [queue, setQueue] = useState<LibraryTrack[]>([])
  const [history, setHistory] = useState(historyRef.current)
  const [source, setSource] = useState('')
  const [edited, setEdited] = useState(false)
  const [currentIndex, setCurrentIndex] = useState(-1)
  const [playing, setPlaying] = useState(false)
  const [reconnecting, setReconnecting] = useState(false)
  const [position, setPosition] = useState(0)
  const [length, setLength] = useState(PREVIEW_SECONDS)
  const [ready, setReady] = useState(false)
  const [volume, setVolume] = useState(() =>
    Number(stored('musimo.player-volume', String(DEFAULT_VOLUME))),
  )
  const [muted, setMuted] = useState(false)
  const [shuffle, setShuffle] = useState(() => stored('musimo.player-shuffle', 'false') === 'true')
  const [repeat, setRepeat] = useState<RepeatMode>(() => {
    const value = stored('musimo.player-repeat', 'off')
    return value === 'all' || value === 'one' ? value : 'off'
  })
  const [notice, setNoticeText] = useState('Choose a track to start listening.')
  // Kept apart from `notice`: the next song or a reconnect replaces that line, and the strip must
  // not go with it while saves are still failing.
  const [queueTrouble, setQueueTrouble] = useState<QueueTrouble>(null)
  // A Retry in flight. The ref is what stops a second press in the same tick, before the state
  // has redrawn the button as disabled.
  const [queueSaving, setQueueSaving] = useState(false)
  const retrying = useRef(false)
  const toast = useToast()
  // The toasts still up, by text, so a message that comes again replaces itself rather than stacking.
  const toasts = useRef(new Map<string, () => void>())
  /**
   * Sets the line Now Playing reads and, when given a tone, also shows it as a toast: the footer
   * has no room for a line of its own. Passive status ("Your music library") has no tone.
   */
  const setNotice = useCallback(
    (text: string, tone?: ToastTone, action?: ToastAction) => {
      setNoticeText(text)
      if (!tone) return
      toasts.current.get(text)?.()
      if (toasts.current.size > TOAST_DEDUPE_CAP) toasts.current.clear()
      toasts.current.set(text, toast.show({ tone, text, action }))
    },
    [toast],
  )
  const replaySettings = useReplayGainSettings()
  const crossfadeSeconds = useCrossfadeSeconds()
  // What the timer was set to, and for a minutes timer the whole seconds it has left. The running
  // timer itself is `sleepRef`; these two exist to redraw the control.
  const [sleepChoice, setSleepChoice] = useState<SleepChoice | null>(null)
  const [sleepLeft, setSleepLeft] = useState(0)
  // What the volume needs, kept where the functions below (some run from timers and one-off
  // effects) read the latest of it rather than the render they were made in.
  const levelling = useRef({ volume, muted, shuffle, replay: replaySettings })
  levelling.current = { volume, muted, shuffle, replay: replaySettings }
  const [playlistSearch, setPlaylistSearch] = useState('')
  const [newPlaylistName, setNewPlaylistName] = useState('')
  const [pickerOpen, setPickerOpen] = useState(false)
  const [expandedPlaylist, setExpandedPlaylist] = useState('')
  const [previewStates, setPreviewStates] = useState<Map<string, PreviewState>>(new Map())
  const playlistDialog = useRef<HTMLDialogElement>(null)
  const queryClient = useQueryClient()

  const isLibraryTrack = Boolean(libraryTrack)
  const likedPlaylist = useQuery({
    queryKey: ['library-playlist-liked'],
    queryFn: ({ signal }) =>
      api('library/playlists/liked', libraryPlaylistDetailSchema, { signal }),
    enabled: isLibraryTrack,
  })
  const allPlaylists = useQuery({
    queryKey: ['library-playlists'],
    queryFn: ({ signal }) => api('library/playlists', libraryPlaylistsSchema, { signal }),
    enabled: isLibraryTrack,
  })
  const playlistSearchTerms = playlistSearch.trim().toLocaleLowerCase()
  // The list response carries the liked id, so the thumbs-up playlist never flashes into the
  // picker while its own query is still loading.
  const likedId = allPlaylists.data?.liked_id || likedPlaylist.data?.id
  const matchingPlaylists = (allPlaylists.data?.items ?? [])
    .filter((playlist) => playlist.id !== likedId)
    .filter((playlist) =>
      playlistSearchTerms ? playlist.name.toLocaleLowerCase().includes(playlistSearchTerms) : true,
    )
  const availablePlaylists = matchingPlaylists.slice(0, PICKER_ROWS)
  // Membership decides whether a row offers Add or Remove, so the picker needs each
  // playlist's songs. Only the rows actually on show are fetched, and only while the
  // picker is open. They share the playlist page's cache key, so a change here shows
  // there without a reload.
  const playlistDetails = useQueries({
    queries: availablePlaylists.map((playlist) => ({
      queryKey: ['library-playlist', playlist.id],
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        api(`library/playlists/${encodeURIComponent(playlist.id)}`, libraryPlaylistDetailSchema, {
          signal,
        }),
      enabled: pickerOpen,
    })),
  })
  const songsByPlaylist = new Map(
    playlistDetails.flatMap((result) =>
      result.data ? [[result.data.id, result.data.entry] as const] : [],
    ),
  )
  const failedPlaylists = new Set(
    availablePlaylists.flatMap((playlist, at) =>
      playlistDetails[at]?.isError ? [playlist.id] : [],
    ),
  )
  const likedIndex = isLibraryTrack
    ? (likedPlaylist.data?.entry ?? []).findIndex((item) => item.id === libraryTrack?.id)
    : -1
  const isLiked = likedIndex >= 0
  const playlistSongs = usePlaylistSongs()
  const createPlaylist = useMutation({
    mutationFn: (name: string) =>
      api('library/playlists', libraryPlaylistDetailSchema, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name,
          song_ids: libraryTrack ? [libraryTrack.id] : [],
        }),
      }),
    onSuccess: (playlist) => {
      void queryClient.invalidateQueries({ queryKey: ['library-playlists'] })
      if (playlist.id) setNotice(`Created playlist ${playlist.name}.`, 'good')
      setNewPlaylistName('')
      closePlaylistDialog()
    },
  })

  function previewRequest(item: MusicResult, fallback: boolean) {
    // A Spotify row has no Deezer id. Its missing clip uses the iTunes match, not /preview/0.
    if (item.spotify_id) {
      const params = new URLSearchParams({
        artist: item.artist,
        title: item.title,
        duration: String(item.duration),
      })
      return `preview-match?${params}`
    }
    return `preview/${item.id}?fallback=${fallback}`
  }

  async function loadPreview(item: MusicResult, fallback: boolean, autoplay = true) {
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    previewAutoplay.current = autoplay
    const identity = previewIdentity(item)
    setNotice('Finding preview…')
    setPreviewStates((prev) => new Map(prev).set(identity, 'finding'))
    try {
      const clip = await api(previewRequest(item, fallback), previewSchema, {
        signal: controller.signal,
      })
      if (
        controller.signal.aborted ||
        !previewCurrent.current ||
        previewIdentity(previewCurrent.current) !== identity
      )
        return
      if (!clip.url) {
        setNotice('No preview available for this track.', 'warn')
        setPreviewStates((prev) => new Map(prev).set(identity, 'none'))
        continueAfterPreview(true)
        return
      }
      setNotice(`${clip.source} preview`)
      setPreviewStates((prev) => new Map(prev).set(identity, 'ready'))
      startAudio(clip.url, autoplay)
    } catch (error) {
      if (!controller.signal.aborted) {
        setNotice(error instanceof Error ? error.message : 'Preview unavailable', 'danger')
        continueAfterPreview(true)
      }
    }
  }

  // An account song in a queue fell through to a clip. A clip that plays through moves on.
  // One that never starts moves on too, and a run of those stops instead of walking the queue.
  function continueAfterPreview(failed: boolean) {
    if (!resumeQueue.current) return
    resumeQueue.current = false
    mode.current = 'library'
    if (!failed) {
      failures.current = 0
      next(true)
      return
    }
    failures.current += 1
    if (failures.current >= MAX_FAILURES) {
      failures.current = 0
      setPlaying(false)
      setNotice(failureLimitNotice, 'danger')
      return
    }
    next(wantPlay.current)
  }

  function startAudio(url: string, autoplay = true) {
    const element = current()
    if (!element) return
    element.src = url
    setReady(false)
    if (!autoplay) return
    element.play().catch((error: unknown) => {
      // Only a refusal to start is the listener's to act on. A source that would not load rejects
      // too, after its error event has already skipped the song and said so, and a newer load
      // aborts the old one's play; saying "press play" over either would bury the real message.
      if (element.src !== new URL(url, location.href).href) return
      if (error instanceof DOMException && error.name !== 'NotAllowedError') return
      setNotice('Press play when you are ready.', 'info')
    })
  }

  // Retry saves the queue as it is now, not as it was when the failure happened.
  // With nothing loaded there is no queue for Retry to send, so the toast goes without it.
  // Every failed save comes here, the timed ones, the edits' and the writer's own, and the toast
  // is raised once until a save goes through: a server that is down fails them all, and a toast
  // that came back after each one would never leave. Up next's strip keeps saying it meanwhile.
  // Only a toast with Retry closes the gate: one without it (nothing loaded) offers nothing to
  // act on, so it must not hide the one that does once a song is loaded.
  function queueSaveFailed() {
    setQueueTrouble('failed')
    if (queueFailureShown.current === 'failed') return
    const canRetry = libraryCurrent.current !== null
    if (canRetry) queueFailureShown.current = 'failed'
    setNotice(
      QUEUE_SAVE_FAILED,
      'warn',
      canRetry ? { label: 'Retry', run: retryQueueSave } : undefined,
    )
  }

  // `announce` is for an edit the listener just made: it is the one save whose failure they need
  // to hear about, since the queue on screen would then differ from the one that restores.
  function writer(): QueueWriter {
    queueWriter.current ??= new QueueWriter((replaced) => {
      if (!replaced) {
        queueSaveFailed()
        return
      }
      setQueueTrouble('replaced')
      if (queueFailureShown.current === 'replaced') return
      queueFailureShown.current = 'replaced'
      setNotice(QUEUE_REPLACED, 'warn')
    })

    return queueWriter.current
  }

  function persistQueue(body: string, begun?: QueueSave): Promise<Response | null> {
    return writer()
      .save(body, begun)
      .then((response) => {
        if (response?.ok) clearQueueTrouble()
        return response
      })
  }

  // Any save that lands, a timed one or Retry, means the queue is stored. The strip, the toast and
  // the line must stop saying otherwise, or the page reads "not saved" over a saved queue.
  function clearQueueTrouble() {
    queueFailureShown.current = null
    setQueueTrouble(null)
    const libraryLabel =
      libraryCurrent.current?.origin === 'deezer' ? 'Deezer account' : LIBRARY_NOTICE
    setNoticeText((now) =>
      now === QUEUE_SAVE_FAILED || now === QUEUE_REPLACED ? libraryLabel : now,
    )
    for (const text of [QUEUE_SAVE_FAILED, QUEUE_REPLACED]) {
      toasts.current.get(text)?.()
      toasts.current.delete(text)
    }
  }

  function saveQueue(announce = false): Promise<boolean> {
    if (mode.current !== 'library' || !libraryCurrent.current) return Promise.resolve(false)
    const generation = ++queueSave.current
    // Fixed before the account-tracks wait. A switch can reset the writer while that
    // request is still out, and this snapshot must not be written onto the next name.
    const begun = writer().begin()
    const ids = queueRef.current.map((item) => item.id)
    const remembered = queueRef.current.flatMap((item) =>
      item.origin === 'deezer' && item.deezerId
        ? [
            {
              id: item.deezerId,
              title: item.title,
              artist: item.artist,
              album: item.album,
              duration: item.duration,
              art: item.coverArt ?? '',
            },
          ]
        : [],
    )
    const deckAtSave = deck.current
    // Until a load's seek lands the element sits at 0, and a reload that failed stays there.
    const at = pendingSeek.current || (library()?.currentTime ?? 0)
    const body = JSON.stringify({
      ids,
      current: libraryCurrent.current.id,
      position: Math.round(at * SECOND_MS),
    })
    const write = () => persistQueue(body, begun)
    // The writer reports its own failures, timed or not. This request is not the writer's, so its
    // failure is raised here, on a timed save too: without it the queue would stay unsaved silently.
    let rememberFailed = false
    const ready = remembered.length
      ? fetch(
          '/api/player/account/tracks',
          withListener({
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ tracks: remembered }),
          }),
        )
          .then((response) => {
            // A queue of dz- ids is dropped on restore when these rows were never saved.
            if (!response.ok) throw new Error('The queue could not be saved.')
          })
          .catch((error: unknown) => {
            rememberFailed = true
            throw error
          })
      : Promise.resolve()
    return ready
      .then(write)
      .then((response) => {
        if (!response) return false
        if (generation !== queueSave.current) return false
        if (!response.ok) {
          if (announce && response.status !== HTTP_CONFLICT) queueSaveFailed()
          return false
        }
        // The deck fingerprint has to match the queue that was actually stored.
        if (deckAtSave && deck.current === deckAtSave) writeDeck(deckAtSave, ids)
        return true
      })
      .catch(() => {
        if (generation === queueSave.current && (announce || rememberFailed)) queueSaveFailed()
        return false
      })
  }

  // What was queued by hand is not in the saved queue, which holds ids only. Keep it beside the
  // fingerprint of the queue it belongs to, and let the restore check that the two still match.
  function saveChosen() {
    const saved = encodeChosen(queueRef.current, chosen.current)
    if (saved) remember(placeKey(CHOSEN_KEY), saved)
    else forget(placeKey(CHOSEN_KEY))
  }

  // Tells the rest of the app which collection the queue counts as coming from right now. It
  // depends on the playing track, so it runs whenever that changes and whenever an edit lands.
  function publishSource() {
    const playing = libraryCurrent.current
    setSource(
      queueSource(
        sourceRef.current,
        editedRef.current,
        playing !== null && added.current.has(playing),
      ),
    )
  }

  function scrobble(submission: boolean) {
    const item = libraryCurrent.current
    // An account listen is not a library play.
    if (!item || item.origin === 'deezer') return
    void fetch(
      '/api/player/scrobble',
      withListener({
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: item.id, submission }),
      }),
    )
  }

  // Called once a track has been heard: past HISTORY_LISTEN_SECONDS, or through to its end when it
  // is shorter than that. Once per load, so timeupdate can call it freely.
  function recordPlay() {
    const item = libraryCurrent.current
    if (!item || recorded.current) return
    recorded.current = true
    const next = addToHistory(historyRef.current, item, Date.now())
    if (next === historyRef.current) return
    historyRef.current = next
    setHistory(next)
    writeHistory(next)
  }

  function clearHistory() {
    historyRef.current = []
    setHistory([])
    writeHistory([])
  }

  // The browser's Media Session shows a position for the lock screen and media keys. A browser
  // that rejects the numbers keeps the last it had, which is fine for a hint.
  function publishPosition(element: HTMLAudioElement) {
    if (!('mediaSession' in navigator) || !Number.isFinite(element.duration)) return
    try {
      navigator.mediaSession.setPositionState({
        duration: element.duration,
        position: Math.min(element.currentTime, element.duration),
        playbackRate: element.playbackRate,
      })
    } catch {
      /* A hint only. */
    }
  }

  // Which queue index plays after the playing one, or -1 at the end of the queue. Shuffle has
  // already put the queue in its random order, so this is always the next row.
  function nextIndex() {
    const queue = queueRef.current
    const index = indexRef.current + 1
    if (index < queue.length) return index
    // Songs still waiting must not wrap around the window that happens to be loaded.
    if (deck.current && stillWaiting(deck.current) > 0) return -1
    if (repeat === 'all') return 0
    return -1
  }

  // Forgets what the standby element was loading and stops it downloading. Anything that changes
  // what plays next (an edit, shuffle, repeat) calls this; the next timeupdate loads the new pick.
  function discardPreload() {
    cancelHandover()
    if (!preload.current) return
    preload.current = null
    const element = standby()
    element?.removeAttribute('src')
    element?.load()
  }

  // Runs on the playing element's timeupdate. Once the end is close, decides what plays next and
  // loads it into the standby element. That decision is kept, because the handover has to play
  // the song that was loaded.
  function ensurePreload(active: HTMLAudioElement) {
    const item = libraryCurrent.current
    const element = standby()
    if (!item || !element || standbyBlocked.current) return
    const length = Number.isFinite(active.duration) ? active.duration : item.duration || 0
    if (!preloadDue(length, active.currentTime)) return
    const held = preload.current
    if (held && held.item === queueRef.current[held.index]) return
    // A crossfade is still playing its old track out of this element. A track too short to have
    // finished the overlap yet asks for its successor early, and must not cut that off.
    if (fadingOut.current?.element === element) return
    void extendDeck()
    discardPreload()
    // Repeat one plays the same song again, and loading it early makes that gapless too.
    const index = repeat === 'one' ? indexRef.current : nextIndex()
    const upcoming = queueRef.current[index]
    if (!upcoming || upcoming.origin === 'deezer') return
    const slot: Slot = activeSlot.current === 0 ? 1 : 0
    preload.current = { index, item: upcoming, slot, failed: false }
    // A metered connection gets the metadata only. The song then starts as it always did.
    element.preload = dataSaverOn() ? 'metadata' : 'auto'
    element.src = streamUrl(upcoming)
    applyVolume()
    // Ready well before the last second, when the handover is armed.
    handoverClock.current ??= createHandoverClock()
    handoverClock.current.warm()
  }

  function cancelHandover() {
    handoverClock.current?.cancel()
  }

  // Runs on the playing element's timeupdate. A few seconds in, fetches the next songs ahead of
  // their turn: the start of a library song into the browser cache, which the standby element's
  // first range request then reads from, and a Deezer song (the very next one only, since it holds
  // the account) prepared on the server, but only in the last `ACCOUNT_PREFETCH_LEAD_SECONDS` of
  // the playing song. A queue edit changes the list on the next timeupdate; a new song empties it
  // at once, in `loadLibrary`.
  function prefetchAhead(seconds: number, length: number) {
    if (seconds < PREFETCH_AFTER_SECONDS || dataSaverOn()) return
    prefetcher.want(prefetchTasks(accountPrepareDue(length, seconds)))
  }

  function prefetchTasks(accountDue: boolean): PrefetchTask[] {
    const queue = queueRef.current
    // Repeat one plays the same song, already loaded.
    if (repeat === 'one') return []
    // Songs still waiting in a library shuffle come before any wrap to the start.
    const wrap = repeat === 'all' && !(deck.current && stillWaiting(deck.current) > 0)
    const indexes = upcomingIndexes(queue.length, indexRef.current, PREFETCH_AHEAD, wrap)
    const playing = libraryCurrent.current
    const playingUrl = playing ? streamUrl(playing) : ''
    // The standby element is already loading this one; a second fetch would only race it.
    const standbyItem = preload.current?.item
    const standbyUrl = standbyItem ? streamUrl(standbyItem) : ''
    return indexes.flatMap((index, step): PrefetchTask[] => {
      const item = queue[index]
      if (!item) return []
      if (item.origin !== 'deezer') {
        const url = streamUrl(item)
        // A later copy of the playing song is already being read by the element itself.
        if (url === playingUrl || url === standbyUrl) return []
        return [{ key: url, abortable: true, run: (signal) => fetchIntoCache(url, signal) }]
      }
      // Not yet near the end: a prepare can't be stopped, so it would make a skip wait behind it.
      if (step > 0 || !item.deezerId || !accountDue) return []
      return [
        {
          key: `${ACCOUNT_PREFETCH}${item.id}`,
          abortable: false,
          run: () => prepareAccountTrack(item),
        },
      ]
    })
  }

  // The same request `loadAccount` makes. Its answer is not used: a song the server prepared is
  // answered at once when its turn comes.
  // It has a deadline, so a hung server does not keep the task, and the song waiting on it, forever.
  async function prepareAccountTrack(item: LibraryTrack) {
    const response = await fetch(
      `/api/player/account/${encodeURIComponent(item.id)}`,
      withListener({
        signal: AbortSignal.timeout(ACCOUNT_PREPARE_TIMEOUT_MS),
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: item.title,
          artist: item.artist,
          album: item.album,
          duration: item.duration,
          art: item.coverArt ?? '',
        }),
      }),
    )
    if (!response.ok) throw new Error(`Prepare failed with ${response.status}`)
  }

  // Starts the standby element just before the playing one ends. The wait is kept by a worker, so a
  // hidden tab, which holds page timers to one a second, does not push it late. It is worked out
  // afresh from the element's own position on every timeupdate, and also on seek, play and rate
  // change, so each of those replaces the wait before it; a pause, a load or a discard cancels it.
  function scheduleHandover(active: HTMLAudioElement) {
    cancelHandover()
    const item = libraryCurrent.current
    const held = preload.current
    if (!item || !held || held.failed || active.paused) return
    if (!lengthsAgree(active.duration, item.duration)) return
    const delay = handoverDelay(secondsLeft(active), active.playbackRate)
    if (delay === null) return
    handoverClock.current ??= createHandoverClock()
    handoverClock.current.arm(delay, () => {
      // Checked again now: the wait belongs to the track and element it was made for, and to a
      // position still inside the last second.
      if (libraryCurrent.current !== item || library() !== active || active.paused) return
      if (secondsLeft(active) > HANDOVER_WINDOW_SECONDS) return
      finishTrack(active)
    })
  }

  // Starts the overlap when the playing track is within the listener's crossfade of its end and the
  // next one has loaded enough to play. Called on every timeupdate. The new track takes over at once,
  // everywhere (queue, scrobble, Media Session, seek bar), which is what `finishTrack` does; the old
  // one is left playing, quieter each tick, until the fade is done. If the next track is not ready
  // in time this never fires, and the ordinary handover does the job.
  function maybeCrossfade(active: HTMLAudioElement) {
    const item = libraryCurrent.current
    const held = preload.current
    const incoming = standby()
    if (!item || !held || held.failed || !incoming || active.paused || fadingOut.current) return
    if (held.item !== queueRef.current[held.index]) return
    if (incoming.readyState < HTMLMediaElement.HAVE_FUTURE_DATA) return
    // A sleep timer ending after this track means there is nothing to overlap into.
    if (sleepEndsAfterTrack()) return
    const span = crossfadeSpan({
      seconds: crossfadeSeconds,
      repeat,
      current: item,
      currentIndex: indexRef.current,
      upcoming: held.item,
      upcomingIndex: held.index,
      length: active.duration,
      left: secondsLeft(active),
    })
    if (span <= 0) return
    fadingOut.current = { element: active, item, index: indexRef.current, span, out: 1, in: 0 }
    finishTrack(active)
    ensureTicking()
  }

  // Ends the overlap: the old track's element stops and the new one goes to full level.
  function endCrossfade() {
    const fading = fadingOut.current
    if (!fading) return
    fadingOut.current = null
    fading.element.pause()
    applyVolume()
  }

  // A track has played to its end, or is about to. Its listen is reported and the next one starts,
  // unless a sleep timer ends here.
  function finishTrack(finished: HTMLAudioElement) {
    cancelHandover()
    // A track shorter than the listening threshold never reaches it, so its end counts. A
    // longer one that was scrubbed to its end without playing does not.
    if (finished.duration <= HISTORY_LISTEN_SECONDS) recordPlay()
    scrobble(true)
    if (sleepEndsAfterTrack()) {
      sleepAtTrackEnd(finished)
      return
    }
    if (repeat === 'one') loadLibrary(indexRef.current)
    else next()
  }

  // Whether a track or queue sleep timer ends when the playing track does.
  function sleepEndsAfterTrack() {
    const kind = sleepRef.current?.choice.kind
    if (kind === 'track') return true
    return kind === 'queue' && indexRef.current >= queueRef.current.length - 1
  }

  // The playing track ran out under a sleep timer. It has been reported like any finished track;
  // playback pauses, and the track that would have followed is loaded ready, so pressing play
  // carries on from there rather than replaying what the listener fell asleep to.
  function sleepAtTrackEnd(finished: HTMLAudioElement) {
    finished.pause()
    cancelHandover()
    if (repeat === 'one') loadLibrary(indexRef.current, false)
    else next(false)
    clearSleep()
    setNotice(SLEEP_ENDED_NOTICE, 'info')
    saveQueue()
  }

  // A minutes timer ran out, possibly in the middle of a track or a crossfade.
  function sleepPause() {
    cancelHandover()
    fadingOut.current?.element.pause()
    fadingOut.current = null
    for (const element of elements()) element?.pause()
    clearSleep()
    setNotice(SLEEP_ENDED_NOTICE, 'info')
  }

  // Forgets the timer and puts the level back. Whatever ends a timer calls this after it has paused,
  // so the level only comes back once nothing is playing.
  function clearSleep() {
    sleepRef.current = null
    sleepGain.current = 1
    setSleepChoice(null)
    applyVolume()
  }

  function startSleep(choice: SleepChoice | null) {
    if (!choice) {
      clearSleep()
      setNotice(SLEEP_CANCELLED_NOTICE, 'info')
      return
    }
    sleepGain.current = 1
    // The clock is the wall clock, so pausing does not stop a minutes timer.
    const endsAt = choice.kind === 'minutes' ? Date.now() + choice.minutes * MINUTE_MS : 0
    sleepRef.current = { choice, endsAt }
    setSleepChoice(choice)
    setSleepLeft(choice.kind === 'minutes' ? choice.minutes * SECONDS_PER_MINUTE : 0)
    setNotice(`Sleep timer set for ${sleepChoiceLabel(choice)}.`, 'info')
    ensureTicking()
  }

  // Seconds until the timer's fade should reach silence. Infinity while the timer is not in its last
  // stretch, which the fade reads as full level.
  function sleepSecondsLeft(timer: SleepTimer): number {
    if (timer.choice.kind === 'minutes') return (timer.endsAt - Date.now()) / SECOND_MS
    const playing = mode.current === 'library' ? library() : null
    if (!playing) return Infinity
    if (timer.choice.kind === 'queue' && indexRef.current < queueRef.current.length - 1)
      return Infinity
    return secondsLeft(playing)
  }

  function ensureTicking() {
    if (envelopeTimer.current !== undefined) return
    envelopeTimer.current = window.setInterval(() => tickRef.current(), ENVELOPE_TICK_MS)
  }

  // One step of the sleep fade and the crossfade. It reads refs only, because the interval that
  // calls it outlives the render it was made in.
  function tickEnvelope() {
    const timer = sleepRef.current
    if (timer) {
      const left = sleepSecondsLeft(timer)
      if (timer.choice.kind === 'minutes') {
        if (left <= 0) {
          sleepPause()
          return
        }
        setSleepLeft(Math.ceil(left))
      }
      sleepGain.current = rampDown(left, SLEEP_FADE_SECONDS)
    }
    const fading = fadingOut.current
    if (fading) {
      const left = secondsLeft(fading.element)
      if (fading.element.paused || left <= FADE_DONE_SECONDS) endCrossfade()
      else {
        const progress = 1 - left / fading.span
        fading.out = fadeOutGain(progress)
        fading.in = fadeInGain(progress)
      }
    }
    applyVolume()
    if (!sleepRef.current && !fadingOut.current) {
      window.clearInterval(envelopeTimer.current)
      envelopeTimer.current = undefined
    }
  }

  // A library track would not load or play. Skips to the next and says which, until too many in a
  // row have failed, which more likely means the music folder is out of reach than that every song is bad.
  function skipUnplayable() {
    const failed = libraryCurrent.current
    if (!failed) return
    failures.current += 1
    if (failures.current >= MAX_FAILURES) {
      failures.current = 0
      setNotice(failureLimitNotice, 'danger')
      return
    }
    next(wantPlay.current)
    setNotice(skippedNotice(failed.title), 'warn')
  }

  // The connection to the server dropped under the playing track: a busy or restarting server, or
  // a network change. That is not a broken song, so it is loaded again from where it stopped, after
  // a short wait, rather than skipped. A song that will not load at all fails with another code.
  // True when the error was handled here; false leaves it to `skipUnplayable`.
  function retryAfterNetworkError(element: HTMLAudioElement): boolean {
    const item = libraryCurrent.current
    if (!item) return false
    const last = networkRetries.current.item === item ? networkRetries.current : null
    // A server still down when the reload goes out refuses it, and Chromium reports that as a
    // source it cannot play rather than a dropped connection. The song played a moment ago, so it
    // is the same outage, and the reload is tried again.
    const reloadFailed = last?.reloading === true
    if (element.error?.code !== MediaError.MEDIA_ERR_NETWORK && !reloadFailed) return false
    // A failed reload has nothing loaded, so it goes back to where the drop was.
    const playedTo = Number.isFinite(element.currentTime) ? element.currentTime : 0
    const at = reloadFailed ? last.at : playedTo
    // An error does not pause the element, so a first drop asks the element. A failed reload has
    // already had its play cut short, and play and pause since are kept on the record.
    const resume = last ? last.resume : !element.paused
    const tries = last?.count ?? 0
    if (tries >= NETWORK_RETRIES) {
      // The song stays, playing or paused. A server restart outlasts the reloads, so the next
      // songs would fail at once too and stop the queue blaming the music folder. Play loads it
      // again, in `toggle`.
      networkRetries.current = { item, count: tries, at, reloading: false, resume: false }
      setReconnecting(false)
      if (!element.paused) element.pause()
      setNotice(CONNECTION_LOST_NOTICE, 'warn', { label: 'Play', run: () => toggleRef.current() })
      return true
    }
    const retry = { item, count: tries + 1, at, reloading: false, resume }
    networkRetries.current = retry
    const loads = libraryLoads.current
    setNotice(RECONNECTING_NOTICE)
    setReconnecting(resume)
    window.clearTimeout(retryTimer.current)
    retryTimer.current = window.setTimeout(
      () => {
        retryTimer.current = undefined
        // Anything loaded since, or a close, owns the element now. So does a press of play during
        // the wait, which reloads it at once.
        if (libraryLoads.current !== loads || libraryCurrent.current !== item) return
        if (library() !== element || networkRetries.current !== retry) return
        // Asked now rather than at the error, so a pause during the wait wins: a press, a media
        // key, or headphones coming out.
        reloadAt(element, at, retry.resume)
      },
      NETWORK_RETRY_DELAY_MS * (tries + 1),
    )

    return true
  }

  // Forgets a dropped connection: another song or a close took over, or the song held.
  function endNetworkRetries() {
    window.clearTimeout(retryTimer.current)
    retryTimer.current = undefined
    networkRetries.current = noNetworkRetries()
    setReconnecting(false)
    // Its Play would act on whatever is loaded now.
    toasts.current.get(CONNECTION_LOST_NOTICE)?.()
    toasts.current.delete(CONNECTION_LOST_NOTICE)
  }

  // Loads the library element's track again and seeks to `at` once its metadata is in.
  function reloadAt(element: HTMLAudioElement, at: number, resume: boolean) {
    networkRetries.current.reloading = true
    pendingSeek.current = at
    // Setting the same address again starts a fresh load, which clears the error.
    const src = element.src
    element.src = src
    if (!resume) return
    element.play().catch(() => {
      // A failed load says so through its own error event, which comes back here.
    })
  }

  async function loadAccount(item: LibraryTrack, autoplay: boolean) {
    const deezerId = item.deezerId
    const generation = libraryLoads.current
    if (!deezerId) return
    accountRequest.current?.abort()
    const controller = new AbortController()
    accountRequest.current = controller
    setFetchingId(deezerId)
    setReady(false)
    setNotice('Fetching…')
    // No prepare may start while this one asks, or one of the two is told the account is busy.
    const release = prefetcher.hold(ACCOUNT_PREFETCH)
    try {
      // A prepare started ahead of time holds the account until it is done. Asking now would only
      // be told the account is busy, so wait for it; for this song it means the file is ready.
      await waitForPrepare(item, controller.signal)
      if (generation !== libraryLoads.current || controller.signal.aborted) return
      const result = await api(`player/account/${encodeURIComponent(item.id)}`, accountPlaySchema, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: item.title,
          artist: item.artist,
          album: item.album,
          duration: item.duration,
          art: item.coverArt ?? '',
        }),
        signal: controller.signal,
      })
      if (generation !== libraryLoads.current || controller.signal.aborted) return
      if (result.play === 'library' && result.id) {
        const looked = await api('library/tracks/lookup', librarySelectionSchema, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ids: [result.id] }),
          signal: controller.signal,
        })
        const found = looked.items[0]
        if (generation !== libraryLoads.current || controller.signal.aborted) return
        if (found) {
          const previous = queueRef.current.find((row) => row.id === item.id)
          const queue = adoptLibraryTrack(queueRef.current, item.id, found)
          const adopted = queue.find((row) => row.id === found.id)
          if (previous && adopted) {
            if (chosen.current.delete(previous)) chosen.current.add(adopted)
            if (added.current.has(previous)) added.current.add(adopted)
          }
          queueRef.current = queue
          setQueue(queue)
          const playing = adopted ?? found
          libraryCurrent.current = playing
          setLibraryTrack(playing)
          setNotice(LIBRARY_NOTICE)
          startAudio(streamUrl(playing), autoplay)
          return
        }
      }

      if (result.play === 'account' && result.url) {
        setNotice('Deezer account')
        startAudio(result.url, autoplay)
        return
      }

      if (result.play === 'unavailable') {
        failures.current += 1
        setNotice(result.detail || 'This song is not available on the Deezer account.', 'warn')
        if (failures.current >= MAX_FAILURES) {
          failures.current = 0
          setPlaying(false)
          return
        }
        next(autoplay)
        return
      }

      if (result.play === 'busy') {
        setNotice(result.detail || 'The Deezer account is busy.', 'warn')
        setPlaying(false)
        return
      }
      playPreviewKeepingQueue(item, result.detail, autoplay)
    } catch (error) {
      if (controller.signal.aborted || generation !== libraryLoads.current) return
      setNotice(
        error instanceof Error ? error.message : 'Deezer did not return the audio.',
        'danger',
      )
      setPlaying(false)
    } finally {
      release()
      if (accountRequest.current === controller) {
        accountRequest.current = null
        setFetchingId(null)
      }
    }
  }

  // Settles when no prepare started ahead of time is running, when this load is given up, or
  // after a cap if one is still running: `ACCOUNT_PREFETCH_WAIT_MS` when it is for another song,
  // `ACCOUNT_PREPARE_TIMEOUT_MS` (the prepare's own deadline) when it is for this one. Never
  // rejects.
  function waitForPrepare(item: LibraryTrack, signal: AbortSignal) {
    const ownSong = prefetcher.isRunning(`${ACCOUNT_PREFETCH}${item.id}`)
    return new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer)
        signal.removeEventListener('abort', done)
        resolve()
      }
      const timer = setTimeout(
        done,
        ownSong ? ACCOUNT_PREPARE_TIMEOUT_MS : ACCOUNT_PREFETCH_WAIT_MS,
      )
      signal.addEventListener('abort', done)
      void prefetcher.settled(ACCOUNT_PREFETCH).then(done)
    })
  }

  function playPreviewKeepingQueue(item: LibraryTrack, detail: string, autoplay: boolean) {
    const deezerId = item.deezerId
    if (!deezerId) return
    resumeQueue.current = true
    mode.current = 'preview'
    const synthetic = {
      id: deezerId,
      kind: 'track' as const,
      title: item.title,
      artist: item.artist,
      artist_id: 0,
      album: item.album,
      album_id: 0,
      art: item.coverArt ?? '',
      duration: item.duration,
      year: null,
      explicit: false,
      preview: '',
      isrc: '',
      spotify_id: '',
      popularity: 0,
      track_count: 0,
      record_type: '',
      ownership: 'missing' as const,
      matched_paths: [],
      matched_by: '' as const,
      matched_album: '',
      matched_song: '',
      owned_count: 0,
      coverage_verified: false,
      disc: 1,
      position: 1,
    }
    previewCurrent.current = synthetic
    setTrack(synthetic)
    setLibraryTrack(null)
    if (detail) setNotice(detail, 'warn')
    previewStage.current = 1
    void loadPreview(synthetic, false, autoplay)
  }

  function cancelFetch() {
    accountRequest.current?.abort()
    setFetchingId(null)
    setPlaying(false)
    setReady(false)
    const element = library()
    element?.pause()
    element?.removeAttribute('src')
    element?.load()
    setNotice('Press play when you are ready.', 'info')
  }

  function playCatalog(item: MusicResult) {
    if (!isDeezerTrack(item)) {
      play(item)
      return
    }

    if (fetchingId === item.id) {
      cancelFetch()
      return
    }

    if (
      mode.current === 'library' &&
      libraryCurrent.current?.origin === 'deezer' &&
      libraryCurrent.current.deezerId === item.id
    ) {
      toggle()
      return
    }

    if (!canAccountPlay(item, listenRef.current)) {
      play(item)
      return
    }
    playLibrary([toQueueTrack(item)], 0, `catalog:${item.id}`)
  }

  function playCatalogFrom(tracks: MusicResult[], index: number, origin = '') {
    const slice = tracks.slice(Math.max(0, index)).filter((item) => isDeezerTrack(item))
    if (!slice.some((item) => canAccountPlay(item, listenRef.current))) {
      const start = tracks[Math.max(0, index)]
      if (start) play(start)
      return
    }
    playLibrary(slice.map(toQueueTrack), 0, origin)
  }

  function loadLibrary(index: number, autoplay = true, seek = 0) {
    const item = queueRef.current[index]
    if (!item) return
    queueGeneration.current += 1
    setCanUndoBotQueue(false)
    request.current?.abort()
    cancelHandover()
    // The standby element already holds this song: hand over to it instead of loading it again.
    const held = preload.current
    const handOverTo: Slot | null =
      held && autoplay && seek === 0 && !held.failed && held.index === index && held.item === item
        ? held.slot
        : null
    const handOver = handOverTo !== null
    const outgoingSlot = activeSlot.current
    const outgoing = library()
    if (handOverTo !== null) activate(handOverTo)
    // A crossfade that starts this handover keeps the old track playing. Any other load ends one
    // that is still running: this one replaces both tracks.
    const crossfading = handOver && fadingOut.current?.element === outgoing
    if (!crossfading) fadingOut.current = null
    // Only one of the two plays at a time. The other element's pause event is
    // ignored once the mode has changed, so the state is set here instead. A track handed over
    // at its very end is left to finish its last moments rather than cut off.
    const finishing =
      handOver && outgoing && (crossfading || secondsLeft(outgoing) <= HANDOVER_WINDOW_SECONDS / 2)
    for (const element of elements()) {
      if (handOver && element === library()) continue
      if (finishing && element === outgoing) continue
      element?.pause()
    }
    setPlaying(false)
    mode.current = 'library'
    previewCurrent.current = null
    libraryCurrent.current = item
    libraryLoads.current += 1
    wantPlay.current = autoplay
    chosen.current.delete(item)
    saveChosen()
    publishSource()
    indexRef.current = index
    // The list was worked out for the song before. Emptied now so nothing from it starts while
    // this one loads; it is filled again a few seconds into this song.
    prefetcher.want([])
    void extendDeck()
    pendingSeek.current = seek
    lastSavedSecond.current = -1
    recorded.current = false
    announced.current = false
    endNetworkRetries()
    setTrack(null)
    setLibraryTrack(item)
    setCurrentIndex(index)
    setPosition(seek)
    setLength(item.duration || 0)
    setNotice(item.origin === 'deezer' ? 'Deezer account' : LIBRARY_NOTICE)
    if (item.origin === 'deezer') {
      discardPreload()
      // The element may still be holding the previous song. A press while this fetch
      // runs has to cancel the wait, not start that song.
      const element = library()
      element?.pause()
      element?.removeAttribute('src')
      element?.load()
      void loadAccount(item, autoplay)
      return
    }

    if (!handOver) {
      discardPreload()
      applyVolume()
      startAudio(streamUrl(item), autoplay)
      return
    }
    const incoming = library()
    if (!incoming) return
    preload.current = null
    applyVolume()
    // Its metadata and length arrived while it was standby, and those events were not ours to act
    // on then.
    setReady(incoming.readyState >= HTMLMediaElement.HAVE_METADATA)
    if (Number.isFinite(incoming.duration)) setLength(incoming.duration)
    publishPosition(incoming)
    incoming.play().catch((error: unknown) => {
      if (library() !== incoming) return
      // A pause or another load cut this start short. That is not a refusal.
      if (error instanceof DOMException && error.name === 'AbortError') return
      if (error instanceof DOMException && error.name === 'NotAllowedError') {
        // The browser will not start this element from a script. Go back to the one that will. A
        // crossfade cannot happen then, so the old track is cut for the new one as it was before.
        standbyBlocked.current = true
        fadingOut.current = null
        activate(outgoingSlot)
        incoming.removeAttribute('src')
        incoming.load()
        applyVolume()
        startAudio(streamUrl(item))
        return
      }
      setNotice('Press play when you are ready.', 'info')
    })
  }

  function writeDeck(value: Deck | null, queueIds: string[]) {
    if (!value) {
      forget(placeKey(DECK_KEY))
      return
    }

    try {
      localStorage.setItem(placeKey(DECK_KEY), JSON.stringify({ ...value, queue: queueIds }))
    } catch {
      /* No fingerprint for a queue this browser could not store. */
    }
  }

  function clearDeck() {
    if (!deck.current) return
    deck.current = null
    writeDeck(null, [])
  }

  // Pulls the next songs of a library shuffle into the queue, dropping played ones when the
  // saved queue is full. A finished pass starts again, leaving out songs still queued.
  // Callers share one request, so a track that ends mid-lookup waits for the same result.
  function extendDeck(): Promise<ExtendResult> {
    if (extendJob.current) return extendJob.current
    const job = runExtend()
    extendJob.current = job
    void job.finally(() => {
      if (extendJob.current === job) extendJob.current = null
    })

    return job
  }

  async function runExtend(): Promise<ExtendResult> {
    const current = deck.current
    // No seed: the whole pass is already in the queue, or the server forgot the order.
    if (!current || !current.seed) return 'idle'
    const queue = queueRef.current
    const index = indexRef.current
    const waiting = stillWaiting(current)
    if (!needsMore(queue.length, index, waiting)) return 'idle'
    // Repeat plays this queue again. There is nothing further to fetch.
    if (waiting === 0 && queue.length >= current.total) return 'idle'
    // Dropping every played song still has to leave the one that is playing, so this is the
    // most that can be added without the saved queue refusing the lot.
    const room = QUEUE_LIMIT - (queue.length - index)
    if (room <= 0) return 'idle'
    const limit = Math.min(SHUFFLE_FETCH, room)
    try {
      const page = await api('library/tracks/shuffle', libraryShuffleWindowSchema, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          seed: current.seed,
          cursor: current.cursor,
          limit,
          // A finished pass starts again without the songs still queued.
          skip: waiting === 0 ? queue.map((item) => item.id) : [],
        }),
      })
      if (deck.current !== current) return 'idle'
      current.seed = page.seed
      current.cursor = page.cursor
      current.total = page.total
      const tracks = page.items
      if (!tracks.length) {
        if (!page.missing.length) current.seed = ''
        return page.missing.length ? 'skipped' : 'idle'
      }
      const drop = dropForRoom(queueRef.current.length, indexRef.current, tracks.length)
      const nextQueue = [...queueRef.current.slice(drop), ...tracks]
      const nextAt = indexRef.current - drop
      queueRef.current = nextQueue
      indexRef.current = nextAt
      // Dropping played songs shifts every index, so a preloaded next song would be the wrong one.
      if (drop > 0) discardPreload()
      setQueue(nextQueue)
      setCurrentIndex(nextAt)
      void saveQueue()
      return 'added'
    } catch (error: unknown) {
      if (deck.current !== current) return 'idle'
      // A restart dropped the order. The songs already queued still play in that order.
      if (error instanceof ApiError && error.code === 'shuffle_expired') {
        current.seed = ''
        current.cursor = current.total
        return 'idle'
      }
      return 'failed'
    }
  }

  // The loaded window ran out while more songs are still on the way. Wait for them, then play.
  // A song picked or a stop while it waits wins: playing on from the old spot would undo it.
  async function fillThenPlay(autoplay: boolean) {
    const startDeck = deck.current
    const startLoads = libraryLoads.current
    const movedOn = () => deck.current !== startDeck || libraryLoads.current !== startLoads
    for (let attempt = 0; attempt < FILL_ATTEMPTS_MAX; attempt += 1) {
      const before = queueRef.current.length
      const result = await extendDeck()
      if (movedOn()) return
      if (queueRef.current.length > before) break
      if (result !== 'skipped') break
    }
    const index = nextIndex()
    if (index >= 0) loadLibrary(index, autoplay)
    else setPlaying(false)
  }

  function playLibrary(items: LibraryTrack[], index = 0, origin = '') {
    if (!items.length) return
    const at = Math.max(0, Math.min(index, items.length - 1))
    // With shuffle on, a new list plays the song asked for first and the rest in a random order.
    if (shuffle && items !== queueRef.current) {
      startQueue(shuffleFrom(items, at), 0, origin)
      unshuffledOrder.current = [...items]
      return
    }
    startQueue(items, at, origin)
  }

  // Loads `items` as the queue in the order given and plays the one at `index`.
  function startQueue(items: LibraryTrack[], index: number, origin: string) {
    failures.current = 0
    // Playing a row of the queue itself keeps the queue, what was chosen by hand in it, and where
    // it came from. Any other list starts a queue of its own.
    if (items !== queueRef.current) {
      clearDeck()
      chosen.current.clear()
      unshuffledOrder.current = null
      sourceRef.current = origin
      editedRef.current = false
      setEdited(false)
    }
    queueRef.current = items
    setQueue(items)
    loadLibrary(Math.max(0, Math.min(index, items.length - 1)))
  }

  // Every edit lands here: the new order, where the playing track now sits, and the save. The queue
  // keeps the collection it began as, marked edited, for as long as the playing track is one of
  // that collection's own.
  function editQueue(items: LibraryTrack[], index: number) {
    // A hand edit ends a library shuffle. The queue on screen is the whole queue again.
    clearDeck()
    editedRef.current = true
    setEdited(true)
    reorderQueue(items, index)
    publishSource()
  }

  // A new order for the queue and the save. Shuffle uses it on its own: putting the same songs in
  // another order is not a hand edit, so the queue keeps its collection and is not marked edited.
  function reorderQueue(items: LibraryTrack[], index: number) {
    queueGeneration.current += 1
    setCanUndoBotQueue(false)
    queueRef.current = items
    indexRef.current = index
    // What plays next may have changed, so what the standby element loaded may be wrong.
    discardPreload()
    setQueue(items)
    setCurrentIndex(index)
    saveChosen()
    saveQueue(true)
  }

  function enqueue(tracks: LibraryTrack[], upNext: boolean) {
    if (!tracks.length) return
    const inQueue = libraryCurrent.current ? queueRef.current.length : 0
    const refusal = queueOverflow(inQueue, tracks.length)
    if (refusal) {
      setNotice(refusal, 'warn')
      return
    }
    const entries = tracks.map((track) => ({ ...track }))
    // With nothing loaded there is no queue to join, so these songs become it.
    if (!libraryCurrent.current) {
      playLibrary(entries, 0, EDITED_SOURCE)
      return
    }

    for (const entry of entries) {
      chosen.current.add(entry)
      added.current.add(entry)
    }
    const queue = queueRef.current
    const at = upNext ? playNextPosition(queue, indexRef.current, chosen.current) : queue.length
    editQueue([...queue.slice(0, at), ...entries, ...queue.slice(at)], indexRef.current)
    const what = entries.length === 1 ? (entries[0]?.title ?? 'song') : songCount(entries.length)
    setNotice(upNext ? `Playing ${what} next.` : `Added ${what} to the queue.`, 'good')
  }

  const playNext = (tracks: LibraryTrack[]) => enqueue(tracks, true)
  const addToQueue = (tracks: LibraryTrack[]) => enqueue(tracks, false)

  function botStamp() {
    return `${queueGeneration.current}:${libraryLoads.current}:${indexRef.current}:${queueRef.current.map((item) => item.id).join(',')}`
  }

  function applyBotQueue(tracks: LibraryTrack[], action: BotQueueAction, expected: string) {
    // Check refs synchronously after validation, not the render that started the request.
    if (botStamp() !== expected) throw new Error('The queue changed. Ask again before applying.')
    if (!tracks.length) throw new Error('There are no songs to apply.')
    if (mode.current === 'preview' && previewCurrent.current)
      throw new Error('Close the catalog preview before applying a music bot selection.')
    const old = libraryCurrent.current ? queueRef.current : []
    const keptCount = action === 'replace' ? indexRef.current + 1 : old.length
    const count = action === 'play' || !libraryCurrent.current ? 0 : keptCount
    const refusal = queueOverflow(Math.max(0, count), tracks.length)
    if (refusal) throw new Error(refusal)
    const before = {
      tracks: [...old],
      index: indexRef.current,
      position: library()?.currentTime ?? 0,
      chosen: new Set(chosen.current),
      source: sourceRef.current,
      // Clone: an in-flight window fetch may still hold the former object after the edit.
      deck: deck.current ? { ...deck.current } : null,
      // A bot Play replaces it, and Undo has to bring back the order shuffle-off returns to.
      unshuffled: unshuffledOrder.current,
      edited: editedRef.current,
    }
    if (action === 'play')
      playLibrary(
        tracks.map((item) => ({ ...item })),
        0,
        'music-bot',
      )
    else if (action === 'replace' && libraryCurrent.current) {
      chosen.current.clear()
      const entries = tracks.map((item) => ({ ...item }))
      for (const entry of entries) {
        chosen.current.add(entry)
        added.current.add(entry)
      }
      editQueue([...old.slice(0, indexRef.current + 1), ...entries], indexRef.current)
    } else enqueue(tracks, action === 'next')
    botUndo.current = { ...before, stamp: botStamp() }
    setCanUndoBotQueue(true)
    void saveQueue(true)
  }

  function undoBotQueue() {
    const before = botUndo.current
    if (!before || before.stamp !== botStamp()) {
      setCanUndoBotQueue(false)
      throw new Error('The queue changed after that edit. Undo will not overwrite it.')
    }
    botUndo.current = null
    setCanUndoBotQueue(false)
    const sameSong =
      before.tracks.length > 0 && before.tracks[before.index] === libraryCurrent.current
    chosen.current = before.chosen
    unshuffledOrder.current = before.unshuffled
    sourceRef.current = before.source
    editedRef.current = before.edited
    queueRef.current = before.tracks
    indexRef.current = before.index
    discardPreload()
    setQueue(before.tracks)
    setCurrentIndex(before.index)
    setEdited(before.edited)
    saveChosen()
    publishSource()
    if (!before.tracks.length) {
      libraryCurrent.current = null
      stop()
      queueSave.current += 1
      void persistQueue(JSON.stringify({ ids: [], current: '', position: 0 }))
        .then((response) => {
          if (response && !response.ok && response.status !== HTTP_CONFLICT) queueSaveFailed()
        })
        .catch(() => queueSaveFailed())
    } else {
      // Upcoming edits leave the playing element and its clock untouched. Undoing Play restores
      // the former song paused, so a delayed Undo never promises a browser autoplay success.
      // The deck is restored after the load, so that load does not fetch another shuffle window.
      if (!sameSong) loadLibrary(before.index, false, before.position)
      deck.current = before.deck
      void saveQueue(true)
    }
    setNotice('Queue edit undone.', 'info')
  }

  function removeFromQueue(index: number) {
    const queue = queueRef.current
    const removed = queue[index]
    // The playing track is not Up next's to remove; skipping it is the way past it.
    if (!libraryCurrent.current || !removed || index === indexRef.current) return
    chosen.current.delete(removed)
    editQueue(
      queue.filter((_, at) => at !== index),
      index < indexRef.current ? indexRef.current - 1 : indexRef.current,
    )
  }

  function moveInQueue(from: number, to: number) {
    const queue = queueRef.current
    const moved = queue[from]
    if (!libraryCurrent.current || !moved || from === to || to < 0 || to >= queue.length) return
    const items = queue.filter((_, at) => at !== from)
    items.splice(to, 0, moved)
    editQueue(items, indexAfterMove(indexRef.current, from, to))
  }

  function clearQueue() {
    const playing = libraryCurrent.current
    if (!playing) return
    chosen.current.clear()
    // What is left is one song and nothing to say it came with a collection.
    sourceRef.current = EDITED_SOURCE
    editQueue([playing], 0)
  }

  // Play all sits beside a Shuffle button, which is the way to mix the list, so Play all always
  // means this order and turns shuffle off rather than shuffling as well.
  function playAll(items: LibraryTrack[], origin = '') {
    if (!items.length) return
    setShuffle(false)
    startQueue(items, 0, origin)
  }

  function shuffleLibrary(items: LibraryTrack[], origin = '') {
    if (!items.length) return
    setShuffle(true)
    startQueue(shuffled(items), 0, origin)
    unshuffledOrder.current = [...items]
  }

  function playDeck(
    items: LibraryTrack[],
    seed: string,
    total: number,
    cursor: number,
    origin = '',
  ) {
    if (!items.length) return
    setShuffle(true)
    // Already in the server's random order, so it is not shuffled again here.
    startQueue(items, 0, origin)
    const count = total > 0 ? total : items.length
    // The deck is how the rest of the pass, past this window, is fetched as it plays.
    deck.current = {
      seed,
      cursor: cursor > 0 ? cursor : items.length,
      total: count,
    }
    void saveQueue()
    setNotice(`Shuffling ${count.toLocaleString()} songs.`, 'info')
  }

  // The connection-lost toast's Play runs after renders this one has not seen.
  const toggleRef = useRef(toggle)
  toggleRef.current = toggle

  function toggle() {
    if (accountRequest.current) {
      cancelFetch()
      return
    }
    const element = current()
    const hasItem = mode.current === 'library' ? libraryCurrent.current : previewCurrent.current
    if (!element || !hasItem) return
    const retries = networkRetries.current
    if (mode.current === 'library' && element.error && retries.item === libraryCurrent.current) {
      lostConnectionPressed(element, retries)
      return
    }

    if (!element.paused) {
      // Pausing in the middle of a crossfade cuts the old track rather than freezing two.
      endCrossfade()
      element.pause()
    } else if (element.ended && deck.current) void fillThenPlay(true)
    else if (element.getAttribute('src'))
      void element.play().catch(() => setNotice('Cannot play this track.', 'danger'))
    else if (previewCurrent.current) {
      previewStage.current = 1
      void loadPreview(previewCurrent.current, false)
    }
  }

  // Play or pause on a track whose connection dropped. The element has nothing to play, and may
  // not even say it is playing, so the press goes by what the listener asked for last.
  function lostConnectionPressed(element: HTMLAudioElement, retries: NetworkRetries) {
    if (retries.resume) {
      // Stays put when the reload comes.
      retries.resume = false
      if (!element.paused) element.pause()
      setPlaying(false)
      setReconnecting(false)
      return
    }
    // A fresh go at loading it again, whether its reloads had run out or one was still waiting.
    // A wait still running has nothing left to do.
    window.clearTimeout(retryTimer.current)
    retryTimer.current = undefined
    const { item, at } = retries
    networkRetries.current = { item, count: 0, at, reloading: false, resume: true }
    toasts.current.get(CONNECTION_LOST_NOTICE)?.()
    toasts.current.delete(CONNECTION_LOST_NOTICE)
    setNotice(RECONNECTING_NOTICE)
    setReconnecting(true)
    reloadAt(element, at, true)
  }

  function play(item: MusicResult) {
    resumeQueue.current = false
    if (
      mode.current === 'preview' &&
      previewCurrent.current &&
      previewIdentity(previewCurrent.current) === previewIdentity(item) &&
      previewAudio.current?.src
    ) {
      toggle()
      return
    }
    // A Spotify press stays on this path. An account fetch still in flight must not
    // start its file on the preview element once this has taken over.
    accountRequest.current?.abort()
    setFetchingId(null)
    request.current?.abort()
    for (const element of elements()) element?.pause()
    fadingOut.current = null
    // A preview has no end of track or queue for a timer to wait for. A minutes timer still holds.
    if (sleepRef.current && sleepRef.current.choice.kind !== 'minutes') clearSleep()
    discardPreload()
    setPlaying(false)
    endNetworkRetries()
    mode.current = 'preview'
    libraryCurrent.current = null
    previewCurrent.current = item
    setLibraryTrack(null)
    setTrack(item)
    setPosition(0)
    setLength(PREVIEW_SECONDS)
    previewStage.current = item.preview ? 0 : 1
    if (item.preview) {
      setNotice(item.spotify_id ? 'Spotify preview' : 'Deezer preview')
      setPreviewStates((prev) => new Map(prev).set(previewIdentity(item), 'ready'))
      startAudio(item.preview)
    } else void loadPreview(item, false)
  }

  function next(autoplay = true) {
    if (mode.current !== 'library' || !queueRef.current.length) return
    // The standby element may already hold the pick. Repeat one preloads the same song again,
    // which is not where a skip goes, so it chooses afresh.
    const held = repeat === 'one' ? null : preload.current
    const index = held && held.item === queueRef.current[held.index] ? held.index : nextIndex()
    if (index >= 0) loadLibrary(index, autoplay)
    else if (deck.current) void fillThenPlay(autoplay)
    else setPlaying(false)
  }

  function previous() {
    if (mode.current !== 'library') return
    const playing = library()
    if (playing && playing.currentTime > RESTART_AFTER_SECONDS) {
      playing.currentTime = 0
      return
    }
    loadLibrary(Math.max(0, indexRef.current - 1))
  }

  // The interval reads the latest render's copy, not the one it was started from.
  tickRef.current = tickEnvelope

  // What the control shows. A track's time left is the seek bar's own clock; an album or queue adds
  // the songs still to come; a minutes timer counts down on its own.
  const trackLeft = Math.max(0, length - position)

  function sleepRemaining(choice: SleepChoice) {
    if (choice.kind === 'minutes') return sleepLeft
    if (choice.kind === 'track') return trackLeft
    const afterCurrent = queue
      .slice(currentIndex + 1)
      .reduce((total, item) => total + item.duration, 0)
    return trackLeft + afterCurrent
  }

  const sleep: SleepStatus | null = sleepChoice
    ? {
        choice: sleepChoice,
        remaining: sleepRemaining(sleepChoice),
      }
    : null

  const audioElement = useCallback(() => current(), [])

  function seek(seconds: number) {
    const element = current()
    if (element) element.currentTime = seconds
    setPosition(seconds)
  }

  function changeVolume(value: number) {
    setVolume(value)
    setMuted(false)
  }

  function toggleMute() {
    setMuted(!muted)
  }

  // Turning shuffle on puts the songs after the playing one in a random order, behind any queued
  // by hand. Turning it off puts back the order from before, when the player still has it.
  function toggleShuffle() {
    setShuffle(!shuffle)
    if (shuffle) {
      clearDeck()
      const original = unshuffledOrder.current
      unshuffledOrder.current = null
      if (!original || !libraryCurrent.current) return
      const back = unshuffle(queueRef.current, indexRef.current, original)
      reorderQueue(back.items, back.index)
      return
    }
    if (!libraryCurrent.current) return
    const queue = queueRef.current
    const keep = playNextPosition(queue, indexRef.current, chosen.current)
    unshuffledOrder.current = [...queue]
    reorderQueue([...queue.slice(0, keep), ...shuffled(queue.slice(keep))], indexRef.current)
  }

  function cycleRepeat() {
    setRepeat(NEXT_REPEAT[repeat])
  }

  function stop() {
    accountRequest.current?.abort()
    prefetcher.clear()
    setFetchingId(null)
    request.current?.abort()
    saveQueue()
    clearDeck()
    cancelHandover()
    preload.current = null
    failures.current = 0
    endNetworkRetries()
    previewCurrent.current = null
    libraryCurrent.current = null
    sourceRef.current = ''
    editedRef.current = false
    setSource('')
    setEdited(false)
    fadingOut.current = null
    for (const element of elements()) {
      element?.pause()
      element?.removeAttribute('src')
      element?.load()
    }
    // Closing the player ends any timer with it.
    clearSleep()
    setTrack(null)
    setLibraryTrack(null)
    setPlaying(false)
    setReady(false)
    setPosition(0)
    setNotice('Choose a track to start listening.')
  }

  const restoreToken = useRef(0)
  const leaveRef = useRef<() => Promise<void>>(async () => undefined)
  const arriveRef = useRef<() => Promise<boolean>>(async () => false)

  function pauseHere() {
    accountRequest.current?.abort()
    setFetchingId(null)
    const element = current()
    if (element && !element.paused) {
      endCrossfade()
      element.pause()
    }
    setPlaying(false)
  }

  // Clears what is on screen without writing a queue. A switch must not save the name being left
  // onto the name just opened, and an empty queue must not wipe the one the server kept.
  function unloadWithoutSaving() {
    accountRequest.current?.abort()
    prefetcher.clear()
    setFetchingId(null)
    request.current?.abort()
    cancelHandover()
    preload.current = null
    failures.current = 0
    endNetworkRetries()
    previewCurrent.current = null
    libraryCurrent.current = null
    sourceRef.current = ''
    editedRef.current = false
    deck.current = null
    chosen.current = new Set()
    unshuffledOrder.current = null
    queueRef.current = []
    fadingOut.current = null
    clearSleep()
    for (const element of elements()) {
      element?.pause()
      element?.removeAttribute('src')
      element?.load()
    }
    setSource('')
    setEdited(false)
    setTrack(null)
    setLibraryTrack(null)
    setQueue([])
    setPlaying(false)
    setReady(false)
    setPosition(0)
    setCurrentIndex(-1)
    setNotice('Choose a track to start listening.')
  }

  function reloadHistory() {
    const next = readHistory()
    historyRef.current = next
    setHistory(next)
  }

  // `replace` throws away the name we just left. The first load leaves an empty player as it is.
  async function restoreFromServer(replace: boolean): Promise<boolean> {
    const token = ++restoreToken.current
    try {
      const saved = await api('player/queue', playerQueueSchema)
      if (token !== restoreToken.current) return false
      if (!saved.entry.length) {
        if (replace) unloadWithoutSaving()
        return false
      }
      const index = Math.max(
        0,
        saved.entry.findIndex((item) => item.id === saved.current),
      )
      queueRef.current = saved.entry
      unshuffledOrder.current = null
      setQueue(saved.entry)
      const savedDeck = readDeck(saved.entry.map((item) => item.id))
      if (savedDeck) {
        deck.current = savedDeck
        setShuffle(true)
      } else deck.current = null
      sourceRef.current = RESTORED_SOURCE
      // Only the ids came back, so the songs queued by hand are found again by their places.
      chosen.current = decodeChosen(saved.entry, stored(placeKey(CHOSEN_KEY), ''))
      loadLibrary(index, false, saved.position / SECOND_MS)
      setNotice(RESTORED_NOTICE)
      return true
    } catch {
      if (token === restoreToken.current && replace) unloadWithoutSaving()
      return false
    }
  }

  leaveRef.current = async () => {
    pauseHere()
    await saveQueue()
  }

  arriveRef.current = async () => {
    queueWriter.current?.reset()
    // Whatever went wrong was the last name's queue; this name's has not been saved yet.
    clearQueueTrouble()
    reloadHistory()
    return restoreFromServer(true)
  }

  useEffect(
    () =>
      registerListenerPlace({
        leave: () => leaveRef.current(),
        arrive: () => arriveRef.current(),
      }),
    [],
  )

  useEffect(() => {
    void restoreFromServer(false)
  }, [])

  // Also re-runs when what the gain depends on changes: the setting, shuffle (album gain needs the
  // album in order), and the queue or position in it.
  useEffect(() => {
    applyVolume()
    const value = Number.isFinite(volume) ? Math.max(0, Math.min(1, volume)) : DEFAULT_VOLUME
    remember('musimo.player-volume', String(value))
  }, [volume, muted, replaySettings, shuffle, queue, currentIndex, libraryTrack])

  // Browsers suspend the audio context while a tab is hidden for a while, or on
  // iOS when the screen locks. Wake it when the tab comes back. `playback` is what tells
  // Safari not to drop the graph on lock in the first place, and the watch resumes it if
  // it does, including while the page is still hidden.
  useEffect(() => {
    holdPlaybackSession()
    setPlaybackWatch(
      () => mode.current === 'library' && Boolean(library()) && library()?.paused === false,
    )
    const onVisible = () => {
      if (document.visibilityState !== 'visible' || mode.current !== 'library') return
      if (library() && !library()?.paused) void resumeAudio()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [])

  useEffect(() => activate(0), [])

  useEffect(() => {
    remember('musimo.player-shuffle', String(shuffle))
    remember('musimo.player-repeat', repeat)
    // What plays next depends on both, so a song loaded for the old choice is dropped.
    discardPreload()
    // With either on there is no last track to wait for, so an end of queue timer could never fire.
    if (sleepRef.current?.choice.kind === 'queue' && (shuffle || repeat !== 'off')) {
      clearSleep()
      setNotice(SLEEP_QUEUE_LOST_NOTICE, 'warn')
    }
  }, [shuffle, repeat])

  // Nothing is left ticking once the player is gone.
  useEffect(
    () => () => {
      window.clearInterval(envelopeTimer.current)
      window.clearTimeout(retryTimer.current)
      handoverClock.current?.dispose()
    },
    [],
  )

  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.code !== 'Space' || event.ctrlKey || event.metaKey || event.altKey) return
      if (
        event.target instanceof HTMLElement &&
        (event.target.matches('input,textarea,select,button,a') || event.target.isContentEditable)
      )
        return
      if (previewCurrent.current || libraryCurrent.current) {
        event.preventDefault()
        toggle()
      }
    }
    window.addEventListener('keydown', key)
    return () => {
      window.removeEventListener('keydown', key)
      request.current?.abort()
      prefetcher.clear()
    }
  }, [])

  useEffect(() => {
    if (!libraryTrack || !('mediaSession' in navigator)) return
    navigator.mediaSession.metadata = new MediaMetadata({
      title: libraryTrack.title,
      artist: libraryTrack.artist,
      album: libraryTrack.album,
      artwork: artUrl(libraryTrack) ? [{ src: artUrl(libraryTrack) }] : [],
    })
    navigator.mediaSession.setActionHandler('play', toggle)
    navigator.mediaSession.setActionHandler('pause', toggle)
    navigator.mediaSession.setActionHandler('nexttrack', () => next())
    navigator.mediaSession.setActionHandler('previoustrack', previous)
  }, [libraryTrack, shuffle, repeat])

  const activeTitle = libraryTrack?.title ?? track?.title
  const activeArtist = libraryTrack?.artist ?? track?.artist
  const activeAlbum = libraryTrack?.album ?? track?.album
  const activeArt = libraryTrack ? artUrl(libraryTrack) : track?.art
  const isLibrary = Boolean(libraryTrack)
  const seekMax = length || PREVIEW_SECONDS
  // The seek and volume bars draw their played portion from --progress, since WebKit has no
  // pseudo-element for a range's progress.
  const seekStyle = {
    '--progress': `${Math.min(100, (Math.min(position, seekMax) / seekMax) * 100).toFixed(2)}%`,
  } as CSSProperties
  const volumeStyle = { '--progress': `${(muted ? 0 : volume) * 100}%` } as CSSProperties

  // The footer stands down beside Now Playing at every width (see `nowPlayingTakesOver`).
  const pathname = useRouterState({ select: (state) => state.location.pathname })
  const hidden = nowPlayingTakesOver(pathname, isLibrary)
  // Only Classic's phone mini player shows the tint, and only a library cover can be read: a
  // catalog preview's art is on another origin, so the canvas would refuse its pixels.
  const phone = usePhone()
  const layout = useLayout()
  const tintArt = phone && layout === 'classic' && libraryTrack ? artUrl(libraryTrack) : ''

  useEffect(() => {
    const footer = footerRef.current
    if (!footer) return
    const publish = () => {
      // The phone's mini player sits right on the tab bar, so its height is all the room it
      // takes. Hidden, it takes none.
      const { height } = footer.getBoundingClientRect()
      document.documentElement.style.setProperty('--player-height', `${height}px`)
    }
    // A hidden footer (a phone with nothing playing, or Now Playing) gets no first observation,
    // so the height is published now, as 0 while it is hidden, and again whenever it shows or
    // hides.
    publish()
    const observer = new ResizeObserver(publish)
    observer.observe(footer)
    return () => observer.disconnect()
  }, [activeTitle, hidden])

  // A library track links to the library's pages, a preview to the catalog's, else plain text.
  function titleLink() {
    if (isLibrary) return <Link to="/now-playing">{activeTitle}</Link>
    if (track?.album_id) {
      return (
        <Link
          to="/albums/$albumId"
          params={{ albumId: String(track.album_id) }}
          search={{ track: track.id }}
        >
          {track.title}
        </Link>
      )
    }
    return activeTitle ?? 'A little listening goes a long way.'
  }

  function artistLink() {
    if (libraryTrack?.artistId) {
      return (
        <Link to="/library/artists/$artistId" params={{ artistId: libraryTrack.artistId }}>
          {activeArtist}
        </Link>
      )
    }

    if (track?.artist_id) {
      return (
        <Link to="/artists/$artistId" params={{ artistId: String(track.artist_id) }}>
          {activeArtist}
        </Link>
      )
    }
    return activeArtist
  }

  function albumLink() {
    if (libraryTrack?.albumId) {
      return (
        <Link to="/library/albums/$albumId" params={{ albumId: libraryTrack.albumId }}>
          {activeAlbum}
        </Link>
      )
    }

    if (track?.album_id) {
      return (
        <Link to="/albums/$albumId" params={{ albumId: String(track.album_id) }}>
          {activeAlbum}
        </Link>
      )
    }
    return activeAlbum
  }

  const titleNode = titleLink()
  const artistNode = artistLink()
  const albumNode = albumLink()

  const cover = activeArt ? (
    <img className="size-[48px] rounded-md max-phone:size-[40px]" src={activeArt} alt="" />
  ) : (
    <span className="grid size-[48px] place-items-center rounded-md bg-sunken max-phone:size-[40px]">
      <Disc3 size={24} className="text-faint" />
    </span>
  )

  function openPlaylistDialog() {
    setPlaylistSearch('')
    setNewPlaylistName('')
    setExpandedPlaylist('')
    setPickerOpen(true)
    playlistDialog.current?.showModal()
  }

  function closePlaylistDialog() {
    setPickerOpen(false)
    playlistDialog.current?.close()
  }

  const canToggleLiked = likedPlaylist.data && libraryTrack ? true : false
  const createBusy = createPlaylist.isPending

  function toggleLikedTrack() {
    const trackId = libraryTrack?.id
    const liked = likedPlaylist.data
    if (!trackId || !liked) return
    playlistSongs.mutation.mutate(
      isLiked
        ? { playlistId: liked.id, index: likedIndex }
        : { playlistId: liked.id, songId: trackId },
    )
  }

  function togglePlaylistTrack(playlist: LibraryPlaylist) {
    const trackId = libraryTrack?.id
    if (!trackId) return
    const index = (songsByPlaylist.get(playlist.id) ?? []).findIndex((item) => item.id === trackId)
    playlistSongs.mutation.mutate(
      index >= 0
        ? { playlistId: playlist.id, index }
        : { playlistId: playlist.id, songId: trackId },
    )
  }

  // All three elements share these. Each ignores events unless it is the one in play: a preview
  // pausing as a library track starts cannot mark that track paused, a stale timeupdate cannot move
  // the seek bar, and the standby library element, which is loading the next track, is not heard
  // from at all until a handover makes it the active one.
  function mediaHandlers(which: 'preview' | Slot) {
    type MediaEvent = SyntheticEvent<HTMLAudioElement>
    const forLibrary = which !== 'preview'
    const inPlay = () =>
      forLibrary
        ? mode.current === 'library' && activeSlot.current === which
        : mode.current === 'preview'
    return {
      onLoadedMetadata: (event: MediaEvent) => {
        if (!inPlay()) return
        setReady(true)
        if (pendingSeek.current) {
          event.currentTarget.currentTime = pendingSeek.current
          pendingSeek.current = 0
        }
        if (!forLibrary) return
        publishPosition(event.currentTarget)
        // A reload after a dropped connection is back, so the status line stops saying it is
        // trying again. Whether it holds is for timeupdate to tell.
        if (networkRetries.current.item) {
          networkRetries.current.reloading = false
          setReconnecting(false)
          const item = libraryCurrent.current
          setNotice(item?.origin === 'deezer' ? 'Deezer account' : LIBRARY_NOTICE)
        }
      },
      onPlay: (event: MediaEvent) => {
        if (!inPlay()) return
        setPlaying(true)
        if (!forLibrary) return
        if (networkRetries.current.item) networkRetries.current.resume = true
        if (!announced.current) {
          announced.current = true
          scrobble(false)
        }
        const element = event.currentTarget
        publishPosition(element)
        // The gain stage exists only once this has run, so the level is applied again after it.
        void routeToAnalyser(element).then(applyVolume)
        // A resume in the last second arms the handover now rather than at the next timeupdate.
        scheduleHandover(element)
      },
      // A track that has started playing ends a run of failures.
      onPlaying: () => {
        if (!inPlay() || !forLibrary) return
        failures.current = 0
      },
      onPause: (event: MediaEvent) => {
        if (!inPlay()) return
        const element = event.currentTarget
        const retries = networkRetries.current
        if (forLibrary && retries.item) {
          // Chromium pauses an element that has just errored: right after a dropped connection
          // (network state idle) and when the reload is refused (no source). That pause is the
          // browser's, not the listener's, who still wants it back playing. The listener's own
          // pause during the wait goes through `toggle`, which records it there.
          if (element.error) return
          retries.resume = false
          setReconnecting(false)
        }
        cancelHandover()
        setPlaying(false)
        saveQueue()
        if (forLibrary) publishPosition(event.currentTarget)
      },
      onSeeked: (event: MediaEvent) => {
        if (!inPlay() || !forLibrary) return
        publishPosition(event.currentTarget)
        // The end has moved, so the wait made for the old position is replaced.
        scheduleHandover(event.currentTarget)
      },
      // At another rate the same seconds of track pass in more or less time.
      onRateChange: (event: MediaEvent) => {
        if (inPlay() && forLibrary) scheduleHandover(event.currentTarget)
      },
      onEnded: (event: MediaEvent) => {
        if (!inPlay()) return
        if (!forLibrary) {
          setPlaying(false)
          continueAfterPreview(false)
          return
        }
        finishTrack(event.currentTarget)
      },
      onTimeUpdate: (event: MediaEvent) => {
        if (!inPlay()) return
        const element = event.currentTarget
        const seconds = element.currentTime
        // Loading a song resets the element to 0 and says so before the seek to where it should
        // be lands on loadedmetadata. A reload after a dropped connection does it every time.
        // That 0 is not where the song is, so it neither moves the bar nor gets saved.
        if (forLibrary && pendingSeek.current) return
        setPosition(seconds)
        if (!forLibrary) return
        // Not while paused: restoring a saved queue seeks a paused element past the threshold.
        if (!element.paused && seconds >= HISTORY_LISTEN_SECONDS) recordPlay()
        // Far enough past where it last dropped that the connection has held.
        const retries = networkRetries.current
        if (retries.item && seconds >= retries.at + NETWORK_RECOVERED_SECONDS) endNetworkRetries()

        if (Math.floor(seconds / QUEUE_SAVE_INTERVAL_SECONDS) !== lastSavedSecond.current) {
          lastSavedSecond.current = Math.floor(seconds / QUEUE_SAVE_INTERVAL_SECONDS)
          saveQueue()
        }

        if (!element.paused) {
          ensurePreload(element)
          prefetchAhead(seconds, element.duration)
        }
        maybeCrossfade(element)
        scheduleHandover(element)
      },
      onDurationChange: (event: MediaEvent) => {
        if (!inPlay()) return
        const { duration } = event.currentTarget
        if (Number.isFinite(duration)) setLength(duration)
        if (forLibrary) publishPosition(event.currentTarget)
      },
      onError: (event: MediaEvent) => {
        if (forLibrary && !inPlay()) {
          // The standby element could not load what it was given. Nothing is skipped for that: the
          // song is loaded the ordinary way when its turn comes, and skipped then if it still fails.
          const held = preload.current
          if (held?.slot === which) preload.current = { ...held, failed: true }
          return
        }
        if (!inPlay()) return
        setReady(false)
        if (forLibrary) {
          // While a reload is waiting the play button stays as it was, so a press or a media key
          // pauses it, rather than pausing an element the screen says is already paused.
          const element = event.currentTarget
          if (retryAfterNetworkError(element)) {
            setPlaying(networkRetries.current.resume)
            return
          }
          setPlaying(false)
          skipUnplayable()
          return
        }
        setPlaying(false)
        const item = previewCurrent.current
        if (!item) return
        if (previewStage.current < 2) {
          previewStage.current += 1
          void loadPreview(item, previewStage.current === 2, previewAutoplay.current)
        } else {
          setNotice('No playable preview available.', 'danger')
          continueAfterPreview(true)
        }
      },
    }
  }

  // Retry is asked for, so a failure is said again even though the last one already was.
  // A retry that lands is cleared by `persistQueue`, like any other save.
  // One at a time: a save can wait up to its deadline, and each press would start another.
  function retryQueueSave() {
    if (retrying.current) return
    retrying.current = true
    setQueueSaving(true)
    if (queueFailureShown.current === 'failed') queueFailureShown.current = null
    void saveQueue(true).finally(() => {
      retrying.current = false
      setQueueSaving(false)
    })
  }

  function submitNewPlaylist(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!libraryTrack) return
    const name = newPlaylistName.trim()
    if (name.length < 1) return
    if (name.length > PLAYLIST_NAME_MAX_LENGTH) return
    createPlaylist.mutate(name)
  }

  return (
    <PlayerContext.Provider
      value={{
        track,
        libraryTrack,
        queue,
        source,
        edited,
        currentIndex,
        playing,
        reconnecting,
        position,
        length,
        shuffle,
        repeat,
        play,
        playCatalog,
        playCatalogFrom,
        fetchingId,
        cancelFetch,
        listen,
        playLibrary,
        playAll,
        shuffleLibrary,
        playDeck,
        playNext,
        addToQueue,
        removeFromQueue,
        moveInQueue,
        clearQueue,
        botStamp,
        applyBotQueue,
        undoBotQueue,
        canUndoBotQueue,
        history,
        clearHistory,
        toggle,
        next: () => next(),
        previous,
        ready,
        volume,
        muted,
        audio: audioElement,
        seek,
        setVolume: changeVolume,
        toggleMute,
        toggleShuffle,
        cycleRepeat,
        liked: {
          isLiked,
          canToggle: canToggleLiked,
          busy: playlistSongs.busy(likedId ?? ''),
          toggle: toggleLikedTrack,
        },
        previewState: (trackId, spotifyId = '') =>
          previewStates.get(previewIdentity({ id: trackId, spotify_id: spotifyId })),
        openPlaylistPicker: openPlaylistDialog,
        notice,
        stop,
        sleep,
        setSleep: startSleep,
        retryQueueSave,
        queueTrouble,
        queueSaving,
      }}
    >
      <LibraryLoadedContext.Provider value={isLibrary}>{children}</LibraryLoadedContext.Provider>
      <footer
        ref={footerRef}
        // The attribute rather than a `hidden` utility: Tailwind's base layer gives it
        // `display: none !important`, so it wins over the footer's own `grid` in any order.
        hidden={hidden}
        data-keyboard-hide=""
        className={cx(footerClassName, !activeTitle && 'max-phone:hidden')}
      >
        {tintArt && <CoverTint art={tintArt} />}
        {/* Left: the cover, what is playing, like. */}
        <div className="flex min-w-0 items-center gap-[12px] text-small max-phone:flex-1 max-phone:gap-[10px] [&_a:hover]:underline">
          {/* Now Playing is for library tracks only, so a preview's thumbnail stays a picture.
              On a phone this is the mini player's way in besides the title. */}
          {isLibrary ? (
            <Link
              to="/now-playing"
              aria-label="Open Now Playing"
              className="cover-link shrink-0"
              data-playing={playing}
            >
              {cover}
            </Link>
          ) : (
            cover
          )}
          <span className="min-w-0">
            <strong className="block truncate text-body font-semibold">{titleNode}</strong>
            {activeArtist && (
              <small className="mt-[3px] block truncate text-small text-muted max-phone:mt-[1px] max-phone:max-w-full max-phone:leading-[1.3]">
                {artistNode}
                {activeAlbum && (
                  <span>
                    {' · '}
                    {albumNode}
                  </span>
                )}
              </small>
            )}
          </span>
          {isLibrary && (
            <IconButton
              active={isLiked}
              // The label already says which way the press goes, so a pressed state on top of it
              // would be read out twice.
              aria-pressed={undefined}
              aria-label={
                isLiked ? `Remove ${activeTitle} from liked` : `Add ${activeTitle} to liked`
              }
              className="max-phone:hidden"
              disabled={!canToggleLiked || playlistSongs.busy(likedPlaylist.data?.id ?? '')}
              size="compact"
              onClick={() => toggleLikedTrack()}
            >
              <ThumbsUp size={16} fill={isLiked ? 'currentColor' : 'none'} />
            </IconButton>
          )}
        </div>
        {/* Middle: the transport, with the progress bar under it. On a phone only play and next
            stay, and the bar leaves the row to run along the player's top edge, where the
            handwritten rules in style.css draw its track from --progress. */}
        <div className="playback-controls flex flex-col items-center gap-[6px] max-phone:contents">
          <div className="flex items-center gap-[8px] text-muted max-phone:gap-[2px]">
            {isLibrary && (
              <IconButton
                active={shuffle}
                size="compact"
                aria-label="Shuffle"
                className="max-phone:hidden"
                onClick={toggleShuffle}
              >
                <Shuffle size={16} />
              </IconButton>
            )}
            {isLibrary ? (
              <IconButton
                size="compact"
                className="max-phone:hidden"
                aria-label="Previous track"
                onClick={previous}
              >
                <SkipBack size={17} fill="currentColor" />
              </IconButton>
            ) : (
              <IconButton
                size="compact"
                className="max-phone:hidden"
                aria-label="Restart preview"
                disabled={!ready}
                onClick={() => {
                  const element = previewAudio.current
                  if (element) {
                    element.currentTime = 0
                    void element
                      .play()
                      .catch(() => setNotice('Press play when you are ready.', 'info'))
                  }
                }}
              >
                <RotateCcw size={16} />
              </IconButton>
            )}
            <button
              type="button"
              data-ui="icon-button"
              data-variant="play"
              className="inline-flex size-[38px] shrink-0 items-center justify-center rounded-pill border-0 bg-accent p-0 text-accent-ink coarse:min-h-11 coarse:min-w-11 max-phone:size-[44px] max-phone:bg-transparent max-phone:text-text"
              aria-label={playLabel({ playing, reconnecting }, !isLibrary)}
              title={reconnecting ? RECONNECTING_NOTICE : undefined}
              disabled={!activeTitle}
              onClick={toggle}
            >
              <PlayIcon playing={playing} reconnecting={reconnecting} size={18} filled />
            </button>
            {isLibrary && (
              <IconButton
                size="compact"
                className="max-phone:size-[44px]"
                aria-label="Next track"
                onClick={() => next()}
              >
                <SkipForward size={17} fill="currentColor" />
              </IconButton>
            )}
            {isLibrary && (
              <IconButton
                active={repeat !== 'off'}
                size="compact"
                className="max-phone:hidden"
                aria-label={`Repeat ${repeat}`}
                onClick={cycleRepeat}
              >
                <Repeat size={16} />
                {repeat === 'one' && (
                  <small className="absolute mt-[5px] block translate-x-[7px] translate-y-[7px] text-micro text-accent">
                    1
                  </small>
                )}
              </IconButton>
            )}
          </div>
          <div className="flex w-full max-w-[520px] items-center gap-[10px] text-tiny text-faint tabular-nums max-phone:contents">
            <span className="w-[36px] shrink-0 text-right max-phone:hidden">
              {durationText(position)}
            </span>
            <input
              className="h-[16px] min-w-0 flex-1 appearance-none bg-transparent accent-accent max-phone:absolute max-phone:top-[-6px] max-phone:left-[8px] max-phone:m-0 max-phone:block max-phone:h-[13px] max-phone:w-[calc(100%-16px)] max-phone:flex-none max-phone:disabled:opacity-60"
              aria-label={isLibrary ? 'Playback position' : 'Preview position'}
              type="range"
              min="0"
              max={seekMax}
              step="0.1"
              value={Math.min(position, seekMax)}
              disabled={!ready}
              style={seekStyle}
              onChange={(event) => seek(Number(event.target.value))}
            />
            <span className="w-[36px] shrink-0 max-phone:hidden">{durationText(length)}</span>
          </div>
        </div>
        {/* Right: playlist, queue, volume, expand, and the close that ends playback. A phone
            keeps only the close. */}
        <div className="flex items-center justify-end gap-[4px] text-muted max-phone:contents">
          {isLibrary && (
            <IconButton
              aria-label={`Add ${activeTitle} to a playlist`}
              className="max-phone:hidden"
              disabled={!isLibrary}
              size="compact"
              onClick={() => openPlaylistDialog()}
            >
              <Plus size={17} />
            </IconButton>
          )}
          {isLibrary && (
            // The queue lives on Now Playing, so this is a link there.
            <Link
              data-ui="icon-button"
              className={iconButtonClassName(false, 'shrink-0 max-phone:hidden', 'compact')}
              aria-label="Queue"
              to="/now-playing"
            >
              <ListMusic size={17} />
            </Link>
          )}
          <IconButton
            size="compact"
            className="max-phone:hidden"
            aria-label={`${muted ? 'Unmute' : 'Mute'}${isLibrary ? '' : ' preview'}`}
            onClick={toggleMute}
          >
            {muted || volume === 0 ? <VolumeX size={17} /> : <Volume2 size={17} />}
          </IconButton>
          <input
            className="mx-[2px] h-[16px] w-[90px] appearance-none bg-transparent accent-accent max-tablet:w-[56px] max-phone:hidden"
            type="range"
            aria-label={isLibrary ? 'Volume' : 'Preview volume'}
            min="0"
            max="1"
            step="0.01"
            value={muted ? 0 : volume}
            style={volumeStyle}
            onChange={(event) => changeVolume(Number(event.target.value))}
          />
          {isLibrary && (
            // The cover beside the title is the link. This icon shows only where the cover does
            // too, so it is a second way to click, not a second stop for a keyboard or a reader.
            <Link
              data-ui="icon-button"
              className={iconButtonClassName(
                false,
                'shrink-0 max-tablet:hidden max-phone:hidden',
                'compact',
              )}
              aria-hidden="true"
              tabIndex={-1}
              to="/now-playing"
            >
              <Maximize2 size={16} />
            </Link>
          )}
          {(track || libraryTrack) && (
            <IconButton
              size="compact"
              className="max-phone:size-[44px]"
              aria-label={isLibrary ? 'Close player' : 'Close preview'}
              onClick={stop}
            >
              <X size={16} />
            </IconButton>
          )}
        </div>
      </footer>
      {/* Outside the footer. Now Playing, the Listening room and the on-screen keyboard hide that
          bar with `display: none`, and a phone pauses media inside a hidden bar when it locks. */}
      <div className="playback-audio">
        <audio
          ref={previewAudio}
          className="preview-audio"
          preload="metadata"
          {...mediaHandlers('preview')}
        />
        {/* Two, swapping roles: `data-role` says which plays and which holds the next track. */}
        <audio ref={libraryA} className="library-audio" preload="metadata" {...mediaHandlers(0)} />
        <audio ref={libraryB} className="library-audio" preload="metadata" {...mediaHandlers(1)} />
      </div>
      {/* Outside the footer, which Now Playing hides: `display: none` on an ancestor would take the
          open dialog with it, and the page's Add to playlist button opens this one. */}
      {isLibrary && (
        <PlaylistPicker
          dialogRef={playlistDialog}
          onClose={closePlaylistDialog}
          onClosed={() => setPickerOpen(false)}
          trackId={libraryTrack?.id ?? ''}
          trackTitle={activeTitle ?? 'this track'}
          trackArt={activeArt}
          search={playlistSearch}
          onSearch={setPlaylistSearch}
          loading={allPlaylists.isLoading}
          loadError={allPlaylists.isError ? allPlaylists.error.message : undefined}
          rows={availablePlaylists.map((playlist) => ({
            playlist,
            songs: songsByPlaylist.get(playlist.id),
            failed: failedPlaylists.has(playlist.id),
            busy: playlistSongs.busy(playlist.id),
          }))}
          matching={matchingPlaylists.length}
          limit={PICKER_ROWS}
          blocked={createBusy}
          expanded={expandedPlaylist}
          onExpand={setExpandedPlaylist}
          onRetry={(playlistId) =>
            void playlistDetails[
              availablePlaylists.findIndex((playlist) => playlist.id === playlistId)
            ]?.refetch()
          }
          onToggleTrack={togglePlaylistTrack}
          onRemoveSong={(playlistId, index) => playlistSongs.mutation.mutate({ playlistId, index })}
          newName={newPlaylistName}
          onNewName={setNewPlaylistName}
          onCreate={submitNewPlaylist}
          createBusy={createBusy}
          changeError={playlistSongs.mutation.error?.message || createPlaylist.error?.message}
        />
      )}
    </PlayerContext.Provider>
  )
}

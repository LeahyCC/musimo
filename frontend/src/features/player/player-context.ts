// The player's context, its hook and the types components read from it.
import { createContext, useContext } from 'react'

import { useRouterState } from '@tanstack/react-router'

import type { LibraryTrack, MusicResult } from '../../api'
import type { DeezerListen } from './account-play'
import type { HistoryEntry } from './play-history'
import type { QueueTrouble } from './player-notices'
import type { SleepChoice, SleepStatus } from './sleep-timer'

export type RepeatMode = 'off' | 'all' | 'one'
export type BotQueueAction = 'play' | 'next' | 'append' | 'replace'
export type PreviewState = 'finding' | 'none' | 'ready'
export type LikedControl = {
  isLiked: boolean
  canToggle: boolean
  busy: boolean
  toggle: () => void
}
export type Playback = {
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
  /** The song in the player is still being fetched, so nothing is heard yet. */
  loading: boolean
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
export const PlayerContext = createContext<Playback>({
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
  loading: false,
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
export const LibraryLoadedContext = createContext(false)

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

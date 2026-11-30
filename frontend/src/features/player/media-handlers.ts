// Builds the event handler props for the preview <audio> element and the two library slots.
import type { RefObject, SyntheticEvent } from 'react'

import type { LibraryTrack, MusicResult } from '../../api'
import type { ToastAction, ToastTone } from '../../ui'
import { routeToAnalyser } from './audio-graph'
import { NETWORK_RECOVERED_SECONDS } from './network-retry'
import { HISTORY_LISTEN_SECONDS } from './play-history'
import type { NetworkRetries, Preload, Slot } from './player'
import { LIBRARY_NOTICE } from './player-notices'

/** The queue is saved each time the playing position crosses a multiple of this. */
const QUEUE_SAVE_INTERVAL_SECONDS = 10

type MediaEvent = SyntheticEvent<HTMLAudioElement>

/**
 * What the handlers call. Refs and functions, never values read at render, so each handler sees
 * the state as it is when its event fires.
 */
export type MediaHandlerDeps = {
  mode: RefObject<'preview' | 'library'>
  activeSlot: RefObject<Slot>
  pendingSeek: RefObject<number>
  networkRetries: RefObject<NetworkRetries>
  libraryCurrent: RefObject<LibraryTrack | null>
  previewCurrent: RefObject<MusicResult | null>
  previewStage: RefObject<number>
  previewAutoplay: RefObject<boolean>
  announced: RefObject<boolean>
  failures: RefObject<number>
  lastSavedSecond: RefObject<number>
  preload: RefObject<Preload | null>
  setReady: (ready: boolean) => void
  setPlaying: (playing: boolean) => void
  setReconnecting: (reconnecting: boolean) => void
  setPosition: (seconds: number) => void
  setLength: (seconds: number) => void
  setNotice: (text: string, tone?: ToastTone, action?: ToastAction) => void
  publishPosition: (element: HTMLAudioElement) => void
  scrobble: (submission: boolean) => void
  applyVolume: () => void
  scheduleHandover: (element: HTMLAudioElement) => void
  cancelHandover: () => void
  saveQueue: (announce?: boolean) => Promise<boolean>
  continueAfterPreview: (failed: boolean) => void
  finishTrack: (finished: HTMLAudioElement) => void
  recordPlay: () => void
  endNetworkRetries: () => void
  ensurePreload: (active: HTMLAudioElement) => void
  prefetchAhead: (seconds: number, length: number) => void
  maybeCrossfade: (active: HTMLAudioElement) => void
  retryAfterNetworkError: (element: HTMLAudioElement) => boolean
  skipUnplayable: () => void
  loadPreview: (item: MusicResult, fallback: boolean, autoplay?: boolean) => Promise<void>
}

// All three elements share these. Each ignores events unless it is the one in play: a preview
// pausing as a library track starts cannot mark that track paused, a stale timeupdate cannot move
// the seek bar, and the standby library element, which is loading the next track, is not heard
// from at all until a handover makes it the active one.
export function createMediaHandlers(which: 'preview' | Slot, deps: MediaHandlerDeps) {
  const {
    mode,
    activeSlot,
    pendingSeek,
    networkRetries,
    libraryCurrent,
    previewCurrent,
    previewStage,
    previewAutoplay,
    announced,
    failures,
    lastSavedSecond,
    preload,
    setReady,
    setPlaying,
    setReconnecting,
    setPosition,
    setLength,
    setNotice,
    publishPosition,
    scrobble,
    applyVolume,
    scheduleHandover,
    cancelHandover,
    saveQueue,
    continueAfterPreview,
    finishTrack,
    recordPlay,
    endNetworkRetries,
    ensurePreload,
    prefetchAhead,
    maybeCrossfade,
    retryAfterNetworkError,
    skipUnplayable,
    loadPreview,
  } = deps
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

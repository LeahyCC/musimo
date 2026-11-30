// The sleep timer: what it was set to, how long it has left, and pausing playback when it runs out.
import { useRef, useState } from 'react'
import type { RefObject } from 'react'

import type { LibraryTrack } from '../../api'
import { MINUTE_MS, SECOND_MS } from '../../lib/time'
import type { ToastAction, ToastTone } from '../../ui'
import { secondsLeft } from './handover'
import type { RepeatMode } from './player-context'
import { SLEEP_CANCELLED_NOTICE, SLEEP_ENDED_NOTICE } from './player-notices'
import { sleepChoiceLabel } from './sleep-timer'
import type { SleepChoice, SleepStatus } from './sleep-timer'

const SECONDS_PER_MINUTE = 60

type SleepTimer = { choice: SleepChoice; endsAt: number }

/** What the sleep timer needs from the player. The functions are this render's, like the refs. */
type SleepTimerDeps = {
  mode: RefObject<'preview' | 'library'>
  indexRef: RefObject<number>
  queueRef: RefObject<LibraryTrack[]>
  // Only the element of a crossfade is touched here; the rest of it is the player's.
  fadingOut: RefObject<{ element: HTMLAudioElement } | null>
  library: () => HTMLAudioElement | null
  elements: () => (HTMLAudioElement | null)[]
  queue: LibraryTrack[]
  currentIndex: number
  position: number
  length: number
  repeat: RepeatMode
  setNotice: (text: string, tone?: ToastTone, action?: ToastAction) => void
  applyVolume: () => void
  cancelHandover: () => void
  ensureTicking: () => void
  loadLibrary: (index: number, autoplay?: boolean, seek?: number) => void
  next: (autoplay?: boolean) => void
  saveQueue: (announce?: boolean) => Promise<boolean>
}

export function useSleepTimer({
  mode,
  indexRef,
  queueRef,
  fadingOut,
  library,
  elements,
  queue,
  currentIndex,
  position,
  length,
  repeat,
  setNotice,
  applyVolume,
  cancelHandover,
  ensureTicking,
  loadLibrary,
  next,
  saveQueue,
}: SleepTimerDeps) {
  // The sleep timer, and the level its last five seconds have brought everything down to.
  const sleepRef = useRef<SleepTimer | null>(null)
  const sleepGain = useRef(1)
  // What the timer was set to, and for a minutes timer the whole seconds it has left. The running
  // timer itself is `sleepRef`; these two exist to redraw the control.
  const [sleepChoice, setSleepChoice] = useState<SleepChoice | null>(null)
  const [sleepLeft, setSleepLeft] = useState(0)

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

  return {
    sleepRef,
    sleepGain,
    setSleepLeft,
    sleep,
    sleepEndsAfterTrack,
    sleepAtTrackEnd,
    sleepPause,
    clearSleep,
    startSleep,
    sleepSecondsLeft,
  }
}

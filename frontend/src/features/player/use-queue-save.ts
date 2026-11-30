// Saves the queue to the server, and keeps the page saying so while saves fail.
import { useRef, useState } from 'react'
import type { Dispatch, RefObject, SetStateAction } from 'react'

import type { LibraryTrack } from '../../api'
import { SECOND_MS } from '../../lib/time'
import type { ToastAction, ToastTone } from '../../ui'
import { CHOSEN_KEY, placeKey, withListener } from '../listener/identity'
import {
  LIBRARY_NOTICE,
  QUEUE_REPLACED,
  QUEUE_SAVE_FAILED,
  type QueueTrouble,
} from './player-notices'
import { forget, remember } from './player-storage'
import { encodeChosen } from './queue-model'
import { HTTP_CONFLICT, type QueueSave, QueueWriter } from './queue-writer'
import type { Deck } from './shuffle-deck'

/** What queue saving needs from the player. The functions are this render's, like the refs. */
type QueueSaveDeps = {
  mode: RefObject<'preview' | 'library'>
  libraryCurrent: RefObject<LibraryTrack | null>
  queueRef: RefObject<LibraryTrack[]>
  deck: RefObject<Deck | null>
  chosen: RefObject<Set<LibraryTrack>>
  pendingSeek: RefObject<number>
  toasts: RefObject<Map<string, () => void>>
  library: () => HTMLAudioElement | null
  writeDeck: (value: Deck | null, queueIds: string[]) => void
  setNotice: (text: string, tone?: ToastTone, action?: ToastAction) => void
  setNoticeText: Dispatch<SetStateAction<string>>
}

export function useQueueSave({
  mode,
  libraryCurrent,
  queueRef,
  deck,
  chosen,
  pendingSeek,
  toasts,
  library,
  writeDeck,
  setNotice,
  setNoticeText,
}: QueueSaveDeps) {
  // Bumped on every queue save so an older response cannot count as the latest one.
  const queueSave = useRef(0)
  const queueWriter = useRef<QueueWriter | null>(null)
  // The queue saves itself every 10 seconds while music plays, so a server that is down would
  // raise the same toast each time. It is said once per kind, until a save goes through again.
  // This only gates the toast; `queueTrouble` is what the page shows.
  const queueFailureShown = useRef<QueueTrouble>(null)
  // Kept apart from `notice`: the next song or a reconnect replaces that line, and the strip must
  // not go with it while saves are still failing.
  const [queueTrouble, setQueueTrouble] = useState<QueueTrouble>(null)
  // A Retry in flight. The ref is what stops a second press in the same tick, before the state
  // has redrawn the button as disabled.
  const [queueSaving, setQueueSaving] = useState(false)
  const retrying = useRef(false)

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

  return {
    queueSave,
    queueWriter,
    queueTrouble,
    queueSaving,
    queueSaveFailed,
    persistQueue,
    clearQueueTrouble,
    saveQueue,
    saveChosen,
    retryQueueSave,
  }
}

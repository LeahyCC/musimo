// The confirm and apply flow for a proposal: edits, keeping a list, play, queue and save.
import type { Dispatch, RefObject, SetStateAction } from 'react'

import type { QueryClient } from '@tanstack/react-query'

import { api, botSelectionSchema } from '../../api'
import type { BotReply, LibraryTrack } from '../../api'
import type { BotQueueAction, usePlayer } from '../player/player'
import {
  COMMIT_TIMEOUT,
  EDIT_TIMEOUT,
  previewOf,
  QUEUE_MOVED,
  RECONCILE_DELAY,
  RECORDED,
  REVISION_GONE,
  shownReply,
} from './bot-chat-state'
import type {
  Applied,
  Attempt,
  Command,
  EditAttempt,
  NewEntry,
  Preview,
  Problem,
} from './bot-chat-state'
import { explainFailure } from './bot-replies'
import type { BotFailure } from './bot-replies'
import type { ChatOutcome } from './pet-mood'
import { editNote, staleGone, staleLines } from './preview-text'
import {
  commitProposal,
  createProposal,
  editProposal,
  idChanges,
  intentFromReply,
  newOperationId,
  ProposalError,
  readProposal,
  unavailableSongs,
  UnknownOutcome,
} from './proposals'
import type { CommitReply, EditReply, ProposalEdit, ProposalReply } from './proposals'

/** The provider's state, setters and refs the flow reads and writes. Each render passes its own,
 *  so the functions see the same values they did when they lived in the provider. */
export type BotCommitArgs = {
  client: QueryClient
  latestPlayer: RefObject<ReturnType<typeof usePlayer>>
  reply: BotReply | null
  setReply: Dispatch<SetStateAction<BotReply | null>>
  pins: string[]
  stamp: string
  setStamp: Dispatch<SetStateAction<string>>
  setProblem: Dispatch<SetStateAction<Problem | null>>
  setSavedAs: Dispatch<SetStateAction<string[]>>
  setApplied: Dispatch<SetStateAction<Applied | null>>
  setThinking: Dispatch<SetStateAction<boolean>>
  setStartedAt: Dispatch<SetStateAction<number | null>>
  setApplying: Dispatch<SetStateAction<boolean>>
  setConfirming: Dispatch<SetStateAction<boolean>>
  request: RefObject<AbortController | null>
  serial: RefObject<number>
  latestPreview: RefObject<Preview | null>
  committing: RefObject<boolean>
  attempt: RefObject<Attempt | null>
  editAttempt: RefObject<EditAttempt | null>
  sent: RefObject<Set<string>>
  cleared: RefObject<number>
  repeatCommand: RefObject<Command | null>
  lastPrompt: RefObject<string | undefined>
  push: (entry: NewEntry) => number
  showPreview: (next: Preview | null, pinned?: readonly string[]) => void
  landed: (mood: ChatOutcome) => void
  fail: (failure: BotFailure, prompt?: string) => void
  presented: (made: ProposalReply) => void
}

export function useBotCommit({
  client,
  latestPlayer,
  reply,
  setReply,
  pins,
  stamp,
  setStamp,
  setProblem,
  setSavedAs,
  setApplied,
  setThinking,
  setStartedAt,
  setApplying,
  setConfirming,
  request,
  serial,
  latestPreview,
  committing,
  attempt,
  editAttempt,
  sent,
  cleared,
  repeatCommand,
  lastPrompt,
  push,
  showPreview,
  landed,
  fail,
  presented,
}: BotCommitArgs) {
  /**
   * One edit of the open revision, and if no answer came, the same one again once before giving up.
   * The operation id belongs to the press that made it and is given here: it is kept until the
   * answer is definite, so the server returns its first revision instead of adding or removing
   * twice, and Check again after an unknown outcome sends that same id. A later press makes its own,
   * even for the same edit of the same revision. Nothing here decides which songs change.
   */
  async function runEdit(
    at: Preview,
    change: ProposalEdit,
    operationId: string,
    signal: AbortSignal,
  ): Promise<EditReply> {
    const sending: EditAttempt = { edit: change, preview: at, operationId }
    editAttempt.current = sending
    const ask = () =>
      editProposal(
        at.id,
        at.revision,
        sending.operationId,
        change,
        AbortSignal.any([signal, AbortSignal.timeout(EDIT_TIMEOUT)]),
      )
    try {
      let done: EditReply
      try {
        done = await ask()
      } catch (problem) {
        if (!(problem instanceof UnknownOutcome) || signal.aborted) throw problem
        await new Promise((resolve) => setTimeout(resolve, RECONCILE_DELAY))
        done = await ask()
      }
      if (editAttempt.current === sending) editAttempt.current = null
      return done
    } catch (problem) {
      // Only a definite refusal ends the attempt. Without an answer it is asked again, same id.
      // An edit that was superseded leaves alone the attempt of the one that replaced it.
      if (!(problem instanceof UnknownOutcome) && editAttempt.current === sending)
        editAttempt.current = null
      throw problem
    }
  }

  /** An edit got no answer: the card offers Check again with its id, and nothing else starts. */
  function holdEdit() {
    const open = editAttempt.current
    // Never expected, since the attempt is kept for exactly this, but a hold with no id to send
    // could not be ended from the card, so it offers the current revision instead.
    setProblem(open ? { kind: 'unknown', what: 'edit', attempt: open } : { kind: 'changed' })
    landed('sorry')
  }

  /** Starts a request that supersedes any other. The one before is aborted and its waiting state
   *  cleared here, since its own cleanup is skipped once it is superseded. */
  function begin() {
    request.current?.abort()
    // Nothing else starts while an edit waits to be asked again; one that does ends that edit.
    editAttempt.current = null
    setThinking(false)
    setStartedAt(null)
    const id = ++serial.current
    const controller = new AbortController()
    request.current = controller
    return { id, controller }
  }

  /** Runs one server step that ends in a card, under the same cancel and supersede rules as a
   *  chat request. Null when it was cancelled or superseded, or failed (and said so). A failure
   *  offers Send again with the last request, unless the step is not that request's to repeat. */
  async function working<T>(
    run: (signal: AbortSignal) => Promise<T>,
    again: { prompt: string | undefined; during: 'request' | 'apply' } = {
      prompt: lastPrompt.current,
      during: 'request',
    },
  ): Promise<T | null> {
    const { id, controller } = begin()
    setApplying(true)
    try {
      const done = await run(controller.signal)
      return id === serial.current ? done : null
    } catch (problem) {
      if (id === serial.current)
        fail(
          explainFailure(
            problem instanceof Error ? problem.message : 'Request failed.',
            again.during,
          ),
          again.prompt,
        )
      return null
    } finally {
      if (id === serial.current) {
        setApplying(false)
        request.current = null
      }
    }
  }

  /** A kept song has left the library since the card read its revision, so the server refused the
   *  request (`unknown_song`). Reading the revision again lists which songs, and the card then
   *  shows what it shows for any song the library lost, with Refresh preview. False when the read
   *  finds none, or finds another revision. */
  async function learnMissing(at: Preview, signal: AbortSignal): Promise<boolean> {
    try {
      const read = await readProposal(at.id, signal)
      if (signal.aborted || read.proposal.revision !== at.revision || !read.missing_ids.length)
        return false
      const kept = reply
      if (kept) setReply(shownReply(kept, read))
      const here = new Set(read.proposal.ids)
      showPreview(
        previewOf(read),
        pins.filter((pin) => here.has(pin)),
      )

      push({
        kind: 'note',
        text: 'Some songs in this preview left your library. Refresh the preview to leave them out.',
      })
      landed('sorry')
      return true
    } catch {
      return false
    }
  }

  /** A call on the open revision. When that revision is gone or no longer the latest, the call
   *  was not made: the card says the preview changed and offers Refresh preview, and no new
   *  proposal is made in its place. With no answer at all the outcome is unknown, and the same
   *  operation id is asked again from the card. */
  function onOpenRevision<T>(run: (signal: AbortSignal) => Promise<T>) {
    return async (signal: AbortSignal): Promise<T | null> => {
      try {
        return await run(signal)
      } catch (problem) {
        if (signal.aborted) return null
        if (problem instanceof ProposalError && REVISION_GONE.includes(problem.code)) {
          setProblem({ kind: 'changed' })
          landed('sorry')
          return null
        }

        if (problem instanceof UnknownOutcome) {
          holdEdit()
          return null
        }
        const unplayable = unavailableSongs(problem)
        if (unplayable) {
          setProblem({ kind: 'unavailable', songs: unplayable })
          landed('sorry')
          return null
        }

        if (problem instanceof ProposalError && problem.code === 'unknown_song') {
          // A kept song left the library after this revision was read. Reading it again names
          // which, and the card then offers Refresh preview.
          const at = latestPreview.current
          if (at && (await learnMissing(at, signal))) return null
        }
        // A definite refusal: nothing was edited, so a Check again that got one holds no longer.
        setProblem((now) => (now?.kind === 'unknown' && now.what === 'edit' ? null : now))
        throw problem
      }
    }
  }

  /**
   * Another set, one more song, or a song fewer, as the next revision of the open proposal. The
   * server picks and keeps the songs; the card then shows its revision. Under the same cancel and
   * supersede rules as any request. Each press makes its own operation id; only Check again, which
   * passes the attempt that got no answer, sends an id again.
   */
  async function editPreview(change: ProposalEdit, again?: EditAttempt): Promise<boolean> {
    // Check again asks about the revision the first attempt was sent against.
    const at = again?.preview ?? latestPreview.current
    if (!reply || !at || committing.current) return false
    const kept = reply
    const operationId = again?.operationId ?? newOperationId()
    const made = await working(
      onOpenRevision((signal) => runEdit(at, change, operationId, signal)),
      {
        prompt: undefined,
        during: 'apply',
      },
    )
    if (!made) return false
    attempt.current = null
    // A song the server dropped because the library lost it is said apart from the edit, so it is
    // not also counted as one the edit removed (the card may still have shown it).
    const lost = new Set(made.proposal.dropped_ids)
    const before = kept.tracks.map((track) => track.id).filter((song) => !lost.has(song))
    setReply(shownReply(kept, made))
    // Another set sent the pins, so the server's are the card's. An add or a remove cannot carry a
    // pin the server has not seen yet, so the card keeps its own that are still in the list: a pin
    // on a song that was removed goes with it.
    const here = new Set(made.proposal.ids)
    showPreview(
      previewOf(made),
      change.kind === 'another' ? undefined : pins.filter((pin) => here.has(pin)),
    )
    setApplied(null)
    push({
      kind: 'note',
      text: editNote(
        change.kind,
        idChanges(before, made.proposal.ids),
        change.kind === 'another' ? change.pinnedIds?.length : 0,
        made.proposal.dropped_ids.length,
      ),
    })
    // A remove draws nothing, so nothing new was shown. The server counts it the same way.
    if (change.kind !== 'remove' && made.proposal.intent.scope === 'library') presented(made)
    landed('happy')
    return true
  }

  /** Stores the card's exact list as a revision. A restored card, or one with a song taken out,
   *  has no server revision yet, and nothing is confirmed until it has. */
  async function keepList(songs: readonly LibraryTrack[]): Promise<boolean> {
    if (!reply) return false
    const kept = reply
    const made = await working((signal) =>
      createProposal(
        intentFromReply(
          kept,
          { proposalIds: [], queueIds: [] },
          songs.map((song) => song.id),
        ),
        signal,
      ),
    )
    if (!made) return false
    setReply(shownReply(kept, made))
    showPreview(previewOf(made))
    return true
  }

  /** Play, queue and save all confirm the stored revision. With none yet, the first press makes
   *  the preview, and the person confirms what they can now see. */
  async function confirm(command: Command, repeat = false): Promise<boolean> {
    if (!reply || committing.current) return false
    const open = latestPreview.current
    if (!open) {
      if (await keepList(reply.tracks))
        push({ kind: 'note', text: 'I made a preview of this list first. Check it, then confirm.' })
      return false
    }
    return commit(command, open, reply.tracks, repeat)
  }

  /**
   * Sends one confirmation for the stored revision. The operation id is made once per press and
   * reused when no answer arrives, so the server returns its first receipt instead of doing it
   * twice. Nothing is queued before the server has recorded the commit, and the player is given
   * the receipt's ids, not the result of a new search.
   */
  async function commit(
    command: Command,
    at: Preview,
    tracks: readonly LibraryTrack[],
    repeat: boolean,
  ): Promise<boolean> {
    committing.current = true
    setConfirming(true)
    setProblem(null)
    const epoch = cleared.current
    const what = command.kind === 'playlist' ? 'save' : 'queue'
    const key = `${at.id}:${at.revision}:${command.kind}`
    // True once the server has the confirmation, so nothing after it may say "nothing happened".
    let recorded = false
    try {
      if (command.kind === 'queue' && latestPlayer.current.botStamp() !== stamp)
        throw new Error(QUEUE_MOVED)
      const open = attempt.current
      const again =
        open?.preview.id === at.id &&
        open.preview.revision === at.revision &&
        open.command.kind === command.kind
      if (!again) attempt.current = { command, preview: at, operationId: newOperationId(), repeat }
      const sending = attempt.current
      if (!sending) return false
      const done = await confirmOnce(sending, repeat || sent.current.has(key))
      attempt.current = null
      sent.current.add(key)
      recorded = true
      if (command.kind === 'playlist') {
        void client.invalidateQueries({ queryKey: ['library-playlists'] })
        const name = done.receipt.playlist_name ?? command.name
        if (epoch === cleared.current) setSavedAs((old) => [...old, name])
        push({ kind: 'note', text: `Saved as the playlist “${name}”.` })
        landed('happy')
        return true
      }
      const byId = new Map(tracks.map((track) => [track.id, track]))
      const exact: LibraryTrack[] = []
      for (const id of done.receipt.ids) {
        const song = byId.get(id)
        if (song) exact.push(song)
      }

      if (exact.length !== done.receipt.ids.length) {
        // The receipt names a song the card does not hold. The queue is left alone rather than
        // given a different list, and the card says the confirmation is on record.
        setProblem({ kind: 'recorded' })
        landed('sorry')
        return false
      }
      latestPlayer.current.applyBotQueue(exact, command.action, stamp)
      setStamp(latestPlayer.current.botStamp())
      if (epoch === cleared.current)
        setApplied({ action: command.action, count: exact.length, undo: 'ready' })
      landed('happy')
      return true
    } catch (problem) {
      if (problem instanceof UnknownOutcome) {
        // Neither done nor not done. The same id is asked again; no new attempt is offered.
        setProblem({ kind: 'unknown', what })
        landed('sorry')
        return false
      }
      attempt.current = null
      if (problem instanceof ProposalError && problem.code === 'proposal_stale') {
        setProblem({
          kind: 'stale',
          changes: staleLines(problem.fields, tracks),
          gone: staleGone(problem.fields),
        })
        landed('sorry')
        return false
      }

      if (problem instanceof ProposalError && problem.code === 'already_committed') {
        repeatCommand.current = command
        setProblem({ kind: 'repeat', what })
        return false
      }
      const message = problem instanceof Error ? problem.message : 'Could not apply selection.'
      if (command.kind === 'queue')
        push({ kind: 'note', text: `You pressed ${ACTION_NOTE[command.action]}` })
      const failure = explainFailure(message, 'apply')
      fail(
        recorded ? { ...failure, text: `${RECORDED} ${failure.text}` } : failure,
        command.kind === 'queue' ? lastPrompt.current : undefined,
      )

      return false
    } finally {
      committing.current = false
      setConfirming(false)
    }
  }

  /** One confirmation, and if no answer came, the same one again once before giving up. */
  async function confirmOnce(sending: Attempt, repeat: boolean): Promise<CommitReply> {
    const ask = () =>
      commitProposal(
        sending.preview.id,
        {
          revision: sending.preview.revision,
          operationId: sending.operationId,
          target:
            sending.command.kind === 'playlist'
              ? { kind: 'playlist', name: sending.command.name.trim() }
              : { kind: 'queue' },
          repeat,
        },
        AbortSignal.timeout(COMMIT_TIMEOUT),
      )
    try {
      return await ask()
    } catch (problem) {
      if (!(problem instanceof UnknownOutcome)) throw problem
      await new Promise((resolve) => setTimeout(resolve, RECONCILE_DELAY))
      return ask()
    }
  }

  async function apply(action: BotQueueAction, singleId?: string) {
    if (!reply) return
    if (!singleId) {
      await confirm({ kind: 'queue', action })
      return
    }
    // One song, played at once from its menu. It is not a generated list, so there is no preview
    // to confirm; the server rechecks that one id the way it always has.
    const { id, controller } = begin()
    setApplying(true)
    try {
      const checked = await api('music-bot/validate', botSelectionSchema, {
        method: 'POST',
        signal: controller.signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ids: [singleId],
          plan: reply.plan,
          reference_id: reply.reference_id,
          current_id: reply.current_id,
        }),
      })
      if (id !== serial.current) return
      latestPlayer.current.applyBotQueue(checked.tracks, action, stamp)
      setStamp(latestPlayer.current.botStamp())
      setApplied({ action, count: checked.tracks.length, undo: 'ready' })
      landed('happy')
    } catch (problem) {
      if (id !== serial.current) return
      const message = problem instanceof Error ? problem.message : 'Could not apply selection.'
      push({ kind: 'note', text: `You pressed ${ACTION_NOTE[action]} on one song` })
      fail(explainFailure(message, 'apply'), lastPrompt.current)
    } finally {
      if (id === serial.current) {
        setApplying(false)
        request.current = null
      }
    }
  }

  async function save(playlist: string): Promise<boolean> {
    if (!playlist.trim()) return false
    return confirm({ kind: 'playlist', name: playlist.trim() })
  }

  return {
    runEdit,
    holdEdit,
    working,
    onOpenRevision,
    editPreview,
    keepList,
    confirm,
    apply,
    save,
  }
}

const ACTION_NOTE: Record<BotQueueAction, string> = {
  play: 'Play',
  next: 'Play next',
  append: 'Add to queue',
  replace: 'Replace upcoming',
}

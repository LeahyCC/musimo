// What the card does to its own preview: refresh, reload, remove a song, pin, another set, add a
// song and undo. Every server call here runs inside the confirm flow's `working`, so it is
// cancelled and superseded by the same rules as any other request.
import type { Dispatch, SetStateAction } from 'react'

import { previewOf, REVISION_GONE, shownReply } from './bot-chat-state'
import type { Problem, Reference } from './bot-chat-state'
import { carryOf } from './preview-step'
import { refreshedNote } from './preview-text'
import {
  createProposal,
  idChanges,
  intentFromReply,
  ProposalError,
  readProposal,
  refineProposal,
  refreshIntent,
} from './proposals'
import type { IntentContext } from './proposals'
import type { BotCommitArgs, useBotCommit } from './use-bot-commit'

/** The provider's state, setters and refs the card's actions read and write, and the confirm
 *  flow's steps they run through. Each render passes its own, as for `useBotCommit`. */
export type BotCardArgs = Pick<
  BotCommitArgs,
  | 'latestPlayer'
  | 'reply'
  | 'setReply'
  | 'pins'
  | 'setStamp'
  | 'setApplied'
  | 'latestPreview'
  | 'committing'
  | 'attempt'
  | 'editAttempt'
  | 'repeatCommand'
  | 'push'
  | 'showPreview'
  | 'landed'
> &
  Pick<
    ReturnType<typeof useBotCommit>,
    'working' | 'onOpenRevision' | 'editPreview' | 'keepList' | 'confirm'
  > & {
    problem: Problem | null
    setPins: Dispatch<SetStateAction<string[]>>
    reference: Reference | null
    setReference: Dispatch<SetStateAction<Reference | null>>
    thinking: boolean
    applying: boolean
  }

/** Holds no React hooks of its own, so where it is called changes no effect order. */
export function useBotCard({
  latestPlayer,
  reply,
  setReply,
  pins,
  setStamp,
  setApplied,
  latestPreview,
  committing,
  attempt,
  editAttempt,
  repeatCommand,
  push,
  showPreview,
  landed,
  working,
  onOpenRevision,
  editPreview,
  keepList,
  confirm,
  problem,
  setPins,
  reference,
  setReference,
  thinking,
  applying,
}: BotCardArgs) {
  /** What the problem on the card offers: a refreshed preview, or the same request again. */
  function resolveProblem() {
    if (!problem) return
    if (problem.kind === 'stale' || problem.kind === 'recorded') void refresh()
    else if (problem.kind === 'changed') void reload()
    else if (problem.kind === 'unknown' && problem.what === 'edit') {
      // The same edit with the same operation id: the server returns the revision the first
      // attempt made if it landed, and makes it now if it did not.
      void editPreview(problem.attempt.edit, problem.attempt)
    } else if (problem.kind === 'unknown') {
      const open = attempt.current
      if (open) void confirm(open.command, open.repeat)
    } else if (repeatCommand.current) void confirm(repeatCommand.current, true)
  }

  /** The next revision of the same request, run now, for a preview that went stale. What it
   *  changed is said afterwards; nothing is confirmed by it. */
  async function refresh() {
    const at = latestPreview.current
    if (!reply || !at) return
    const kept = reply
    // A kept song that left the library would refuse the whole request, so it is left out of it:
    // the ones the card knows are gone, and the ones a stale commit just named.
    const gone = [...at.missingIds, ...(problem?.kind === 'stale' ? problem.gone : [])]
    const left = new Set(gone)
    const leftOut = at.intent.context.keep_ids.filter((song) => left.has(song)).length
    const made = await working(
      onOpenRevision((signal) =>
        refineProposal(at.id, at.revision, refreshIntent(at.intent, gone), signal),
      ),
    )
    if (!made) return
    attempt.current = null
    setReply(shownReply(kept, made))
    // The card's own pins that are still in the list stay pinned.
    const here = new Set(made.proposal.ids)
    showPreview(
      previewOf(made),
      pins.filter((pin) => here.has(pin)),
    )
    setApplied(null)
    push({
      kind: 'note',
      text: refreshedNote(
        idChanges(
          // The songs the server dropped are counted once, as dropped, not also as left.
          kept.tracks
            .map((track) => track.id)
            .filter((song) => !made.proposal.dropped_ids.includes(song)),
          made.tracks.map((track) => track.id),
        ),
        // A refined list's songs are the server's to leave out, and it says which.
        leftOut + made.proposal.dropped_ids.length,
      ),
    })
    landed('happy')
  }

  /** Shows the revision the server holds now, for a preview that changed under the card (refined
   *  from another tab or device). Only the person pressing Refresh preview gets here, so a proposal
   *  that is gone altogether is stored again from the card, and the note says so. */
  async function reload() {
    const at = latestPreview.current
    if (!reply || !at) return
    const kept = reply
    const gone = { value: false }
    const made = await working(
      async (signal) => {
        try {
          return await readProposal(at.id, signal)
        } catch (problem) {
          if (!(problem instanceof ProposalError) || !REVISION_GONE.includes(problem.code))
            throw problem
        }
        gone.value = true
        const nothing: IntentContext = { proposalIds: [], queueIds: [] }
        // A library search is made again from its own request. A list with no search behind it
        // (a refinement) can only be stored as the songs the card holds.
        return createProposal(
          at.intent.scope === 'proposal'
            ? intentFromReply(
                kept,
                nothing,
                kept.tracks.map((track) => track.id),
                carryOf(at, pins),
              )
            : refreshIntent(at.intent, at.missingIds),
          signal,
        )
      },
      { prompt: undefined, during: 'apply' },
    )
    if (!made) return
    attempt.current = null
    editAttempt.current = null
    setReply(shownReply(kept, made))
    showPreview(previewOf(made))
    setApplied(null)
    push({
      kind: 'note',
      text: gone.value
        ? 'That preview was gone, so I stored this list again.'
        : refreshedNote(
            idChanges(
              kept.tracks.map((track) => track.id),
              made.tracks.map((track) => track.id),
            ),
          ),
    })
    landed('happy')
  }

  function undo() {
    try {
      latestPlayer.current.undoBotQueue()
      setStamp(latestPlayer.current.botStamp())
      setApplied((old) => (old ? { ...old, undo: 'done' } : old))
      push({ kind: 'note', text: 'Undone. Your queue is back how it was.' })
    } catch {
      // The player refuses once the queue moved on; its own message says the same thing.
      setApplied((old) => (old ? { ...old, undo: 'refused' } : old))
      landed('sorry')
    }
  }

  /** Takes a song off the card as the next revision of the open proposal, which also keeps it from
   *  being drawn again there. What is confirmed is what the card shows. */
  async function removeSong(id: string) {
    // A kept song that cannot be played is the one thing taken out while its problem is showing:
    // the server named it and will not drop it, so the person does.
    const named = problem?.kind === 'unavailable' && problem.songs.includes(id)
    if (!reply || committing.current || thinking || applying || (problem && !named)) return
    const rest = reply.tracks.filter((track) => track.id !== id)
    if (rest.length === reply.tracks.length) return
    if (reference?.id === id) setReference(null)
    if (!rest.length) {
      // The server refuses to leave a proposal empty, and an empty card has nothing to confirm.
      setReply({
        ...reply,
        tracks: [],
        total_seconds: 0,
        shortfall_seconds: reply.plan.target_seconds,
      })
      showPreview(null)
      editAttempt.current = null
      return
    }

    // A restored card has no stored revision to edit, so its shorter list is stored as the first.
    if (!latestPreview.current) {
      if (await keepList(rest))
        push({ kind: 'note', text: 'I stored the shorter list as a new preview.' })
      return
    }
    await editPreview({ kind: 'remove', ids: [id] })
  }

  /** Pins or unpins a song on the card. Nothing is sent until Another set. */
  function togglePin(id: string) {
    if (committing.current || thinking || applying || problem) return
    setPins((old) => (old.includes(id) ? old.filter((pin) => pin !== id) : [...old, id]))
  }

  /** The two library-only edits are not offered on a refinement, which the server refuses. */
  const libraryPreview = () => latestPreview.current?.intent.scope === 'library'

  async function anotherSet() {
    if (!libraryPreview() || committing.current || thinking || applying || problem) return
    await editPreview({ kind: 'another', pinnedIds: pins })
  }

  async function addSong() {
    if (!libraryPreview() || committing.current || thinking || applying || problem) return
    await editPreview({ kind: 'add', count: 1 })
  }

  return {
    resolveProblem,
    refreshPreview: () => void refresh(),
    undo,
    removeSong,
    togglePin,
    anotherSet,
    addSong,
  }
}

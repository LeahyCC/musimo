// One chat request: what is sent to `music-bot/chat`, and what each kind of answer does.
import type { Dispatch, RefObject, SetStateAction } from 'react'

import { api, botReplySchema } from '../../api'
import type { BotReply, BotScope } from '../../api'
import type { BotChat } from './bot-chat-context'
import {
  DIRECT_DONE,
  HISTORY_LIMIT,
  MAX_PROMPT,
  previewOf,
  REVISION_GONE,
  shownReply,
  trackLabel,
  WARM_MS,
} from './bot-chat-state'
import type { Message, Reference } from './bot-chat-state'
import {
  cardLine,
  COMMAND_HELP,
  explainFailure,
  isDirectCommand,
  isLibraryResult,
  resultLine,
} from './bot-replies'
import { previewStep } from './preview-step'
import { droppedNote } from './preview-text'
import {
  createProposal,
  newOperationId,
  ProposalError,
  refineProposal,
  storedRevision,
  unavailableSongs,
  UnknownOutcome,
} from './proposals'
import type { Discovery, IntentContext, ProposalReply } from './proposals'
import type { BotCommitArgs, useBotCommit } from './use-bot-commit'

/** The provider's state, setters and refs a request reads and writes, and the two edit steps it
 *  borrows from the confirm flow. Each render passes its own, as for `useBotCommit`. */
export type BotSendArgs = Pick<
  BotCommitArgs,
  | 'latestPlayer'
  | 'reply'
  | 'setReply'
  | 'pins'
  | 'setStamp'
  | 'setProblem'
  | 'setApplied'
  | 'setThinking'
  | 'setStartedAt'
  | 'request'
  | 'serial'
  | 'latestPreview'
  | 'editAttempt'
  | 'lastPrompt'
  | 'push'
  | 'showPreview'
  | 'landed'
  | 'fail'
  | 'presented'
> &
  Pick<ReturnType<typeof useBotCommit>, 'runEdit' | 'holdEdit'> & {
    history: Message[]
    setHistory: Dispatch<SetStateAction<Message[]>>
    reference: Reference | null
    scope: BotScope | null
    setScope: Dispatch<SetStateAction<BotScope | null>>
    discovery: Discovery
    locked: BotChat['locked']
    holding: boolean
    models: BotChat['models']
    setCardId: Dispatch<SetStateAction<number | null>>
    setCold: Dispatch<SetStateAction<boolean>>
    lastAnswerAt: RefObject<number>
  }

/** Holds no React hooks of its own, so where it is called changes no effect order. */
export function useBotSend({
  latestPlayer,
  reply,
  setReply,
  pins,
  setStamp,
  setProblem,
  setApplied,
  setThinking,
  setStartedAt,
  request,
  serial,
  latestPreview,
  editAttempt,
  lastPrompt,
  push,
  showPreview,
  landed,
  fail,
  presented,
  runEdit,
  holdEdit,
  history,
  setHistory,
  reference,
  scope,
  setScope,
  discovery,
  locked,
  holding,
  models,
  setCardId,
  setCold,
  lastAnswerAt,
}: BotSendArgs) {
  async function send(raw: string) {
    const text = raw.trim().slice(0, MAX_PROMPT)
    if (!text || locked || holding) return
    request.current?.abort()
    // A request of its own ends any edit still waiting to be asked again.
    editAttempt.current = null
    const controller = new AbortController()
    request.current = controller
    const id = ++serial.current
    const before = latestPlayer.current.botStamp()
    const live = latestPlayer.current
    // What the request is made against, kept to build the same intent from the answer.
    const context: IntentContext = {
      proposalIds: reply?.tracks.map((track) => track.id) ?? [],
      queueIds: live.queue.slice(live.currentIndex + 1).map((track) => track.id),
    }
    push({ kind: 'user', text, about: reference?.label })
    lastPrompt.current = text
    setThinking(true)
    setStartedAt(Date.now())
    setCold(Date.now() - lastAnswerAt.current > WARM_MS)
    try {
      const answer = await api('music-bot/chat', botReplySchema, {
        method: 'POST',
        signal: controller.signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: text,
          history,
          previous: reply?.plan ?? null,
          proposal_ids: context.proposalIds,
          queue_ids: context.queueIds,
          current_id: live.libraryTrack?.id ?? null,
          reference_id: reference?.id ?? null,
          ...(scope ? { scope } : {}),
          ...(latestPreview.current ? { proposal_id: latestPreview.current.id } : {}),
        }),
      })
      if (serial.current !== id) return
      lastAnswerAt.current = Date.now()
      const action = answer.plan.action
      let said = answer.summary || 'Done.'
      if (action === 'pause' || action === 'resume' || action === 'skip') {
        if (latestPlayer.current.botStamp() !== before) {
          fail(explainFailure('The player changed while waiting.', 'request'), text)
          return
        }

        if (!isDirectCommand(text, action)) {
          said = COMMAND_HELP
          push({ kind: 'reply', text: COMMAND_HELP, mood: 'confused', suggestions: [] })
          landed('confused')
        } else {
          const player = latestPlayer.current
          if (action === 'skip') player.next()
          else if ((action === 'pause') === player.playing) player.toggle()
          const upcoming = player.queue[player.currentIndex + 1]
          const done = DIRECT_DONE[action]
          said = `${done.text}.`
          push({
            kind: 'command',
            icon: done.icon,
            text: action === 'skip' && upcoming ? `Skipped to ${trackLabel(upcoming)}` : done.text,
          })
          landed('happy')
        }
      } else if (action === 'search') {
        // The server keeps the result as a revision, and the card shows that revision.
        const held = storedRevision(answer)
        const stored = held ? { made: held } : await previewFor(answer, context, controller.signal)
        if (serial.current !== id) return
        if (stored === 'changed') {
          // The open revision was refined elsewhere or is gone. Nothing was added, and the card is
          // left as it is until the person asks to see the current one.
          setProblem({ kind: 'changed' })
          push({
            kind: 'note',
            text: 'That preview changed, so I did not make that change. Refresh it, then ask again.',
          })
          landed('sorry')
          return
        }
        const made = stored?.made ?? null
        const result = made ? shownReply(answer, made) : answer
        setReply(result)
        showPreview(made ? previewOf(made) : null, stored?.pinned)
        if (made && isLibraryResult(answer)) presented(made)
        setStamp(before)
        setApplied(null)
        const entry = push({
          kind: 'reply',
          text: resultLine(result),
          mood: result.tracks.length ? 'talking' : 'sorry',
          suggestions: [],
          card: cardLine(result),
        })
        setCardId(entry)
        // A refinement of a list leaves out the songs the library lost, and says so, since the
        // narrowed list alone would not show which went for that reason.
        const dropped = made?.proposal.dropped_ids.length ?? 0
        if (dropped) push({ kind: 'note', text: droppedNote(dropped) })
        landed(result.tracks.length ? 'talking' : 'sorry')
      } else {
        const asking = action === 'clarify'
        push({
          kind: 'reply',
          text: answer.summary,
          mood: asking ? 'confused' : 'sorry',
          suggestions: answer.plan.suggestions,
          note: !asking && answer.plan.suggestions.length ? 'I can go by tags instead:' : undefined,
        })
        landed(asking ? 'confused' : 'sorry')
      }
      setHistory((old) =>
        [
          ...old,
          { role: 'user' as const, content: text },
          { role: 'assistant' as const, content: said.slice(0, MAX_PROMPT) },
        ].slice(-HISTORY_LIMIT),
      )
      // A picked scope is for the request it was picked for. The radio then shows what was used.
      setScope(null)
    } catch (problem) {
      if (serial.current !== id) return
      if (problem instanceof UnknownOutcome) {
        // An add whose answer never came. Whether it landed is not known, so the same operation id
        // is asked again from the card rather than a new edit being made.
        holdEdit()
        return
      }
      const unplayable = unavailableSongs(problem)
      if (unplayable) {
        // A kept or pinned song that cannot play blocks the request, and is named on the card.
        setProblem({ kind: 'unavailable', songs: unplayable })
        landed('sorry')
        return
      }
      const message = problem instanceof Error ? problem.message : 'Request failed.'
      fail(explainFailure(message, 'request'), text)
      // A server that stopped answering shows as offline straight away rather than on the next poll.
      if (/reach Ollama|no longer installed|Choose an installed/i.test(message))
        void models.refetch()
    } finally {
      if (serial.current === id) {
        setThinking(false)
        setStartedAt(null)
        request.current = null
      }
    }
  }

  /**
   * The preview for a search answer: an edit of the open proposal, its next revision, or a new
   * proposal. Null for an empty answer, which has nothing to confirm, and 'changed' when the open
   * proposal was refined elsewhere or is gone, so the add was not made. `previewStep` picks which.
   */
  async function previewFor(
    answer: BotReply,
    context: IntentContext,
    signal: AbortSignal,
  ): Promise<{ made: ProposalReply; pinned?: string[] } | 'changed' | null> {
    const step = previewStep(answer, context, latestPreview.current, discovery, pins)
    if (step.kind === 'none') return null
    if (step.kind === 'create') return { made: await createProposal(step.intent, signal) }
    const { open } = step
    try {
      if (step.kind === 'refine')
        return { made: await refineProposal(open.id, open.revision, step.intent, signal) }
      const made = await runEdit(open, { kind: 'add', count: step.count }, newOperationId(), signal)
      // A pin the server has not seen yet stays pinned on the card.
      const ids = new Set(made.proposal.ids)
      return { made, pinned: pins.filter((pin) => ids.has(pin)) }
    } catch (problem) {
      // Refined in another tab, or pruned. A new proposal is not made in its place unasked: the
      // card says the preview changed and offers Refresh preview.
      if (problem instanceof ProposalError && REVISION_GONE.includes(problem.code)) return 'changed'
      throw problem
    }
  }

  return { send }
}

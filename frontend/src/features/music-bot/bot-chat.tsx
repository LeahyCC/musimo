import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { api, botReplySchema, librarySchema, settingsSchema } from '../../api'
import type { BotReply, BotScope } from '../../api'
import {
  BOT_RESET,
  BOT_HISTORY_KEY as HISTORY_KEY,
  BOT_LOG_KEY as LOG_KEY,
  BOT_PREVIEW_KEY as PREVIEW_KEY,
  BOT_PROPOSAL_KEY as PROPOSAL_KEY,
} from '../listener/identity'
import { usePlayer } from '../player/player'
import type { BotChat } from './bot-chat-context'
import { BotChatContext, useModelsQuery, useSettingsQuery } from './bot-chat-context'
import {
  DIRECT_DONE,
  HISTORY_LIMIT,
  historySchema,
  LEGACY_SHOWN_KEY,
  LOG_LIMIT,
  logSchema,
  MAX_PROMPT,
  MEMORY_KEY,
  previewOf,
  previewSchema,
  readSession,
  REVISION_GONE,
  shownReply,
  trackLabel,
  WARM_MS,
} from './bot-chat-state'
import type {
  Applied,
  Attempt,
  Command,
  EditAttempt,
  LogEntry,
  Message,
  NewEntry,
  Preview,
  Problem,
  Reference,
} from './bot-chat-state'
import {
  cardLine,
  COMMAND_HELP,
  explainFailure,
  isDirectCommand,
  isLibraryResult,
  resultLine,
} from './bot-replies'
import type { BotFailure } from './bot-replies'
import type { ChatOutcome } from './pet-mood'
import { usePetSettings } from './pet-settings'
import { droppedNote, refreshedNote } from './preview-text'
import {
  createProposal,
  followUpIntent,
  forgetMemory,
  idChanges,
  intentFromReply,
  intentSchema,
  newOperationId,
  presentResult,
  ProposalError,
  readMemory,
  readProposal,
  refineProposal,
  refreshIntent,
  sameSearch,
  storedRevision,
  unavailableSongs,
  UnknownOutcome,
  withDiscovery,
} from './proposals'
import type { Carry, Discovery, Intent, IntentContext, ProposalReply } from './proposals'
import { useBotCommit } from './use-bot-commit'

export { useBotChat } from './bot-chat-context'
export { MAX_PROMPT } from './bot-chat-state'
export type { LogEntry, Preview } from './bot-chat-state'

/* The music bot's conversation, shared by every place it opens: the pet's popover, the phone
   sheet and the /music-bot page. One provider means a chat started on the pet carries on in the
   page and back, and a reply that lands while the chat is closed can wake the pet.

   The model only reads the request. The server picks the songs and keeps them as a numbered
   revision of a proposal. Save and queue commit that revision by id, so a confirmation never runs
   the search again, and the player refuses a queue that changed underneath. Nothing here decides
   what plays. */

export function MusicBotProvider({ children }: { children: ReactNode }) {
  const { name } = usePetSettings()
  const player = usePlayer()
  const latestPlayer = useRef(player)
  useEffect(() => {
    latestPlayer.current = player
  }, [player])
  const client = useQueryClient()
  const settings = useSettingsQuery()
  const models = useModelsQuery(settings.data?.ollama_url.value)
  const scanQuery = useQuery({
    queryKey: ['library'],
    queryFn: ({ signal }) => api('library', librarySchema, { signal }),
  })
  const scan = scanQuery.data

  const [history, setHistory] = useState<Message[]>(() =>
    readSession(HISTORY_KEY, historySchema, []),
  )
  const [saved] = useState(() => readSession(LOG_KEY, logSchema, { entries: [], cardId: null }))
  const [log, setLog] = useState<LogEntry[]>(saved.entries)
  const [cardId, setCardId] = useState<number | null>(saved.cardId)
  const [reply, setReply] = useState<BotReply | null>(() =>
    readSession(PROPOSAL_KEY, botReplySchema.nullable(), null),
  )
  const [preview, setPreview] = useState<Preview | null>(() =>
    readSession(PREVIEW_KEY, previewSchema.nullable(), null),
  )
  const [problem, setProblem] = useState<Problem | null>(null)
  // An edit whose answer never came: the same request is asked again from the card before anything
  // else starts, so no other request can be made meanwhile.
  const holding = problem?.kind === 'unknown' && problem.what === 'edit'
  // The songs pinned on the card. They are the person's until Another set sends them, so they live
  // here and start from what the open revision holds.
  const [pins, setPins] = useState<string[]>(() => preview?.intent.context.pinned_ids.slice() ?? [])
  const [savedAs, setSavedAs] = useState<string[]>([])
  const [stamp, setStamp] = useState('')
  const [applied, setApplied] = useState<Applied | null>(null)
  const [reference, setReference] = useState<Reference | null>(null)
  const [scope, setScope] = useState<BotScope | null>(null)
  // Per conversation, never saved. After a reload it starts from the open preview's own lean.
  const [discovery, setDiscovery] = useState<Discovery>(
    () => preview?.intent.filters.discovery ?? 'balanced',
  )
  const [thinking, setThinking] = useState(false)
  const [startedAt, setStartedAt] = useState<number | null>(null)
  const [cold, setCold] = useState(false)
  const [applying, setApplying] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [outcome, setOutcome] = useState<{ mood: ChatOutcome; at: number } | null>(null)
  const [unread, setUnread] = useState(false)
  const [open, setOpenState] = useState(false)
  const trackId = player.libraryTrack?.id ?? (player.track ? `preview-${player.track.id}` : null)
  const [trackChangedAt, setTrackChangedAt] = useState<number | null>(null)
  const [pausedAt, setPausedAt] = useState<number | null>(null)
  const previousTrack = useRef(trackId)
  const openRef = useRef(open)
  const request = useRef<AbortController | null>(null)
  const serial = useRef(0)
  /** The preview as the last answer left it, for work that began before the next render. */
  const latestPreview = useRef(preview)
  /** Held from the press of a confirmation to its answer, so a second press does nothing. */
  const committing = useRef(false)
  const attempt = useRef<Attempt | null>(null)
  const editAttempt = useRef<EditAttempt | null>(null)
  /** Confirmations sent from this tab, as `proposal:revision:target`, so a second one says repeat. */
  const sent = useRef(new Set<string>())
  /** Raised by Clear, so a confirmation that finishes after it leaves the cleared chat alone. */
  const cleared = useRef(0)
  const repeatCommand = useRef<Command | null>(null)
  const nextId = useRef(saved.entries.reduce((top, entry) => Math.max(top, entry.id), 0) + 1)
  const lastAnswerAt = useRef(0)
  /** The last request sent, for Send again. A ref: an action can fail before the log re-renders. */
  const lastPrompt = useRef<string | undefined>(
    [...saved.entries].reverse().find((entry) => entry.kind === 'user')?.text,
  )
  const model = settings.data?.ollama_model.value ?? ''
  const connectionKey = settings.data ? `${settings.data.ollama_url.value}/${model}` : ''
  const previousConnection = useRef('')

  const push = useCallback((entry: NewEntry) => {
    const id = nextId.current++
    setLog((old) => [...old, { ...entry, id } as LogEntry].slice(-LOG_LIMIT))
    return id
  }, [])

  /** Shows a stored revision, or none. A different revision starts without saved playlists or a
   *  problem, which belonged to the one before. The pins are the revision's own unless the caller
   *  says which stay: an edit that cannot carry a pin the server has not seen yet keeps it here. */
  const showPreview = useCallback((next: Preview | null, pinned?: readonly string[]) => {
    const old = latestPreview.current
    if (old?.id !== next?.id || old?.revision !== next?.revision) setSavedAs([])
    latestPreview.current = next
    setPreview(next)
    setPins([...(pinned ?? next?.intent.context.pinned_ids ?? [])])
    setProblem(null)
  }, [])

  const setOpen = useCallback((value: boolean) => {
    openRef.current = value
    setOpenState(value)
    if (value) setUnread(false)
  }, [])

  /** A reply is "unread" when it lands with every chat view closed. */
  const landed = useCallback((mood: ChatOutcome) => {
    setOutcome({ mood, at: Date.now() })
    if (!openRef.current) setUnread(true)
  }, [])

  useEffect(() => {
    if (previousConnection.current && previousConnection.current !== connectionKey) {
      serial.current += 1
      request.current?.abort()
      setThinking(false)
      setReply(null)
      showPreview(null)
      setCardId(null)
      push({ kind: 'note', text: 'Ollama settings changed. Send a new request.' })
    }
    previousConnection.current = connectionKey
  }, [connectionKey, push, showPreview])

  // Kept here once, not in each pet: a pet that mounts later (the chat's header, Now Playing)
  // must know the music paused three minutes ago, not when it appeared.
  useEffect(() => {
    if (previousTrack.current !== null && trackId !== null && previousTrack.current !== trackId)
      setTrackChangedAt(Date.now())
    previousTrack.current = trackId
  }, [trackId])

  useEffect(() => {
    setPausedAt(player.playing ? null : Date.now())
  }, [player.playing])

  useEffect(
    () => () => {
      serial.current += 1
      request.current?.abort()
    },
    [],
  )

  useEffect(() => {
    try {
      sessionStorage.setItem(HISTORY_KEY, JSON.stringify(history))
      sessionStorage.setItem(PROPOSAL_KEY, JSON.stringify(reply))
      sessionStorage.setItem(LOG_KEY, JSON.stringify({ entries: log, cardId }))
      sessionStorage.setItem(PREVIEW_KEY, JSON.stringify(preview))
      sessionStorage.removeItem(LEGACY_SHOWN_KEY)
    } catch {
      /* Chat still works without storage. */
    }
  }, [history, reply, log, cardId, preview])

  // Clearing storage is not enough: this effect writes it back from state on the next render.
  useEffect(() => {
    const reset = () => {
      serial.current += 1
      request.current?.abort()
      request.current = null
      cleared.current += 1
      latestPreview.current = null
      setHistory([])
      setReply(null)
      setLog([])
      setCardId(null)
      setPreview(null)
      setPins([])
      setProblem(null)
      setSavedAs([])
      setThinking(false)
      setApplying(false)
      setConfirming(false)
      setUnread(false)
      setOpen(false)
      setStamp('')
      setApplied(null)
      setDiscovery('balanced')
    }
    window.addEventListener(BOT_RESET, reset)
    return () => window.removeEventListener(BOT_RESET, reset)
  }, [setOpen])

  const memory = useQuery({
    queryKey: MEMORY_KEY,
    queryFn: ({ signal }) => readMemory(signal),
    // Another device may present or forget; a refetch on focus is enough to notice.
    retry: false,
  })
  const forgetting = useMutation({
    mutationFn: forgetMemory,
    onSuccess: (data) => client.setQueryData(MEMORY_KEY, data),
  })

  const chooseModel = useMutation({
    mutationFn: (choice: string) =>
      api('settings', settingsSchema, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ollama_model: choice }),
      }),
    onSuccess: (data) => {
      client.setQueryData(['settings'], data)
      setReply(null)
      showPreview(null)
      setCardId(null)
    },
  })

  const cancel = useCallback(() => {
    if (!request.current) return
    serial.current += 1
    request.current.abort()
    request.current = null
    // A cancelled edit is not asked again: the person's next press is a new one.
    editAttempt.current = null
    setThinking(false)
    setApplying(false)
    setStartedAt(null)
    push({ kind: 'note', text: 'Cancelled. Nothing changed.' })
  }, [push])

  const fail = useCallback(
    (failure: BotFailure, prompt?: string) => {
      push({ kind: 'error', ...failure, prompt })
      landed('sorry')
    },
    [push, landed],
  )

  // Holds no React hooks of its own, so where it is called changes no effect order. It sits after
  // `fail`, the last of the callbacks it takes. `presented` is a hoisted function declaration.
  const {
    runEdit,
    holdEdit,
    working,
    onOpenRevision,
    editPreview,
    keepList,
    confirm,
    apply,
    save,
  } = useBotCommit({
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
  })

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

  /** Tells the server this library result is on screen, so asking again finds other songs. Called
   *  only once the card is shown: a request that was cancelled or superseded never gets here. The
   *  server records a revision once, so a repeat is harmless, and a failure only means these songs
   *  are not remembered. */
  function presented(made: ProposalReply) {
    presentResult(
      made.proposal.id,
      made.proposal.revision,
      made.proposal.snapshot.shown?.memory_revision ?? null,
    )
      .then((data) => client.setQueryData(MEMORY_KEY, data))
      .catch(() => void client.invalidateQueries({ queryKey: MEMORY_KEY }))
  }

  /** What an open proposal carries into a follow-up: the songs removed from it, and the ones pinned
   *  on the card. */
  function carryOf(open: Preview | null): Carry | undefined {
    return open ? { excludeIds: open.intent.filters.exclude_ids, pinnedIds: pins } : undefined
  }

  /**
   * The preview for a search answer: an edit of the open proposal, its next revision, or a new
   * proposal. Null for an empty answer, which has nothing to confirm, and 'changed' when the open
   * proposal was refined elsewhere or is gone, so the add was not made.
   */
  async function previewFor(
    answer: BotReply,
    context: IntentContext,
    signal: AbortSignal,
  ): Promise<{ made: ProposalReply; pinned?: string[] } | 'changed' | null> {
    if (!answer.tracks.length) return null
    const open = latestPreview.current
    const adding = answer.plan.add_count > 0
    // The person's lean applies to what is stored. An add is the server's edit only while the lean
    // is the one the open revision already holds, since an edit keeps it as it is.
    const lean = (intent: Intent) => withDiscovery(intent, discovery, open?.intent ?? null)
    if (
      open &&
      adding &&
      sameSearch(answer, open.intent) &&
      (open.intent.filters.discovery ?? 'balanced') === discovery
    ) {
      // The same search with more songs is the server's `add` edit: it keeps every song, picks the
      // new ones against its memory of what was shown, and the card shows its revision, not the
      // chat's own list.
      try {
        const made = await runEdit(
          open,
          { kind: 'add', count: answer.plan.add_count },
          newOperationId(),
          signal,
        )
        // A pin the server has not seen yet stays pinned on the card.
        const ids = new Set(made.proposal.ids)
        return { made, pinned: pins.filter((pin) => ids.has(pin)) }
      } catch (problem) {
        if (problem instanceof ProposalError && REVISION_GONE.includes(problem.code))
          return 'changed'
        throw problem
      }
    }
    // An add whose filters changed, or with nothing open to add to, has no edit that says so: the
    // edit route carries the open revision's filters over untouched, so it cannot change them. The
    // chat's own list (the old songs and the new ones) is stored as it stands instead. It was
    // built without knowing which songs were removed, so those are taken out of it here.
    const carry = carryOf(open)
    const removed = new Set(carry?.excludeIds)
    const keep = adding
      ? answer.tracks.map((track) => track.id).filter((song) => !removed.has(song))
      : undefined
    if (keep?.length === 0) return null
    const echoed = intentSchema.safeParse(answer.intent)
    if (echoed.success && keep === undefined) {
      // The engine already ran this. A named song is a new proposal. A follow-up of the open
      // card is its next revision, without the ids the refine route rejects.
      const decided = followUpIntent(echoed.data, context.proposalIds, open !== null, carry)
      if (!open || decided.fresh)
        return { made: await createProposal(withDiscovery(decided.intent, discovery), signal) }
      try {
        return { made: await refineProposal(open.id, open.revision, lean(decided.intent), signal) }
      } catch (problem) {
        if (problem instanceof ProposalError && REVISION_GONE.includes(problem.code))
          return 'changed'
        throw problem
      }
    }
    const intent = lean(intentFromReply(answer, context, keep, carry))
    if (open && keep === undefined) {
      try {
        return { made: await refineProposal(open.id, open.revision, intent, signal) }
      } catch (problem) {
        // Refined in another tab, or pruned. A new proposal is not made in its place unasked: the
        // card says the preview changed and offers Refresh preview.
        if (problem instanceof ProposalError && REVISION_GONE.includes(problem.code))
          return 'changed'
        throw problem
      }
    }
    return { made: await createProposal(withDiscovery(intent, discovery), signal) }
  }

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
                carryOf(at),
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

  function clear() {
    serial.current += 1
    request.current?.abort()
    request.current = null
    setThinking(false)
    setApplying(false)
    setStartedAt(null)
    setHistory([])
    lastPrompt.current = undefined
    setLog([])
    setReply(null)
    cleared.current += 1
    attempt.current = null
    editAttempt.current = null
    sent.current.clear()
    repeatCommand.current = null
    showPreview(null)
    setCardId(null)
    setApplied(null)
    setReference(null)
    setScope(null)
    setDiscovery('balanced')
    setUnread(false)
    setOutcome(null)
  }

  function retry(entry: Extract<LogEntry, { kind: 'error' }>) {
    if (entry.next === 'replace') void apply('replace')
    else if (entry.prompt) void send(entry.prompt)
  }

  const installed = models.data?.models
  const locked = lockReason()

  function lockReason(): BotChat['locked'] {
    if (scan?.status === 'scanning') return 'busy'
    if (models.isError || settings.isError) return 'offline'
    const modelMissing = !model || (installed !== undefined && !installed.includes(model))
    return settings.data && modelMissing ? 'nomodel' : null
  }

  const latestReply = useMemo(() => {
    const last = [...log].reverse().find((entry) => entry.kind === 'reply')
    return last?.kind === 'reply' ? last.text : ''
  }, [log])

  const value: BotChat = {
    name,
    settings,
    models,
    model,
    chooseModel: (choice) => {
      cancel()
      chooseModel.mutate(choice)
    },
    choosingModel: chooseModel.isPending,
    locked,
    scan,
    log,
    cardId,
    reply,
    preview,
    problem,
    savedAs,
    resolveProblem,
    refreshPreview: () => void refresh(),
    dismissProblem: () => setProblem(null),
    applied,
    stale: Boolean(reply) && !stamp,
    reference,
    setReference,
    scope,
    setScope,
    shownScope: scope ?? reply?.plan.scope ?? 'library',
    discovery,
    setDiscovery,
    thinking,
    startedAt,
    cold,
    applying,
    confirming,
    send,
    cancel,
    apply,
    save,
    undo,
    removeSong,
    holding,
    pins,
    togglePin,
    anotherSet,
    addSong,
    clear,
    memory: memory.data,
    forget: () => forgetting.mutate(),
    forgetting: forgetting.isPending,
    forgetFailed: forgetting.isError,
    retry,
    outcome,
    unread,
    latestReply,
    open,
    setOpen,
    trackChangedAt,
    pausedAt,
  }

  return <BotChatContext.Provider value={value}>{children}</BotChatContext.Provider>
}

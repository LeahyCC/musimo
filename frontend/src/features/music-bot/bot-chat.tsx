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
  historySchema,
  LEGACY_SHOWN_KEY,
  LOG_LIMIT,
  logSchema,
  previewSchema,
  readSession,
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
import type { BotFailure } from './bot-replies'
import { lockReason } from './lock-reason'
import type { ChatOutcome } from './pet-mood'
import { usePetSettings } from './pet-settings'
import type { Discovery } from './proposals'
import { useBotCard } from './use-bot-card'
import { useBotCommit } from './use-bot-commit'
import { useBotSend } from './use-bot-send'
import { usePlaybackMarks } from './use-playback-marks'
import { useShownMemory } from './use-shown-memory'

export { useBotChat } from './bot-chat-context'
export { MAX_PROMPT } from './bot-chat-state'
export type { LogEntry, Preview } from './bot-chat-state'

/* The music bot's conversation, shared by every place it opens: the pet's popover, the phone
   sheet and the /music-bot page. One provider means a chat started on the pet carries on in the
   page and back, and a reply that lands while the chat is closed can wake the pet.

   The model only reads the request. The server picks the songs and keeps them as a numbered
   revision of a proposal. Save and queue commit that revision by id, so a confirmation never runs
   the search again, and the player refuses a queue that changed underneath. Nothing here decides
   what plays.

   This file holds the state, the refs that guard a request and what ends a conversation. A request
   is `use-bot-send.ts`, the card's own actions `use-bot-card.ts`, and confirming
   `use-bot-commit.ts`. */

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
  const locked = lockReason({
    scanning: scan?.status === 'scanning',
    unreachable: models.isError || settings.isError,
    settingsLoaded: Boolean(settings.data),
    model,
    installed: models.data?.models,
  })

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

  const marks = usePlaybackMarks(player)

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

  const { presented, ...shown } = useShownMemory(client)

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

  // What the three flows below share. Built again on every render, so each sees this render's
  // values. None of them holds a React hook, so where they are called changes no effect order.
  const shared = {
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
  }
  const commit = useBotCommit(shared)
  const { send } = useBotSend({
    ...shared,
    ...commit,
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
  })
  const card = useBotCard({
    ...shared,
    ...commit,
    problem,
    setPins,
    reference,
    setReference,
    thinking,
    applying,
  })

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
    if (entry.next === 'replace') void commit.apply('replace')
    else if (entry.prompt) void send(entry.prompt)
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
    apply: commit.apply,
    save: commit.save,
    holding,
    pins,
    ...card,
    clear,
    ...shown,
    retry,
    outcome,
    unread,
    latestReply,
    open,
    setOpen,
    ...marks,
  }

  return <BotChatContext.Provider value={value}>{children}</BotChatContext.Provider>
}

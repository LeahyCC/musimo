// The bot chat's value type, its React context and the hooks that read it.
import { createContext, useContext } from 'react'

import { useQuery } from '@tanstack/react-query'
import type { z } from 'zod'

import { api, botModelsSchema, settingsSchema } from '../../api'
import type { BotReply, BotScope, librarySchema } from '../../api'
import type { BotQueueAction } from '../player/player'
import { MODELS_RETRY_MS } from './bot-chat-state'
import type { Applied, LogEntry, Preview, Problem, Reference } from './bot-chat-state'
import type { ChatOutcome } from './pet-mood'
import type { Discovery, ShownMemory } from './proposals'

export type BotChat = {
  name: string
  settings: ReturnType<typeof useSettingsQuery>
  models: ReturnType<typeof useModelsQuery>
  model: string
  chooseModel: (name: string) => void
  choosingModel: boolean
  /** Why the chat cannot take a request right now, if it cannot. */
  locked: 'busy' | 'offline' | 'nomodel' | null
  scan: z.infer<typeof librarySchema> | undefined
  log: readonly LogEntry[]
  /** The entry whose result is live, with actions. */
  cardId: number | null
  reply: BotReply | null
  /** The stored revision behind `reply`, or null before one exists. */
  preview: Preview | null
  /** Why the last confirmation did not go through. Set until it is dealt with. */
  problem: Problem | null
  /** Playlists saved from this preview, so the card can say so. */
  savedAs: readonly string[]
  /** Does what the problem offers: refresh the preview, or ask again with the same id. */
  resolveProblem: () => void
  /** Runs the same request again as the next revision of the open proposal. */
  refreshPreview: () => void
  dismissProblem: () => void
  applied: Applied | null
  /** The selection was restored after a reload, so the queue check needs a fresh request. */
  stale: boolean
  reference: Reference | null
  setReference: (reference: Reference | null) => void
  /** A scope the person picked for the next request, or null to let the model read the words. */
  scope: BotScope | null
  setScope: (scope: BotScope | null) => void
  /** What the radio shows: the pick, or what the last answer used. */
  shownScope: BotScope
  /** How far library searches reach from what the person knows. Balanced is the plain search. */
  discovery: Discovery
  setDiscovery: (discovery: Discovery) => void
  thinking: boolean
  startedAt: number | null
  cold: boolean
  applying: boolean
  /** A confirmation is out. It cannot be cancelled, since the server may already have recorded it. */
  confirming: boolean
  send: (text: string) => Promise<void>
  cancel: () => void
  apply: (action: BotQueueAction, singleId?: string) => Promise<void>
  save: (name: string) => Promise<boolean>
  undo: () => void
  removeSong: (id: string) => Promise<void>
  /** An edit's answer never came, so nothing else can start until it is asked again or ended. */
  holding: boolean
  /** The songs pinned on the card. Seeded from the revision, and sent with Another set. */
  pins: readonly string[]
  togglePin: (id: string) => void
  /** Another set: the pinned songs stay and the rest are drawn again, as the next revision. */
  anotherSet: () => Promise<void>
  /** One more song that fits the same filters, as the next revision. */
  addSong: () => Promise<void>
  /** Clears the conversation in this browser. The server's memory of shown songs is kept. */
  clear: () => void
  /** What the server remembers of the results already shown, for every device. */
  memory: ShownMemory | undefined
  /** Forgets those songs on every device. Play history, likes and playlists stay. */
  forget: () => void
  forgetting: boolean
  forgetFailed: boolean
  retry: (entry: Extract<LogEntry, { kind: 'error' }>) => void
  /** For the pet: the last result of a request, and when. */
  outcome: { mood: ChatOutcome; at: number } | null
  unread: boolean
  latestReply: string
  open: boolean
  setOpen: (open: boolean) => void
  /** When the track last changed, and when playback paused, for the pet's poses. */
  trackChangedAt: number | null
  pausedAt: number | null
}

export const BotChatContext = createContext<BotChat | null>(null)

export function useBotChat(): BotChat {
  const chat = useContext(BotChatContext)
  if (!chat) throw new Error('useBotChat needs MusicBotProvider')
  return chat
}

export const useSettingsQuery = () =>
  useQuery({
    queryKey: ['settings'],
    queryFn: ({ signal }) => api('settings', settingsSchema, { signal }),
  })

export const useModelsQuery = (url: string | undefined) =>
  useQuery({
    queryKey: ['bot-models', url],
    enabled: url !== undefined,
    queryFn: ({ signal }) => api('music-bot/models', botModelsSchema, { signal }),
    retry: false,
    // A model server that comes up later is noticed without a reload.
    refetchInterval: (query) => (query.state.status === 'error' ? MODELS_RETRY_MS : false),
  })

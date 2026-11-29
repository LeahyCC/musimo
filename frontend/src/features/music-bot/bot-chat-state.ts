// The bot chat's types, limits, saved-log schemas and small pure helpers, apart from the provider that uses them.
import { z } from 'zod'

import type { BotReply, LibraryTrack } from '../../api'
import { SECOND_MS } from '../../lib/time'
import type { BotQueueAction } from '../player/player'
import { intentSchema, overviewSchema } from './proposals'
import type { ProposalEdit, ProposalReply } from './proposals'

/** Where an older build kept the shown songs in this tab. The server holds them now; the leftover
 *  is removed so the two cannot disagree. */
export const LEGACY_SHOWN_KEY = 'musimo.music-bot.shown'
export const MEMORY_KEY = ['bot-memory'] as const
/** The stored revision the card shows. Its songs are `BotReply.tracks`; this is the rest. */
export const previewSchema = z.object({
  id: z.string(),
  revision: z.number().int(),
  intent: intentSchema,
  overview: overviewSchema,
  /** About six songs standing for a long list. All of it when `complete`. */
  sampleIds: z.array(z.string()),
  complete: z.boolean(),
  /** Songs the revision lists that the library no longer has (the server's `missing_ids`). */
  missing: z.number().int().default(0),
  /** Which songs those are, so a refresh can leave them out of the request. */
  missingIds: z.array(z.string()).default([]),
})
export type Preview = z.infer<typeof previewSchema>

/** Why the last confirmation did not go through, and what the card offers next. */
export type Problem =
  /** `gone` are the songs it says left the library. */
  | { kind: 'stale'; changes: string[]; gone: string[] }
  | { kind: 'unknown'; what: 'save' | 'queue' }
  /** The edit that got no answer travels with the problem, so Check again sends its id even after
   *  a cancelled check, and the hold ends only with a definite answer. */
  | { kind: 'unknown'; what: 'edit'; attempt: EditAttempt }
  | { kind: 'repeat'; what: 'save' | 'queue' }
  /** The server recorded a queue confirmation, but the card cannot apply it as recorded. */
  | { kind: 'recorded' }
  /** The open revision was refined elsewhere or is gone, so an edit of it was not made. */
  | { kind: 'changed' }
  /** Kept songs whose files cannot be played now. They stay in the preview, never dropped quietly,
   *  and each can be taken out. */
  | { kind: 'unavailable'; songs: string[] }

export type Command = { kind: 'playlist'; name: string } | { kind: 'queue'; action: BotQueueAction }
/** A confirmation sent but not yet answered. Its operation id is sent again, never replaced. */
export type Attempt = { command: Command; preview: Preview; operationId: string; repeat: boolean }
/** An edit sent but not yet answered, kept the same way. */
export type EditAttempt = { edit: ProposalEdit; preview: Preview; operationId: string }

/** How long to wait before asking again with the same operation id after a dropped answer. */
export const RECONCILE_DELAY = 800
export const COMMIT_TIMEOUT = 20_000
export const EDIT_TIMEOUT = 20_000
export const QUEUE_MOVED = 'The queue changed. Ask again before applying.'
/** Said whenever something fails after the server accepted a confirmation. */
export const RECORDED = 'The server recorded this confirmation, but your queue was not changed.'

/** The model is told about this many recent messages. */
export const HISTORY_LIMIT = 8
/** What the chat shows. Older entries scroll away. */
export const LOG_LIMIT = 40
/** Ollama keeps a model loaded this long after a reply (`keep_alive` in music_bot.py). */
export const WARM_MS = 60_000
export const MAX_PROMPT = 2000
/* Length caps on what is read back from the saved log, so a corrupt entry cannot flood the chat. */
export const MAX_REPLY_TEXT = 2000
export const MAX_ERROR_TEXT = 1000
export const MAX_COMMAND_TEXT = 400
export const MAX_NOTE_TEXT = 400
export const MAX_CARD_TEXT = 300
export const MAX_ASIDE = 200
export const MAX_SUGGESTION = 60
export const MAX_SUGGESTIONS = 3
/** How often the model list is asked for again while the model server is unreachable. */
export const MODELS_RETRY_MS = 30 * SECOND_MS

export const historySchema = z
  .array(z.object({ role: z.enum(['user', 'assistant']), content: z.string().max(MAX_PROMPT) }))
  .max(HISTORY_LIMIT)
export type Message = z.infer<typeof historySchema>[number]

export const logEntrySchema = z.discriminatedUnion('kind', [
  z.object({
    id: z.number(),
    kind: z.literal('user'),
    text: z.string().max(MAX_PROMPT),
    about: z.string().max(MAX_CARD_TEXT).optional(),
  }),
  z.object({
    id: z.number(),
    kind: z.literal('reply'),
    text: z.string().max(MAX_REPLY_TEXT),
    mood: z.enum(['talking', 'happy', 'confused', 'sorry']),
    suggestions: z.array(z.string().max(MAX_SUGGESTION)).max(MAX_SUGGESTIONS).default([]),
    // Set on a search result. The newest one renders as the live card; older ones as this line.
    card: z.string().max(MAX_CARD_TEXT).optional(),
    note: z.string().max(MAX_ASIDE).optional(),
  }),
  z.object({
    id: z.number(),
    kind: z.literal('command'),
    icon: z.enum(['pause', 'play', 'skip']),
    text: z.string().max(MAX_COMMAND_TEXT),
  }),
  z.object({ id: z.number(), kind: z.literal('note'), text: z.string().max(MAX_NOTE_TEXT) }),
  z.object({
    id: z.number(),
    kind: z.literal('error'),
    aside: z.string().max(MAX_ASIDE),
    text: z.string().max(MAX_ERROR_TEXT),
    tone: z.enum(['danger', 'warn']),
    next: z.enum(['retry', 'send-again', 'replace']).nullable(),
    prompt: z.string().max(MAX_PROMPT).optional(),
  }),
])
export type LogEntry = z.infer<typeof logEntrySchema>
/** An entry before it has an id. Omit spread over the union, so each kind keeps its own fields. */
type WithoutId<T> = T extends unknown ? Omit<T, 'id'> : never
export type NewEntry = WithoutId<LogEntry>
export const logSchema = z.object({
  entries: z.array(logEntrySchema).max(LOG_LIMIT),
  cardId: z.number().nullable(),
})

export function readSession<T>(key: string, schema: z.ZodType<T>, fallback: T): T {
  try {
    const raw = sessionStorage.getItem(key)
    if (raw === null) return fallback
    const parsed = schema.safeParse(JSON.parse(raw))
    return parsed.success ? parsed.data : fallback
  } catch {
    return fallback
  }
}

export type Reference = { id: string; label: string }
export type Applied = { action: BotQueueAction; count: number; undo: 'ready' | 'refused' | 'done' }

/** What a direct player command says and shows once it has run. */
export const DIRECT_DONE = {
  pause: { text: 'Paused', icon: 'pause' },
  resume: { text: 'Playing', icon: 'play' },
  skip: { text: 'Skipped', icon: 'skip' },
} as const

export const trackLabel = (track: LibraryTrack) => `${track.title} · ${track.artist}`

/** The chat's answer with the stored revision's songs, length and sentence in place of its own. */
export const shownReply = (answer: BotReply, made: ProposalReply): BotReply => ({
  ...answer,
  tracks: made.tracks,
  total_seconds: made.proposal.total_seconds,
  shortfall_seconds: made.proposal.shortfall_seconds,
  summary: made.proposal.summary,
})

export const previewOf = (made: ProposalReply): Preview => ({
  id: made.proposal.id,
  revision: made.proposal.revision,
  intent: made.proposal.intent,
  overview: made.proposal.overview,
  sampleIds: made.proposal.sample.ids,
  complete: made.proposal.sample.complete,
  missing: made.missing_ids.length,
  missingIds: made.missing_ids,
})

/** What a refinement says when its proposal is gone or already refined elsewhere. */
export const REVISION_GONE = ['revision_superseded', 'proposal_not_found', 'revision_not_found']

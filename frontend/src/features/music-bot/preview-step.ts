// Which call stores a search answer as a revision: the open proposal's add edit, its next
// revision, or a new proposal. Only the choice and its intent are made here. The call is the
// send flow's.
import type { BotReply } from '../../api'
import type { Preview } from './bot-chat-state'
import {
  followUpIntent,
  intentFromReply,
  intentSchema,
  sameSearch,
  withDiscovery,
} from './proposals'
import type { Carry, Discovery, Intent, IntentContext } from './proposals'

export type PreviewStep =
  /** An empty answer, or an add whose every song was removed: nothing to confirm. */
  | { kind: 'none' }
  /** The server's `add` edit of the open revision. */
  | { kind: 'add'; open: Preview; count: number }
  /** The next revision of the open proposal. */
  | { kind: 'refine'; open: Preview; intent: Intent }
  | { kind: 'create'; intent: Intent }

/** What an open proposal carries into a follow-up: the songs removed from it, and the ones pinned
 *  on the card. */
export function carryOf(open: Preview | null, pins: readonly string[]): Carry | undefined {
  return open ? { excludeIds: open.intent.filters.exclude_ids, pinnedIds: pins } : undefined
}

/** `open` is the revision on the card, `discovery` the person's lean and `pins` the card's pins. */
export function previewStep(
  answer: BotReply,
  context: IntentContext,
  open: Preview | null,
  discovery: Discovery,
  pins: readonly string[],
): PreviewStep {
  if (!answer.tracks.length) return { kind: 'none' }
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
    return { kind: 'add', open, count: answer.plan.add_count }
  }
  // An add whose filters changed, or with nothing open to add to, has no edit that says so: the
  // edit route carries the open revision's filters over untouched, so it cannot change them. The
  // chat's own list (the old songs and the new ones) is stored as it stands instead. It was
  // built without knowing which songs were removed, so those are taken out of it here.
  const carry = carryOf(open, pins)
  const removed = new Set(carry?.excludeIds)
  const keep = adding
    ? answer.tracks.map((track) => track.id).filter((song) => !removed.has(song))
    : undefined
  if (keep?.length === 0) return { kind: 'none' }
  const echoed = intentSchema.safeParse(answer.intent)
  if (echoed.success && keep === undefined) {
    // The engine already ran this. A named song is a new proposal. A follow-up of the open
    // card is its next revision, without the ids the refine route rejects.
    const decided = followUpIntent(echoed.data, context.proposalIds, open !== null, carry)
    if (!open || decided.fresh)
      return { kind: 'create', intent: withDiscovery(decided.intent, discovery) }
    return { kind: 'refine', open, intent: lean(decided.intent) }
  }
  const intent = lean(intentFromReply(answer, context, keep, carry))
  if (open && keep === undefined) return { kind: 'refine', open, intent }
  return { kind: 'create', intent: withDiscovery(intent, discovery) }
}

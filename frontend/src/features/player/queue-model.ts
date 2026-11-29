// The pure helpers that decide what the queue holds, where its entries sit and what it counts as.
import type { LibraryTrack } from '../../api'
import { QUEUE_LIMIT } from './shuffle-deck'

/** FNV-1a 32 bit constants: the start value and the multiplier of each step. */
const FNV_OFFSET_BASIS = 0x811c9dc5
const FNV_PRIME = 0x01000193
const HEX_RADIX = 16

export { QUEUE_LIMIT }
/** The queue's source when it is no longer any one collection: the listener's own. */
export const EDITED_SOURCE = 'queue'
/** The source of a queue brought back after a reload, which does not remember where it began. */
export const RESTORED_SOURCE = 'restored'

/**
 * What the queue counts as coming from. An edit does not take the collection away: it is still the
 * album while the playing track is one of the album's own. It is the listener's queue once the
 * playing track is one they added, and for a queue whose collection was never known.
 */
export function queueSource(origin: string, edited: boolean, playingAdded: boolean) {
  if (playingAdded) return EDITED_SOURCE
  if (edited && (origin === '' || origin === RESTORED_SOURCE)) return EDITED_SOURCE
  return origin
}

/** A fingerprint of the songs in the queue and their order, so saved positions know what they fit. */
export function queueHash(ids: readonly string[]) {
  // FNV-1a over the joined ids. Not secure, only a cheap way to notice that the queue changed.
  let hash = FNV_OFFSET_BASIS
  const text = ids.join('\n')
  for (let at = 0; at < text.length; at += 1) {
    hash = Math.imul(hash ^ text.charCodeAt(at), FNV_PRIME)
  }
  return `${ids.length}:${(hash >>> 0).toString(HEX_RADIX)}`
}

/**
 * The entries queued by hand, as text to keep. The saved queue holds ids only, so the
 * places of these entries are kept beside a fingerprint of the queue they belong to. Empty text
 * when nothing was chosen, which is nothing to keep.
 */
export function encodeChosen(queue: readonly LibraryTrack[], chosen: ReadonlySet<LibraryTrack>) {
  const at = queue.flatMap((item, place) => (chosen.has(item) ? [place] : []))
  if (!at.length) return ''
  return JSON.stringify({ hash: queueHash(queue.map((item) => item.id)), at })
}

/**
 * The entries of `queue` that `saved` (from `encodeChosen`) marks as chosen. Nothing is chosen when
 * the text is unreadable or was written for a different queue: places that no longer point at the
 * same songs would put the wrong ones first.
 */
export function decodeChosen(queue: readonly LibraryTrack[], saved: string) {
  const chosen = new Set<LibraryTrack>()
  let value: unknown
  try {
    value = JSON.parse(saved)
  } catch {
    return chosen
  }
  if (value === null || typeof value !== 'object') return chosen
  const { hash, at } = value as Record<string, unknown>
  if (hash !== queueHash(queue.map((item) => item.id)) || !Array.isArray(at)) return chosen
  for (const place of at) {
    const item = typeof place === 'number' ? queue[place] : undefined
    if (item) chosen.add(item)
  }
  return chosen
}

/** Empty when `adding` more songs fit beside `size` already queued, else the reason they do not. */
export function queueOverflow(size: number, adding: number) {
  if (size + adding <= QUEUE_LIMIT) return ''
  return `The queue is full. It holds ${QUEUE_LIMIT} songs and this would make ${size + adding}. Nothing was added.`
}

/** Where the playing track sits after `from` moves to `to`, so a reorder never loses its place. */
export function indexAfterMove(current: number, from: number, to: number) {
  if (current === from) return to
  if (from < current && to >= current) return current - 1
  if (from > current && to <= current) return current + 1
  return current
}

/**
 * Where a Play next goes: straight after the playing track, but behind any songs already queued
 * that way, so two Play nexts play in the order they were chosen.
 */
export function playNextPosition(
  queue: readonly LibraryTrack[],
  current: number,
  chosen: ReadonlySet<LibraryTrack>,
) {
  let at = current + 1
  for (let item = queue[at]; item && chosen.has(item); item = queue[at]) at += 1
  return at
}

// A queue entry is its own object, so a song queued twice is two rows with two keys. The key
// stays with the entry when it moves, which keeps focus and drag state on the right row.
const entryKeys = new WeakMap<LibraryTrack, number>()
let entryCount = 0
export function queueEntryKey(track: LibraryTrack) {
  let key = entryKeys.get(track)
  if (key === undefined) {
    entryCount += 1
    key = entryCount
    entryKeys.set(track, key)
  }
  return `${track.id}-${key}`
}

/**
 * Which catalog row a preview belongs to. A Spotify id is its own key, so it is never compared
 * with a Deezer track id, including when that Spotify id is only digits.
 */
export function previewIdentity(item: { id: number; spotify_id?: string }) {
  return item.spotify_id ? `spotify:${item.spotify_id}` : `deezer:${item.id}`
}

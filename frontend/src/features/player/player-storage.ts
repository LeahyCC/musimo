// Browser storage reads and writes for the player, which all fail quietly where storage is off.
import { DECK_KEY, placeKey } from '../listener/identity'
import type { Deck } from './shuffle-deck'

export function stored(key: string, fallback: string) {
  try {
    return localStorage.getItem(key) ?? fallback
  } catch {
    return fallback
  }
}

export function remember(key: string, value: string) {
  try {
    localStorage.setItem(key, value)
  } catch {
    /* Browser storage is optional. */
  }
}

export function forget(key: string) {
  try {
    localStorage.removeItem(key)
  } catch {
    /* Browser storage is optional. */
  }
}

export function strings(value: unknown): string[] | null {
  if (!Array.isArray(value) || !value.every((item) => typeof item === 'string')) return null
  return value
}

/** The saved deck only belongs to the queue it was written with. */
export function readDeck(queueIds: string[]): Deck | null {
  try {
    const raw: unknown = JSON.parse(stored(placeKey(DECK_KEY), ''))
    if (!raw || typeof raw !== 'object') return null
    const body = raw as { seed?: unknown; cursor?: unknown; total?: unknown; queue?: unknown }
    const queue = strings(body.queue)
    if (typeof body.seed !== 'string' || !queue) return null
    if (typeof body.cursor !== 'number' || typeof body.total !== 'number') return null
    if (!Number.isInteger(body.cursor) || !Number.isInteger(body.total)) return null
    if (body.cursor < 0 || body.total < 0) return null
    if (queue.length !== queueIds.length || queue.some((id, index) => id !== queueIds[index]))
      return null
    return { seed: body.seed, cursor: body.cursor, total: body.total }
  } catch {
    return null
  }
}

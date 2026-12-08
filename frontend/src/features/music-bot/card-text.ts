import type { Preview } from './bot-chat-state'

/* What the result card says and which songs it opens on. */

/** A card with no stored revision opens on this many songs; Show all lists the rest. */
const FIRST_SONGS = 5

/** A default playlist name lists at most this many filters, cut to a length the server accepts. */
const NAME_FILTERS = 3
const MAX_PLAYLIST_NAME = 200

export function eyebrowText(win95: boolean, applied: boolean): string {
  if (win95) return applied ? 'In your queue' : 'Preview - nothing changed yet'
  return applied ? 'IN YOUR QUEUE' : 'PREVIEW, NOT APPLIED'
}

export function foldLabel(showAll: boolean, hasPreview: boolean, total: number): string {
  if (!showAll) return `See all ${total} songs`
  return hasPreview ? 'Show the sample' : 'Show fewer'
}

export function defaultPlaylistName(filters: string[], fallback = 'Music bot selection'): string {
  const name = filters.slice(0, NAME_FILTERS).join(', ')
  return (name || fallback).slice(0, MAX_PLAYLIST_NAME)
}

/**
 * The songs a folded card shows. A short stored list is shown whole, so it has none to fold down to.
 * A long one opens on the sample the server picked from it. With no stored revision (an empty
 * answer), the card opens on its first few songs.
 */
export function openingSongs<Song extends { id: string }>(
  songs: Song[],
  preview: Pick<Preview, 'complete' | 'sampleIds'> | null,
): Song[] {
  if (!preview) return songs.slice(0, FIRST_SONGS)
  if (preview.complete) return []
  return songs.filter((song) => preview.sampleIds.includes(song.id))
}

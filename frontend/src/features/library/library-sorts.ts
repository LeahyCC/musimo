// Sort labels, browse-list constants and the pure helpers the library page sorts and sums with.
import {
  api,
  libraryAlbumDetailSchema,
  libraryArtistTracksSchema,
  libraryPlaylistDetailSchema,
} from '../../api'
import type { LibraryAlbum, LibraryTrack } from '../../api'
import { MINUTE_MS } from '../../lib/time'
import type { AlbumGroup } from './album-editions'
import {
  artistAlbumSorts,
  artistSongSorts,
  librarySortValues,
  type LibraryTab,
} from './library-params'

export type Collection = 'album' | 'artist' | 'playlist'

// Labels for librarySortValues. The value list lives in one place, so a sort the address
// accepts is one the menu can show.
export const sortLabels = {
  home: {
    newest: 'Recently added',
    title: 'Album A to Z',
    artist: 'Artist A to Z',
    year: 'Newest release',
  },
  albums: {
    newest: 'Recently added',
    title: 'Album A to Z',
    artist: 'Artist A to Z',
    year: 'Newest release',
  },
  artists: {
    name: 'Artist A to Z',
    albums: 'Most albums',
    recent: 'Recently added',
    scramble: 'Scramble (random)',
  },
  tracks: {
    title: 'Track A to Z',
    artist: 'Artist A to Z',
    album: 'Album A to Z',
    year: 'Newest release',
    duration: 'Longest first',
    newest: 'Recently added',
  },
  playlists: {
    name: 'Playlist A to Z',
    tracks: 'Most tracks',
    duration: 'Longest first',
    changed: 'Recently updated',
  },
} as const satisfies {
  [K in LibraryTab]: Record<(typeof librarySortValues)[K][number], string>
}
export const artistAlbumLabels = {
  year: 'Newest release',
  oldest: 'Oldest release',
  title: 'Album A to Z',
  plays: 'Most played',
} as const satisfies Record<(typeof artistAlbumSorts)[number], string>
export const artistSongLabels = {
  album: 'Album order',
  title: 'Track A to Z',
  plays: 'Most played',
  duration: 'Longest first',
  year: 'Newest release',
} as const satisfies Record<(typeof artistSongSorts)[number], string>

export const viewSorts = {
  home: librarySortValues.home.map((value) => ({ value, label: sortLabels.home[value] })),
  albums: librarySortValues.albums.map((value) => ({ value, label: sortLabels.albums[value] })),
  artists: librarySortValues.artists.map((value) => ({ value, label: sortLabels.artists[value] })),
  tracks: librarySortValues.tracks.map((value) => ({ value, label: sortLabels.tracks[value] })),
  playlists: librarySortValues.playlists.map((value) => ({
    value,
    label: sortLabels.playlists[value],
  })),
}

/** What a playlist's footer says, from what the playlist really is. */
export function playlistVisibilityLabel(isPublic: boolean, liked: boolean) {
  if (liked) return 'LINKED TO THUMBS UP'
  return isPublic ? 'PUBLIC' : 'PRIVATE'
}

export function playlistFooter(isPublic: boolean, liked: boolean) {
  if (liked)
    return 'Every song you give a thumbs up lands here. Liked can be renamed but never deleted.'
  if (isPublic)
    return 'Public playlist. Add songs from the search below, or remove one with the cross on its row.'
  return 'Private to you. Add songs from the search below, or remove one with the cross on its row.'
}

// Browse lists are slow to rebuild, so a closed list stays cached for a while.
const LIST_CACHE_MINUTES = 30
export const LIST_CACHE_MS = LIST_CACHE_MINUTES * MINUTE_MS
export const TOP_SONGS_SHOWN = 5
/** A four-cover mosaic is the most a playlist header shows. */
export const COVER_MOSAIC_TILES = 4

export const sumDuration = (songs: LibraryTrack[]) =>
  songs.reduce((sum, song) => sum + song.duration, 0)

export const textCompare = (left = '', right = '') =>
  left.localeCompare(right, undefined, { numeric: true })

type AlbumEditions = AlbumGroup<LibraryAlbum>

/** A group of editions sorts as one album: its newest or oldest year, and all its plays. */
export function sortArtistAlbums(groups: AlbumEditions[], sort: string) {
  const years = (group: AlbumEditions) => group.editions.map((item) => item.album.year)
  const newest = (group: AlbumEditions) => Math.max(-1, ...years(group).map((year) => year ?? -1))
  const oldest = (group: AlbumEditions) =>
    Math.min(Number.MAX_SAFE_INTEGER, ...years(group).map((y) => y ?? Number.MAX_SAFE_INTEGER))
  const plays = (group: AlbumEditions) =>
    group.editions.reduce((sum, item) => sum + item.album.playCount, 0)
  // Both date orders push an undated album to the end rather than pretending it is oldest.
  return [...groups].sort((a, b) => {
    if (sort === 'title') return textCompare(a.name, b.name)
    if (sort === 'plays') return plays(b) - plays(a) || textCompare(a.name, b.name)
    if (sort === 'oldest') return oldest(a) - oldest(b)
    return newest(b) - newest(a) || textCompare(a.name, b.name)
  })
}

export function sortArtistSongs(songs: LibraryTrack[], sort: string) {
  return [...songs].sort((a, b) => {
    if (sort === 'title') return textCompare(a.title, b.title)
    if (sort === 'plays') return b.playCount - a.playCount || textCompare(a.title, b.title)
    if (sort === 'duration') return b.duration - a.duration || textCompare(a.title, b.title)
    if (sort === 'year') return (b.year ?? -1) - (a.year ?? -1) || textCompare(a.title, b.title)
    return textCompare(a.album, b.album) || (a.track ?? 0) - (b.track ?? 0)
  })
}

export async function collectionTracks(kind: Collection, id: string) {
  if (kind === 'album')
    return (await api(`library/albums/${encodeURIComponent(id)}`, libraryAlbumDetailSchema)).song
  if (kind === 'playlist')
    return (await api(`library/playlists/${encodeURIComponent(id)}`, libraryPlaylistDetailSchema))
      .entry
  return (await api(`library/artists/${encodeURIComponent(id)}/tracks`, libraryArtistTracksSchema))
    .items
}

// The library page's list and detail queries, with the item lists and totals read off them.
import { useMemo } from 'react'

import { keepPreviousData, useInfiniteQuery, useQuery } from '@tanstack/react-query'

import {
  api,
  libraryAlbumDetailSchema,
  libraryAlbumsSchema,
  libraryArtistDetailSchema,
  libraryArtistsSchema,
  libraryArtistTracksSchema,
  libraryPlaylistDetailSchema,
  libraryPlaylistsSchema,
  libraryTrackSearchSchema,
  libraryTracksSchema,
  playerCapabilitiesSchema,
} from '../../api'
import type { useLayout } from '../../lib/layout'
import type { useLibraryBrowse } from './library-browse'
import type { LibraryTab } from './library-params'
import { LIST_CACHE_MS, textCompare } from './library-sorts'
import type { TabCounts } from './library-toolbar'

type LibraryQueryInputs = {
  tab: LibraryTab
  shell: ReturnType<typeof useLayout>
  showBrowser: boolean
  albumId: string
  artistId: string
  playlistId: string
  browse: ReturnType<typeof useLibraryBrowse>
  deferredPlaylistQuery: string
}

export function useLibraryQueries({
  tab,
  shell,
  showBrowser,
  albumId,
  artistId,
  playlistId,
  browse,
  deferredPlaylistQuery,
}: LibraryQueryInputs) {
  const { deferredQuery, sort, visibility } = browse
  const selectedGenres = browse.genres
  const selectedYears = browse.years
  const artistShow = browse.show
  const capabilities = useQuery({
    queryKey: ['player-capabilities'],
    queryFn: ({ signal }) => api('player/capabilities', playerCapabilitiesSchema, { signal }),
    retry: false,
  })
  const ready = capabilities.data?.available === true
  // Albums, artists and tracks are all filtered and sorted by the server, so a filter covers
  // the whole library rather than the pages this browser has scrolled through.
  const albumSearch = useMemo(() => {
    const params = new URLSearchParams({ q: deferredQuery, sort })
    for (const genre of selectedGenres) params.append('genre', genre)
    for (const year of selectedYears) params.append('year', year)
    return params.toString()
  }, [deferredQuery, selectedGenres, selectedYears, sort])
  const albums = useInfiniteQuery({
    queryKey: ['library-albums', albumSearch],
    queryFn: ({ pageParam, signal }) =>
      api(`library/albums?${albumSearch}&offset=${pageParam}&size=100`, libraryAlbumsSchema, {
        signal,
      }),
    initialPageParam: 0,
    getNextPageParam: (page) => page.next_offset ?? undefined,
    enabled: ready && (tab === 'home' || tab === 'albums'),
    // Half an hour, not the default five minutes: coming back from an album after a long
    // listen should find the pages already scrolled through, not just the first one.
    gcTime: LIST_CACHE_MS,
  })
  const artistSearch = useMemo(() => {
    const params = new URLSearchParams({ q: deferredQuery, sort })
    for (const genre of selectedGenres) params.append('genre', genre)
    for (const year of selectedYears) params.append('year', year)
    if (artistShow) params.set('show', artistShow)
    if (sort === 'scramble' && browse.seed) params.set('seed', String(browse.seed))
    return params.toString()
  }, [artistShow, browse.seed, deferredQuery, selectedGenres, selectedYears, sort])
  const artists = useInfiniteQuery({
    queryKey: ['library-artists', artistSearch],
    queryFn: ({ pageParam, signal }) =>
      api(`library/artists?${artistSearch}&offset=${pageParam}&size=200`, libraryArtistsSchema, {
        signal,
      }),
    initialPageParam: 0,
    getNextPageParam: (page) => page.next_offset ?? undefined,
    enabled: ready && tab === 'artists',
    gcTime: LIST_CACHE_MS,
  })
  // Search, filter, sort, totals and shuffle are the server's job so they cover the whole
  // library rather than the pages this browser happens to have scrolled through.
  const trackSearch = useMemo(() => {
    const params = new URLSearchParams({ q: deferredQuery, sort })
    for (const genre of selectedGenres) params.append('genre', genre)
    for (const year of selectedYears) params.append('year', year)
    return params.toString()
  }, [deferredQuery, selectedGenres, selectedYears, sort])
  const tracks = useInfiniteQuery({
    queryKey: ['library-tracks', trackSearch],
    queryFn: ({ pageParam, signal }) =>
      api(`library/tracks?${trackSearch}&offset=${pageParam}&size=200`, libraryTracksSchema, {
        signal,
      }),
    initialPageParam: 0,
    getNextPageParam: (page) => page.next_offset ?? undefined,
    enabled: ready && tab === 'tracks',
    gcTime: LIST_CACHE_MS,
    // Without this a filter change empties the filter menus and disables Play all until the
    // new page lands, which on a large library is seconds.
    placeholderData: keepPreviousData,
  })
  // The Listening room's view strip shows every view's size, so it asks each list for its total
  // (one row is enough, the total rides on the page).
  // The playlist count comes from the shared playlist list instead, which everything that makes
  // a playlist (the picker, Now Playing, the music bot) refreshes, so the strip never lags it.
  const stripShown = ready && shell === 'room' && showBrowser
  const viewCounts = useQuery({
    queryKey: ['library-view-counts'],
    queryFn: async ({ signal }): Promise<Omit<TabCounts, 'playlists'>> => {
      const [albumPage, artistPage, trackPage] = await Promise.all([
        api('library/albums?size=1', libraryAlbumsSchema, { signal }),
        api('library/artists?size=1', libraryArtistsSchema, { signal }),
        api('library/tracks?size=1', libraryTracksSchema, { signal }),
      ])
      return { albums: albumPage.total, artists: artistPage.total, tracks: trackPage.total }
    },
    enabled: stripShown,
  })
  const playlists = useQuery({
    queryKey: ['library-playlists'],
    queryFn: ({ signal }) => api('library/playlists', libraryPlaylistsSchema, { signal }),
    enabled: ready && (tab === 'playlists' || Boolean(playlistId) || stripShown),
  })
  const albumDetail = useQuery({
    queryKey: ['library-album', albumId],
    queryFn: ({ signal }) =>
      api(`library/albums/${encodeURIComponent(albumId)}`, libraryAlbumDetailSchema, { signal }),
    enabled: ready && Boolean(albumId),
  })
  const artistDetail = useQuery({
    queryKey: ['library-artist', artistId],
    queryFn: ({ signal }) =>
      api(`library/artists/${encodeURIComponent(artistId)}`, libraryArtistDetailSchema, { signal }),
    enabled: ready && Boolean(artistId),
  })
  const artistTracks = useQuery({
    queryKey: ['library-artist-tracks', artistId],
    queryFn: ({ signal }) =>
      api(`library/artists/${encodeURIComponent(artistId)}/tracks`, libraryArtistTracksSchema, {
        signal,
      }),
    enabled: ready && Boolean(artistId),
  })
  // The player writes to this same key, so adding a song there shows here without a reload.
  const playlistDetail = useQuery({
    queryKey: ['library-playlist', playlistId],
    queryFn: ({ signal }) =>
      api(`library/playlists/${encodeURIComponent(playlistId)}`, libraryPlaylistDetailSchema, {
        signal,
      }),
    enabled: ready && Boolean(playlistId),
  })
  // One upstream page is all this box needs, and the value is deferred so a keystroke does
  // not start a request of its own.
  const playlistTracks = useQuery({
    queryKey: ['library-track-search', deferredPlaylistQuery],
    queryFn: ({ signal }) =>
      api(
        `library/tracks/search?q=${encodeURIComponent(deferredPlaylistQuery)}&size=20`,
        libraryTrackSearchSchema,
        { signal },
      ),
    enabled: ready && Boolean(playlistId) && Boolean(deferredPlaylistQuery),
  })
  const albumItems = useMemo(
    () => albums.data?.pages.flatMap((page) => page.items) ?? [],
    [albums.data],
  )
  const albumTotal = albums.data?.pages[0]?.total ?? 0
  const artistItems = useMemo(
    () => artists.data?.pages.flatMap((page) => page.items) ?? [],
    [artists.data],
  )
  const artistTotal = artists.data?.pages[0]?.total ?? 0
  const trackItems = useMemo(
    () => tracks.data?.pages.flatMap((page) => page.items) ?? [],
    [tracks.data],
  )
  const trackTotal = tracks.data?.pages[0]?.total ?? 0
  const likedId = playlists.data?.liked_id ?? ''
  const playlistItems = useMemo(() => {
    const needle = deferredQuery.toLocaleLowerCase()
    const items = (playlists.data?.items ?? []).filter(
      (item) =>
        item.name.toLocaleLowerCase().includes(needle) &&
        (visibility === 'all' ||
          (visibility === 'public' ? item.public : !item.public) ||
          item.id === likedId),
    )
    const ordered = [...items].sort((a, b) => {
      if (sort === 'tracks') return (b.songCount ?? 0) - (a.songCount ?? 0)
      if (sort === 'duration') return (b.duration ?? 0) - (a.duration ?? 0)
      if (sort === 'changed') return textCompare(b.changed, a.changed)
      return textCompare(a.name, b.name)
    })
    // Liked is the one playlist Musimo maintains, so it stays at the top of every view.
    return ordered.sort((a, b) => Number(b.id === likedId) - Number(a.id === likedId))
  }, [deferredQuery, likedId, playlists.data, sort, visibility])

  return {
    capabilities,
    albums,
    artists,
    tracks,
    viewCounts,
    playlists,
    albumDetail,
    artistDetail,
    artistTracks,
    playlistDetail,
    playlistTracks,
    trackSearch,
    albumItems,
    albumTotal,
    artistItems,
    artistTotal,
    trackItems,
    trackTotal,
    likedId,
    playlistItems,
  }
}

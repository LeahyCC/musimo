import type { ReactNode } from 'react'
import { useCallback, useDeferredValue, useEffect, useId, useMemo, useRef, useState } from 'react'

import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import { ChevronLeft, Library, Plus, Shuffle, SlidersHorizontal } from 'lucide-react'

import { api, emptySchema, libraryPlaylistDetailSchema, librarySelectionSchema } from '../../api'
import type { LibraryPlaylist } from '../../api'
import { InfiniteScroll } from '../../components/infinite-scroll'
import { ReviewDialog } from '../../components/review-sheet'
import { cx } from '../../lib/cx'
import { useLayout } from '../../lib/layout'
import { usePhone } from '../../lib/use-phone'
import {
  Button,
  buttonClassName,
  EmptyPanel,
  ErrorBanner,
  Field,
  InlineError,
  textLinkClassName,
} from '../../ui'
import { remember, stored, usePlayer, usePlaylistSongs } from '../player/player'
import { groupAlbumEditions } from './album-editions'
import { ArtistDetail } from './artist-detail'
import { ArtistLetters, useArtistLetterJump } from './artist-letters'
import { readReturnAnchor, revealBrowseItem, writeReturnAnchor } from './browse-anchor'
import { CollectionDetail } from './collection-detail'
import { CollectionPlayButton, type ViewMode } from './collection-items'
import { FilterSheetBody } from './filter-sheet'
import { artistPageLocation, useArtistSort, useLibraryBrowse } from './library-browse'
import { useLibraryDelete } from './library-delete'
import {
  type Collection,
  collectionTracks,
  sortArtistAlbums,
  sortArtistSongs,
  TOP_SONGS_SHOWN,
  viewSorts,
} from './library-sorts'
import { LibraryTabs } from './library-tabs'
import { LibraryHeading, LibraryToolbar, SearchField, type TabCounts } from './library-toolbar'
import { useLibraryQueries } from './use-library-queries'

export type LibraryTab = 'home' | 'albums' | 'artists' | 'tracks' | 'playlists'
type Tab = LibraryTab

type ArtistSection = 'albums' | 'songs'

type LibraryPageProps = {
  view?: Tab
  albumId?: string
  artistId?: string
  playlistId?: string
  parentArtistId?: string
  artistSection?: ArtistSection
  /** A song of the open album to mark, from the About tab's "Open album" link. */
  highlightTrackId?: string
}

export function LibraryPage({
  view = 'home',
  albumId = '',
  artistId = '',
  playlistId = '',
  parentArtistId = '',
  artistSection = 'albums',
  highlightTrackId = '',
}: LibraryPageProps = {}) {
  const player = usePlayer()
  const client = useQueryClient()
  const navigate = useNavigate()
  const tab = view
  const shell = useLayout()
  const room = shell === 'room'
  const phone = usePhone()
  const filterSheet = useRef<HTMLDialogElement>(null)
  const filterSheetTitle = useId()
  const editionsSheet = useRef<HTMLDialogElement>(null)
  const addSongsSearch = useRef<HTMLInputElement>(null)
  const editionsSheetTitle = useId()
  const [openGroupKey, setOpenGroupKey] = useState('')
  const anchorApplied = useRef('')
  const [revealId, setRevealId] = useState('')
  const [layout, setLayout] = useState<ViewMode>(() =>
    stored('musimo.library-layout', 'grid') === 'list' ? 'list' : 'grid',
  )
  const showBrowser = !albumId && !artistId && !playlistId
  const artistSongsMode = artistSection === 'songs'
  const browse = useLibraryBrowse(tab, showBrowser)
  const artistSortKind = artistSongsMode ? 'songs' : 'albums'
  const artistOrdering = useArtistSort(artistId && !albumId ? artistSortKind : null, artistId)
  const { deferredQuery } = browse
  const sort = browse.sort
  const selectedGenres = browse.genres
  const selectedYears = browse.years
  const visibility = browse.visibility
  const artistShow = browse.show
  const [newName, setNewName] = useState('')
  const [showPlaylistForm, setShowPlaylistForm] = useState(false)
  const [renaming, setRenaming] = useState(false)
  const [renameValue, setRenameValue] = useState('')
  const [playlistTrackQuery, setPlaylistTrackQuery] = useState('')
  const deferredPlaylistQuery = useDeferredValue(playlistTrackQuery.trim())
  const {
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
  } = useLibraryQueries({
    tab,
    shell,
    showBrowser,
    albumId,
    artistId,
    playlistId,
    browse,
    deferredPlaylistQuery,
  })
  const { jumping, jump } = useArtistLetterJump(
    {
      pages: artists.data?.pages,
      hasNextPage: Boolean(artists.hasNextPage),
      fetchNextPage: () => artists.fetchNextPage(),
    },
    setRevealId,
  )
  const createPlaylist = useMutation({
    mutationFn: (name: string) =>
      api('library/playlists', libraryPlaylistDetailSchema, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name }),
      }),
    onSuccess: (playlist) => {
      void client.invalidateQueries({ queryKey: ['library-playlists'] })
      setShowPlaylistForm(false)
      setNewName('')
      void navigate({
        to: '/library/playlists/$playlistId',
        params: { playlistId: playlist.id },
      })
    },
  })
  const renamePlaylist = useMutation({
    mutationFn: ({ id, name }: { id: string; name: string }) =>
      api(`library/playlists/${encodeURIComponent(id)}`, libraryPlaylistDetailSchema, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name }),
      }),
    onSuccess: (playlist) => {
      client.setQueryData(['library-playlist', playlist.id], playlist)
      void client.invalidateQueries({ queryKey: ['library-playlists'] })
      // Liked is read under its own key by the footer player, so a rename has to reach it.
      void client.invalidateQueries({ queryKey: ['library-playlist-liked'] })
      setRenaming(false)
    },
  })
  const playlistSongs = usePlaylistSongs()
  const deletePlaylist = useMutation({
    mutationFn: (id: string) =>
      api(`library/playlists/${encodeURIComponent(id)}`, emptySchema, { method: 'DELETE' }),
    onSuccess: () => {
      browse.open('playlists')
      void client.invalidateQueries({ queryKey: ['library-playlists'] })
    },
  })
  // A deleted album or artist cannot stay open, so its page goes back one level.
  const libraryDelete = useLibraryDelete((kind, id) => {
    if (kind === 'album' && id === albumId)
      void (parentArtistId
        ? navigate(artistPageLocation('albums', parentArtistId))
        : browse.open('albums'))
    if (kind === 'artist' && id === artistId) browse.open('artists')
  })
  const favouriteArtist = useMutation({
    mutationFn: ({ id, favourite }: { id: string; favourite: boolean }) =>
      api(`library/artists/${encodeURIComponent(id)}/favourite`, emptySchema, {
        method: favourite ? 'PUT' : 'DELETE',
      }),
    onSuccess: (_, { id }) => {
      void client.invalidateQueries({ queryKey: ['library-artist', id] })
      void client.invalidateQueries({ queryKey: ['library-artists'] })
    },
  })
  const playCollection = useMutation({
    mutationFn: ({ kind, id }: { kind: Collection; id: string; shuffled: boolean }) =>
      collectionTracks(kind, id),
    onSuccess: (items, { kind, id, shuffled }) => {
      const source = `${kind}:${id}`
      if (shuffled) player.shuffleLibrary(items, source)
      else player.playAll(items, source)
    },
  })
  // An album or playlist card has not loaded its songs, so queueing one reads them first.
  const queueCollection = useMutation({
    mutationFn: ({ kind, id }: { kind: 'album' | 'playlist'; id: string; upNext: boolean }) =>
      collectionTracks(kind, id),
    onSuccess: (items, { upNext }) => {
      if (upNext) player.playNext(items)
      else player.addToQueue(items)
    },
  })
  // The filters are part of the identity: a Jazz selection and a Rock selection are two
  // different queues, and one Pause button must not stand for both.
  const trackSource = `tracks:${trackSearch}`
  const playTracks = useMutation({
    mutationFn: ({ shuffled }: { shuffled: boolean }) =>
      api(`library/tracks/selection?${trackSearch}&shuffle=${shuffled}`, librarySelectionSchema),
    onSuccess: (selection, { shuffled }) => {
      if (shuffled)
        player.playDeck(
          selection.items,
          selection.seed,
          selection.total,
          selection.cursor,
          trackSource,
        )
      else player.playAll(selection.items, trackSource)
    },
  })

  // Editions of one album show as a single card, so these are groups, not raw albums.
  const artistAlbums = useMemo(
    () => sortArtistAlbums(groupAlbumEditions(artistDetail.data?.album ?? []), artistOrdering.sort),
    [artistDetail.data, artistOrdering.sort],
  )
  const openEditions = artistAlbums.find(
    (group) => group.key === openGroupKey && group.editions.length > 1,
  )
  useEffect(() => {
    const sheet = editionsSheet.current
    if (openEditions && sheet && !sheet.open) sheet.showModal()
  }, [openEditions])
  // The five most played songs, whatever order the song list below is sorted in.
  const topSongs = useMemo(
    () =>
      [...(artistTracks.data?.items ?? [])]
        .sort((a, b) => b.playCount - a.playCount)
        .slice(0, TOP_SONGS_SHOWN),
    [artistTracks.data],
  )
  const artistSongs = useMemo(
    () => sortArtistSongs(artistTracks.data?.items ?? [], artistOrdering.sort),
    [artistTracks.data, artistOrdering.sort],
  )

  // Each tab's first page carries the whole library's filter choices.
  // Home and anything unlisted read the album list, as the tab chain this replaces did.
  const byTab = <A, B, C, D>(values: { artists: A; tracks: B; playlists: C; albums: D }) =>
    values[tab === 'home' ? 'albums' : tab]
  const facets = byTab({
    tracks: tracks.data?.pages[0],
    artists: artists.data?.pages[0],
    playlists: albums.data?.pages[0],
    albums: albums.data?.pages[0],
  })
  const genres = facets?.genres ?? []
  const years = (facets?.years ?? []).map(String)
  const currentItems = byTab({
    artists: artistItems,
    tracks: trackItems,
    playlists: playlistItems,
    albums: albumItems,
  })
  const activeQuery = byTab({ artists, tracks, playlists, albums })
  const hasMore = byTab({
    artists: artists.hasNextPage,
    tracks: tracks.hasNextPage,
    playlists: false,
    albums: albums.hasNextPage,
  })
  const loadingMore = byTab({
    artists: artists.isFetchingNextPage,
    tracks: tracks.isFetchingNextPage,
    playlists: false,
    albums: albums.isFetchingNextPage,
  })
  const facetsShown = tab === 'home' || tab === 'albums' || tab === 'artists' || tab === 'tracks'
  // The phone's Filter button wears this number, so a filter chosen in the sheet is not invisible
  // once the sheet closes.
  const activeFilters =
    selectedGenres.length +
    selectedYears.length +
    (artistShow ? 1 : 0) +
    (visibility !== 'all' ? 1 : 0)
  const loadedText = byTab({
    tracks: `${trackItems.length} of ${trackTotal} loaded`,
    artists: `${artistItems.length} of ${artistTotal} loaded`,
    playlists: `${currentItems.length} loaded`,
    albums: `${albumItems.length} of ${albumTotal} loaded`,
  })
  const albumParent = parentArtistId
    ? { id: parentArtistId, name: albumDetail.data?.artist || 'artist' }
    : null

  const busy =
    playCollection.isPending ||
    queueCollection.isPending ||
    playTracks.isPending ||
    albumDetail.isLoading ||
    artistDetail.isLoading ||
    playlistDetail.isLoading

  const artistLetters = artists.data?.pages[0]?.letters ?? []

  // Coming back to a list: the router restores the pixel, and this restores the card and
  // its focus when the pixel alone was not enough (a resized window, a taller page, a
  // layout switch). It runs as pages arrive, so a card several pages down is caught once
  // its page lands.
  useEffect(() => {
    if (!showBrowser) return
    const anchor = readReturnAnchor()
    if (!anchor || anchor.path !== window.location.pathname) return
    const key = `${anchor.path}:${anchor.id}`
    if (anchorApplied.current === key) return
    if (revealBrowseItem(anchor.id)) {
      anchorApplied.current = key
      writeReturnAnchor(null)
      if (revealId === anchor.id) setRevealId('')
    } else if (currentItems.some((item) => item.id === anchor.id)) {
      // Loaded but windowed out of the DOM: ask the list to scroll it into view.
      if (revealId !== anchor.id) setRevealId(anchor.id)
    } else if (!hasMore && !activeQuery.isLoading) {
      // The whole matching list is here and the card is not in it: the filters moved on.
      writeReturnAnchor(null)
    }
  }, [activeQuery.isLoading, currentItems, hasMore, revealId, showBrowser])

  /** A windowed list has scrolled a card in and focused it: the reveal is complete. */
  const revealDone = useCallback((id: string) => {
    setRevealId('')
    const anchor = readReturnAnchor()
    if (anchor?.id === id) {
      anchorApplied.current = `${anchor.path}:${anchor.id}`
      writeReturnAnchor(null)
    }
  }, [])

  useEffect(() => remember('musimo.library-layout', layout), [layout])

  useEffect(() => {
    setRenaming(false)
    setPlaylistTrackQuery('')
  }, [playlistId])

  function changeTab(next: Tab) {
    if (next === tab && showBrowser) return
    setShowPlaylistForm(false)
    browse.open(next)
  }

  function loadMore() {
    if (tab === 'artists') void artists.fetchNextPage()
    else if (tab === 'tracks') void tracks.fetchNextPage()
    else if (tab !== 'playlists') void albums.fetchNextPage()
  }

  function confirmDelete(target: LibraryPlaylist | { id: string; name: string }) {
    if (window.confirm(`Delete playlist “${target.name}”?`)) deletePlaylist.mutate(target.id)
  }

  // Renders under the heading it belongs to (e.g. "Fresh in your library") rather than above
  // the whole browser, so a failed load never reads as if the page itself is broken.
  const libraryLoadError = showBrowser && activeQuery.isError && (
    <InlineError role="alert">
      <span>{activeQuery.error.message}</span>
      <Button onClick={() => void activeQuery.refetch()}>Retry</Button>
    </InlineError>
  )

  if (capabilities.isLoading) return <p role="status">Connecting to your library…</p>
  if (!capabilities.data?.available)
    return (
      <EmptyPanel tall>
        <Library size={36} />
        <h1>Your music library lives here.</h1>
        <p>{capabilities.data?.detail ?? 'The music folder is not ready.'}</p>
        <Link
          data-ui="button"
          className={buttonClassName('primary', 'mx-auto')}
          to="/settings"
          hash="library"
        >
          Choose a music folder
        </Link>
      </EmptyPanel>
    )

  // A detail page starts with its own header, so it gets a slim row that carries the way back.
  let backTab: 'playlists' | 'albums' | 'artists' = 'artists'
  if (playlistId) backTab = 'playlists'
  else if (albumId) backTab = 'albums'
  const backLabel = albumParent?.name ?? backTab
  const browsing = tab === 'home' ? 'albums' : tab
  // Classic prints the count of what the active view matches. The Listening room prints every
  // view's whole-library count in its strip: `viewCounts`, plus the playlist list's length.
  const activeTotal = {
    artists: artistTotal,
    tracks: trackTotal,
    playlists: playlistItems.length,
    albums: albumTotal,
  }[browsing]
  const activeLoaded = !activeQuery.isLoading && !activeQuery.isError
  const tabCountsFor = (loaded: boolean): TabCounts => (loaded ? { [browsing]: activeTotal } : {})
  const tabCounts: TabCounts =
    shell === 'room'
      ? { ...viewCounts.data, playlists: playlists.data?.items.length }
      : tabCountsFor(activeLoaded)
  let headingActions: ReactNode
  if (tab === 'tracks') {
    headingActions = (
      <>
        <CollectionPlayButton
          source={trackSource}
          text="Play all"
          variant="primary"
          size={15}
          disabled={busy || !trackTotal}
          onPlay={() => playTracks.mutate({ shuffled: false })}
        />
        <Button
          onClick={() => playTracks.mutate({ shuffled: true })}
          disabled={busy || !trackTotal}
        >
          <Shuffle size={15} /> Shuffle
        </Button>
      </>
    )
  } else if (tab === 'playlists' && shell === 'classic' && !phone) {
    headingActions = (
      <Button variant="primary" onClick={() => setShowPlaylistForm(true)}>
        <Plus size={16} /> New playlist
      </Button>
    )
  }

  return (
    <>
      {showBrowser && (
        <LibraryHeading
          shell={shell}
          tab={browsing}
          counts={tabCounts}
          onOpen={changeTab}
          actions={headingActions}
        />
      )}
      {!showBrowser && (
        <div className="mb-[18px] flex flex-wrap items-center justify-between gap-x-[16px] border-b border-line max-phone:mb-[14px]">
          <button
            type="button"
            data-ui="text-link"
            className={cx(
              textLinkClassName('gap-[6px]'),
              'my-[8px] h-[32px] rounded-md pr-[10px] pl-[6px] !text-muted hover:bg-raised hover:!text-text',
            )}
            onClick={() => {
              if (albumParent) void navigate(artistPageLocation('albums', albumParent.id))
              else changeTab(backTab)
            }}
          >
            <ChevronLeft size={16} />
            {/* The words are the button's name, so voice control can say what it sees. */}
            {room && !albumParent ? 'Back to Library' : `Back to ${backLabel}`}
          </button>
        </div>
      )}
      {showBrowser && phone && (
        <>
          <div className="mb-[14px] flex items-center gap-[10px]">
            <SearchField
              browse={browse}
              noun={browsing}
              room={shell === 'room'}
              className="min-w-0 flex-1"
            />
            <Button
              className="flex-none"
              aria-haspopup="dialog"
              onClick={() => filterSheet.current?.showModal()}
            >
              <SlidersHorizontal size={16} />
              {activeFilters > 0 ? `Filter (${activeFilters})` : 'Filter'}
            </Button>
          </div>
          {tab === 'playlists' && (
            <Button
              variant="primary"
              className="mb-[14px] w-full"
              onClick={() => setShowPlaylistForm(true)}
            >
              <Plus size={16} /> New playlist
            </Button>
          )}
          <ReviewDialog
            dialogRef={filterSheet}
            titleId={filterSheetTitle}
            eyebrow="LIBRARY"
            title={`Filter ${browsing}`}
            closeLabel="Close filters"
            onClose={() => undefined}
            footer={
              <Button
                variant="primary"
                className="w-full"
                onClick={() => filterSheet.current?.close()}
              >
                Done
              </Button>
            }
          >
            <FilterSheetBody
              tab={tab}
              browse={browse}
              sort={sort}
              visibility={visibility}
              artistShow={artistShow}
              facetsShown={facetsShown}
              genres={genres}
              years={years}
              selectedGenres={selectedGenres}
              selectedYears={selectedYears}
              layout={layout}
              setLayout={setLayout}
              activeFilters={activeFilters}
            />
          </ReviewDialog>
        </>
      )}
      {showBrowser && !phone && (
        <LibraryToolbar
          shell={shell}
          tab={browsing}
          browse={browse}
          sorts={viewSorts[browsing]}
          genres={genres}
          years={years}
          facetsShown={facetsShown}
          view={layout}
          onView={setLayout}
          loadedText={loadedText}
        />
      )}
      {showBrowser && tab === 'artists' && sort === 'name' && artistLetters.length > 1 && (
        <ArtistLetters phone={phone} letters={artistLetters} jumping={jumping} onJump={jump} />
      )}
      {showBrowser && tab === 'artists' && sort === 'scramble' && (
        <div className="mb-[16px] flex flex-wrap items-center gap-[10px]">
          <Button onClick={browse.reshuffle}>
            <Shuffle size={15} /> Reshuffle
          </Button>
          <span className="text-small text-muted">
            A random way through your artists. Reshuffle deals a new one.
          </span>
        </div>
      )}
      {showBrowser && tab === 'playlists' && showPlaylistForm && (
        <form
          className="flex flex-wrap items-end gap-[10px] rounded-[9px] border border-line bg-raised p-[14px] mb-[20px]"
          onSubmit={(event) => {
            event.preventDefault()
            const name = newName.trim()
            if (name) createPlaylist.mutate(name)
          }}
        >
          <label className="grid min-w-[min(320px,100%)] gap-[6px] text-small text-muted">
            Playlist name
            <Field
              autoFocus
              value={newName}
              maxLength={200}
              onChange={(event) => setNewName(event.target.value)}
            />
          </label>
          <Button type="submit" variant="primary" disabled={createPlaylist.isPending}>
            {createPlaylist.isPending ? 'Creating…' : 'Create'}
          </Button>
          <Button
            type="button"
            onClick={() => {
              setShowPlaylistForm(false)
              setNewName('')
            }}
          >
            Cancel
          </Button>
          {createPlaylist.isError && (
            <ErrorBanner className="w-full m-0">{createPlaylist.error.message}</ErrorBanner>
          )}
        </form>
      )}
      {showBrowser && activeQuery.isLoading && (
        <p role="status">Loading {tab === 'home' ? 'albums' : tab}…</p>
      )}
      {(albumId || playlistId) && (
        <CollectionDetail
          albumId={albumId}
          playlistId={playlistId}
          highlightTrackId={highlightTrackId}
          albumDetail={albumDetail}
          playlistDetail={playlistDetail}
          playlistTracks={playlistTracks}
          likedId={likedId}
          player={player}
          playlistSongs={playlistSongs}
          libraryDelete={libraryDelete}
          renamePlaylist={renamePlaylist}
          deletePlaylist={deletePlaylist}
          confirmDelete={confirmDelete}
          renaming={renaming}
          setRenaming={setRenaming}
          renameValue={renameValue}
          setRenameValue={setRenameValue}
          addSongsSearch={addSongsSearch}
          playlistTrackQuery={playlistTrackQuery}
          setPlaylistTrackQuery={setPlaylistTrackQuery}
        />
      )}
      <ArtistDetail
        artistId={artistId}
        artistDetail={artistDetail}
        artistTracks={artistTracks}
        artistAlbums={artistAlbums}
        artistSongs={artistSongs}
        topSongs={topSongs}
        artistSongsMode={artistSongsMode}
        artistOrdering={artistOrdering}
        layout={layout}
        setLayout={setLayout}
        busy={busy}
        player={player}
        navigate={navigate}
        playCollection={playCollection}
        queueCollection={queueCollection}
        favouriteArtist={favouriteArtist}
        libraryDelete={libraryDelete}
        editionsSheet={editionsSheet}
        editionsSheetTitle={editionsSheetTitle}
        openEditions={openEditions}
        setOpenGroupKey={setOpenGroupKey}
      />
      <LibraryTabs
        tab={tab}
        showBrowser={showBrowser}
        deferredQuery={deferredQuery}
        libraryLoadError={libraryLoadError}
        albumItems={albumItems}
        artistItems={artistItems}
        trackItems={trackItems}
        playlistItems={playlistItems}
        trackTotal={trackTotal}
        trackSource={trackSource}
        likedId={likedId}
        sort={sort}
        artistLetters={artistLetters}
        layout={layout}
        room={room}
        phone={phone}
        busy={busy}
        revealId={revealId}
        revealDone={revealDone}
        hasMore={hasMore}
        loadingMore={loadingMore}
        loadMore={loadMore}
        navigate={navigate}
        playCollection={playCollection}
        queueCollection={queueCollection}
        playTracks={playTracks}
        deletePlaylist={deletePlaylist}
        libraryDelete={libraryDelete}
        confirmDelete={confirmDelete}
        setShowPlaylistForm={setShowPlaylistForm}
      />
      {playCollection.isError && (
        <ErrorBanner role="alert">{playCollection.error.message}</ErrorBanner>
      )}
      {queueCollection.isError && (
        <ErrorBanner role="alert">{queueCollection.error.message}</ErrorBanner>
      )}
      {showBrowser &&
        !activeQuery.isLoading &&
        !activeQuery.isError &&
        currentItems.length === 0 && (
          <p className="px-[16px] py-[64px] text-center text-muted">
            No {tab === 'home' ? 'albums' : tab} found.
          </p>
        )}
      {showBrowser && hasMore && (
        <InfiniteScroll hasMore={hasMore} loading={loadingMore} onLoadMore={loadMore} />
      )}
      {/* On a phone the count is not in the toolbar, so it reads under the list. */}
      {showBrowser && phone && (
        <p className="library-count mt-[14px] text-center text-small text-muted">{loadedText}</p>
      )}
    </>
  )
}

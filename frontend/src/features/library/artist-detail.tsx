// An artist's page: its header, top songs, and its albums or all its songs.
import type { RefObject } from 'react'

import type { UseNavigateResult } from '@tanstack/react-router'
import { Disc3, ListMusic, Shuffle, SlidersHorizontal, Star } from 'lucide-react'

import type { LibraryAlbum, LibraryTrack } from '../../api'
import { RowMenu } from '../../components/row-menu'
import { Button, ErrorBanner, InlineError, Select } from '../../ui'
import { songCount, type usePlayer } from '../player/player'
import { albumCountLabel, type AlbumGroup, yearSpan } from './album-editions'
import { CollectionCover, CollectionHeader } from './collection-header'
import {
  AlbumItem,
  CollectionPlayButton,
  cover,
  LayoutToggle,
  type ViewMode,
} from './collection-items'
import { EditionsSheet } from './editions-sheet'
import { artistPageLocation, type useArtistSort } from './library-browse'
import type { useLibraryDelete } from './library-delete'
import type { FavouriteArtist, PlayCollection, QueueCollection } from './library-mutations'
import { artistAlbumSorts, artistSongSorts } from './library-params'
import { artistAlbumLabels, artistSongLabels } from './library-sorts'
import { TrackList } from './track-list'
import type { useLibraryQueries } from './use-library-queries'

type LibraryQueries = ReturnType<typeof useLibraryQueries>

type ArtistDetailProps = {
  artistId: string
  artistDetail: LibraryQueries['artistDetail']
  artistTracks: LibraryQueries['artistTracks']
  artistAlbums: AlbumGroup<LibraryAlbum>[]
  artistSongs: LibraryTrack[]
  topSongs: LibraryTrack[]
  artistSongsMode: boolean
  artistOrdering: ReturnType<typeof useArtistSort>
  layout: ViewMode
  setLayout: (layout: ViewMode) => void
  busy: boolean
  player: ReturnType<typeof usePlayer>
  navigate: UseNavigateResult<string>
  playCollection: PlayCollection
  queueCollection: QueueCollection
  favouriteArtist: FavouriteArtist
  libraryDelete: ReturnType<typeof useLibraryDelete>
  editionsSheet: RefObject<HTMLDialogElement | null>
  editionsSheetTitle: string
  openEditions: AlbumGroup<LibraryAlbum> | undefined
  setOpenGroupKey: (key: string) => void
}

export function ArtistDetail({
  artistId,
  artistDetail,
  artistTracks,
  artistAlbums,
  artistSongs,
  topSongs,
  artistSongsMode,
  artistOrdering,
  layout,
  setLayout,
  busy,
  player,
  navigate,
  playCollection,
  queueCollection,
  favouriteArtist,
  libraryDelete,
  editionsSheet,
  editionsSheetTitle,
  openEditions,
  setOpenGroupKey,
}: ArtistDetailProps) {
  return (
    <>
      {artistId && artistDetail.isError && (
        <InlineError role="alert">
          <span>{artistDetail.error.message}</span>
          <Button onClick={() => void artistDetail.refetch()}>Retry</Button>
        </InlineError>
      )}
      {artistId && artistDetail.data && (
        <section className="library-detail @container grid min-w-0 gap-[16px]">
          <CollectionHeader
            className="library-artist-heading"
            cover={
              <CollectionCover
                round
                urls={artistDetail.data.coverArt ? [cover(artistDetail.data.coverArt)] : []}
                fallback={<Disc3 />}
              />
            }
            eyebrow="ARTIST"
            title={artistDetail.data.name}
            // The songs are read apart from the albums, so their count waits until they arrive.
            meta={[
              albumCountLabel(artistAlbums.length, artistDetail.data.album.length),
              artistTracks.data ? songCount(artistSongs.length) : '',
            ]
              .filter(Boolean)
              .join(' · ')}
          >
            <CollectionPlayButton
              source={`artist:${artistId}`}
              text="Play all"
              variant="primary"
              size={15}
              disabled={busy || (artistSongsMode ? !artistSongs.length : !artistAlbums.length)}
              onPlay={() =>
                artistSongsMode
                  ? player.playAll(artistSongs, `artist:${artistId}`)
                  : playCollection.mutate({ kind: 'artist', id: artistId, shuffled: false })
              }
            />
            <Button
              onClick={() =>
                artistSongsMode
                  ? player.shuffleLibrary(artistSongs, `artist:${artistId}`)
                  : playCollection.mutate({ kind: 'artist', id: artistId, shuffled: true })
              }
              disabled={busy || (artistSongsMode ? !artistSongs.length : !artistAlbums.length)}
            >
              <Shuffle size={15} /> Shuffle
            </Button>
            <Button
              aria-pressed={Boolean(artistDetail.data.starred)}
              disabled={favouriteArtist.isPending}
              onClick={() =>
                favouriteArtist.mutate({
                  id: artistId,
                  favourite: !artistDetail.data?.starred,
                })
              }
            >
              <Star size={15} fill={artistDetail.data.starred ? 'currentColor' : 'none'} />{' '}
              {artistDetail.data.starred ? 'Favourite' : 'Add to favourites'}
            </Button>
            <Button
              onClick={() =>
                void navigate(artistPageLocation(artistSongsMode ? 'albums' : 'songs', artistId))
              }
              disabled={!artistSongsMode && (artistTracks.isLoading || !artistSongs.length)}
            >
              <ListMusic size={15} /> {artistSongsMode ? 'Albums' : 'All songs'}
            </Button>
            <RowMenu
              label={`More actions for ${artistDetail.data.name}`}
              actions={[
                {
                  label: 'Delete from library…',
                  disabled: libraryDelete.pending,
                  onSelect: () =>
                    libraryDelete.remove('artist', artistId, artistDetail.data?.name ?? ''),
                },
              ]}
            />
          </CollectionHeader>
          {!artistSongsMode && topSongs.length > 0 && (
            <section className="library-top-songs min-w-0 overflow-x-auto">
              <div className="mb-[10px] flex items-baseline justify-between">
                <h2 className="text-strong">Top songs</h2>
                <button
                  type="button"
                  className="border-0 bg-transparent text-small text-muted hover:text-text coarse:min-h-11"
                  onClick={() => void navigate(artistPageLocation('songs', artistId))}
                >
                  All {artistSongs.length} songs
                </button>
              </div>
              <TrackList
                detail
                playBars
                numbering="position"
                tracks={topSongs}
                source={`artist:${artistId}:top`}
              />
            </section>
          )}
          {!artistSongsMode && <h2 className="mt-[12px] text-strong">Albums</h2>}
          <div className="flex flex-wrap items-center gap-[10px] mt-[4px] mb-[12px]">
            <label className="flex min-h-[42px] items-center gap-[7px] rounded-[8px] border border-line bg-sunken px-[10px] text-muted">
              <SlidersHorizontal size={16} />
              <Select
                className="max-w-[180px] border-0 bg-sunken py-[9px] pr-[22px] pl-[2px] text-text coarse:min-h-11 coarse:text-base"
                aria-label={artistSongsMode ? 'Sort songs' : 'Sort albums'}
                value={artistOrdering.sort}
                onChange={(event) => artistOrdering.setSort(event.target.value)}
              >
                {artistSongsMode
                  ? artistSongSorts.map((value) => (
                      <option value={value} key={value}>
                        {artistSongLabels[value]}
                      </option>
                    ))
                  : artistAlbumSorts.map((value) => (
                      <option value={value} key={value}>
                        {artistAlbumLabels[value]}
                      </option>
                    ))}
              </Select>
            </label>
            {!artistSongsMode && <LayoutToggle layout={layout} onChange={setLayout} />}
          </div>
          {artistSongsMode && artistTracks.isError && (
            <ErrorBanner role="alert">{artistTracks.error.message}</ErrorBanner>
          )}
          {artistSongsMode && artistTracks.isLoading && <p role="status">Loading songs…</p>}
          {artistSongsMode ? (
            <TrackList detail tracks={artistSongs} source={`artist:${artistId}`} />
          ) : (
            <>
              <div
                className={
                  layout === 'grid'
                    ? 'library-grid grid grid-cols-[repeat(auto-fill,minmax(145px,1fr))] gap-x-[16px] gap-y-[22px]'
                    : 'grid grid-cols-1 gap-[6px]'
                }
              >
                {artistAlbums.map((group) => {
                  // A group plays and queues its lead edition; the others are one click away.
                  const album = { ...group.lead, name: group.name }
                  const editions = group.editions.length
                  return (
                    <AlbumItem
                      album={album}
                      editions={editions}
                      years={yearSpan(group.editions.map((item) => item.album.year))}
                      key={group.key}
                      layout={layout}
                      loading={busy}
                      onOpen={() =>
                        editions > 1
                          ? setOpenGroupKey(group.key)
                          : void navigate({
                              to: '/library/artists/$artistId/albums/$albumId',
                              params: { artistId, albumId: album.id },
                            })
                      }
                      onPlay={() =>
                        playCollection.mutate({ kind: 'album', id: album.id, shuffled: false })
                      }
                      onShuffle={() =>
                        playCollection.mutate({ kind: 'album', id: album.id, shuffled: true })
                      }
                      onQueue={(upNext) =>
                        queueCollection.mutate({ kind: 'album', id: album.id, upNext })
                      }
                      // A card for several editions deletes all of them; the confirm says how many.
                      onDelete={() =>
                        libraryDelete.remove(
                          'album',
                          group.editions.map((item) => item.album.id),
                          album.name,
                        )
                      }
                    />
                  )
                })}
              </div>
              <EditionsSheet
                artistId={artistId}
                editionsSheet={editionsSheet}
                editionsSheetTitle={editionsSheetTitle}
                openEditions={openEditions}
                setOpenGroupKey={setOpenGroupKey}
                navigate={navigate}
              />
            </>
          )}
        </section>
      )}
    </>
  )
}

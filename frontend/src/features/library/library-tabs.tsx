// The browse body of each library tab: albums, artists, tracks and playlists.
import type { ReactNode } from 'react'

import type { UseNavigateResult } from '@tanstack/react-router'
import { Plus } from 'lucide-react'

import type { LibraryAlbum, LibraryArtist, LibraryPlaylist, LibraryTrack } from '../../api'
import { cx } from '../../lib/cx'
import { ErrorBanner } from '../../ui'
import { QUEUE_LIMIT } from '../player/shuffle-deck'
import type { ArtistLetter } from './artist-letters'
import { writeReturnAnchor } from './browse-anchor'
import {
  AlbumItem,
  ArtistItem,
  browseGridClass,
  browseListClass,
  PlaylistRow,
  type ViewMode,
} from './collection-items'
import type { useLibraryDelete } from './library-delete'
import type {
  DeletePlaylist,
  PlayCollection,
  PlayTracks,
  QueueCollection,
} from './library-mutations'
import type { LibraryTab } from './library-params'
import { TrackList } from './track-list'
import { VirtualBrowse } from './virtual-browse'

type LibraryTabsProps = {
  tab: LibraryTab
  showBrowser: boolean
  deferredQuery: string
  libraryLoadError: ReactNode
  albumItems: LibraryAlbum[]
  artistItems: LibraryArtist[]
  trackItems: LibraryTrack[]
  playlistItems: LibraryPlaylist[]
  trackTotal: number
  trackSource: string
  likedId: string
  sort: string
  artistLetters: ArtistLetter[]
  layout: ViewMode
  room: boolean
  phone: boolean
  busy: boolean
  revealId: string
  revealDone: (id: string) => void
  hasMore: boolean
  loadingMore: boolean
  loadMore: () => void
  navigate: UseNavigateResult<string>
  playCollection: PlayCollection
  queueCollection: QueueCollection
  playTracks: PlayTracks
  deletePlaylist: DeletePlaylist
  libraryDelete: ReturnType<typeof useLibraryDelete>
  confirmDelete: (target: LibraryPlaylist | { id: string; name: string }) => void
  setShowPlaylistForm: (show: boolean) => void
}

export function LibraryTabs({
  tab,
  showBrowser,
  deferredQuery,
  libraryLoadError,
  albumItems,
  artistItems,
  trackItems,
  playlistItems,
  trackTotal,
  trackSource,
  likedId,
  sort,
  artistLetters,
  layout,
  room,
  phone,
  busy,
  revealId,
  revealDone,
  hasMore,
  loadingMore,
  loadMore,
  navigate,
  playCollection,
  queueCollection,
  playTracks,
  deletePlaylist,
  libraryDelete,
  confirmDelete,
  setShowPlaylistForm,
}: LibraryTabsProps) {
  return (
    <>
      {(tab === 'home' || tab === 'albums') && showBrowser && (
        <section aria-label={deferredQuery ? 'Album results' : 'Albums'}>
          {libraryLoadError}
          <VirtualBrowse
            items={albumItems}
            kind="album"
            layout={layout}
            room={room}
            revealId={revealId}
            onRevealDone={revealDone}
            onNearEnd={() => {
              if (hasMore && !loadingMore) loadMore()
            }}
            cacheKey={`${layout}:${busy}`}
            renderItem={(album) => (
              <AlbumItem
                album={album}
                key={album.id}
                layout={layout}
                loading={busy}
                onOpen={() => {
                  writeReturnAnchor({ path: window.location.pathname, id: album.id })
                  void navigate({
                    to: '/library/albums/$albumId',
                    params: { albumId: album.id },
                  })
                }}
                onPlay={() =>
                  playCollection.mutate({ kind: 'album', id: album.id, shuffled: false })
                }
                onShuffle={() =>
                  playCollection.mutate({ kind: 'album', id: album.id, shuffled: true })
                }
                onQueue={(upNext) =>
                  queueCollection.mutate({ kind: 'album', id: album.id, upNext })
                }
                onDelete={() => libraryDelete.remove('album', album.id, album.name)}
              />
            )}
          />
        </section>
      )}
      {tab === 'artists' && showBrowser && (
        <div
          className={phone && sort === 'name' && artistLetters.length > 1 ? 'pr-[28px]' : undefined}
        >
          {libraryLoadError}
          <VirtualBrowse
            items={artistItems}
            kind="artist"
            layout={layout}
            room={room}
            revealId={revealId}
            onRevealDone={revealDone}
            onNearEnd={() => {
              if (hasMore && !loadingMore) loadMore()
            }}
            cacheKey={`${layout}:${busy}`}
            renderItem={(artist: LibraryArtist) => (
              <ArtistItem
                artist={artist}
                key={artist.id}
                layout={layout}
                loading={busy}
                onOpen={() => {
                  writeReturnAnchor({ path: window.location.pathname, id: artist.id })
                  void navigate({
                    to: '/library/artists/$artistId',
                    params: { artistId: artist.id },
                  })
                }}
                onPlay={() =>
                  playCollection.mutate({ kind: 'artist', id: artist.id, shuffled: false })
                }
                onShuffle={() =>
                  playCollection.mutate({ kind: 'artist', id: artist.id, shuffled: true })
                }
                onDelete={() => libraryDelete.remove('artist', artist.id, artist.name)}
              />
            )}
          />
        </div>
      )}
      {tab === 'tracks' && showBrowser && (
        <section className="library-detail grid gap-[12px]">
          {libraryLoadError}
          {/* Play all and Shuffle sit in the heading. This note covers both when the whole
              selection fits; past 500 songs, Play all is capped by the saved queue and Shuffle
              keeps going, so each gets its own. */}
          {trackTotal > QUEUE_LIMIT ? (
            <div className="grid gap-[2px] text-small text-muted">
              <small>
                Plays the first {QUEUE_LIMIT} of {trackTotal.toLocaleString()} matching songs.
              </small>
              <small>
                Shuffles all {trackTotal.toLocaleString()} matching songs. Each plays once before
                any repeat.
              </small>
            </div>
          ) : (
            <small className="block text-small text-muted">
              Covers every matching song, not just the loaded ones.
            </small>
          )}
          {playTracks.isError && <ErrorBanner role="alert">{playTracks.error.message}</ErrorBanner>}
          {/* A song's number on its own album means nothing beside songs from other albums, so it
              is shown only when the list is in album order. */}
          <TrackList
            table
            virtualize
            onNearEnd={() => {
              if (hasMore && !loadingMore) loadMore()
            }}
            tracks={trackItems}
            source={trackSource}
            numbering={sort === 'album' ? 'track' : 'none'}
          />
        </section>
      )}
      {tab === 'playlists' && showBrowser && (
        <div>
          {libraryLoadError}
          <div
            className={
              layout === 'grid' ? browseGridClass('playlist', room) : browseListClass(room)
            }
          >
            {room && !phone && (
              <button
                type="button"
                className={cx(
                  'flex items-center justify-center gap-[8px] border border-dashed border-line-strong bg-transparent font-medium text-muted hover:text-text coarse:min-h-11',
                  layout === 'grid' ? 'min-h-[84px] rounded-[16px]' : 'min-h-[56px] rounded-[10px]',
                )}
                onClick={() => setShowPlaylistForm(true)}
              >
                <Plus size={16} /> New playlist
              </button>
            )}
            {playlistItems.map((item: LibraryPlaylist) => (
              <PlaylistRow
                key={item.id}
                playlist={item}
                layout={layout}
                liked={item.id === likedId}
                loading={busy}
                deleting={deletePlaylist.isPending}
                onOpen={() => {
                  writeReturnAnchor({ path: window.location.pathname, id: item.id })
                  void navigate({
                    to: '/library/playlists/$playlistId',
                    params: { playlistId: item.id },
                  })
                }}
                onPlay={() =>
                  playCollection.mutate({ kind: 'playlist', id: item.id, shuffled: false })
                }
                onShuffle={() =>
                  playCollection.mutate({ kind: 'playlist', id: item.id, shuffled: true })
                }
                onQueue={(upNext) =>
                  queueCollection.mutate({ kind: 'playlist', id: item.id, upNext })
                }
                onDelete={() => confirmDelete(item)}
              />
            ))}
          </div>
        </div>
      )}
    </>
  )
}

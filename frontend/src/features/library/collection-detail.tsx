// An album's or a playlist's page: its header, rename form, songs and closing line.
import type { ReactNode, RefObject } from 'react'

import { Link } from '@tanstack/react-router'
import { Disc3, ListMusic, ListPlus, Pencil, Plus, Shuffle, Trash2 } from 'lucide-react'

import type { LibraryPlaylist } from '../../api'
import { RowMenu } from '../../components/row-menu'
import { formatMinutesLong } from '../../lib/format'
import { Button, ErrorBanner, Field, IconButton, InlineError } from '../../ui'
import { songCount, type usePlayer, type usePlaylistSongs } from '../player/player'
import { queueActions } from '../player/queue-actions'
import { CollectionCover, CollectionHeader } from './collection-header'
import { CollectionPlayButton, cover } from './collection-items'
import type { useLibraryDelete } from './library-delete'
import type { DeletePlaylist, RenamePlaylist } from './library-mutations'
import {
  COVER_MOSAIC_TILES,
  playlistFooter,
  playlistVisibilityLabel,
  sumDuration,
} from './library-sorts'
import { PlaylistAddSongs } from './playlist-add-songs'
import { TrackList } from './track-list'
import type { useLibraryQueries } from './use-library-queries'

type LibraryQueries = ReturnType<typeof useLibraryQueries>

type CollectionDetailProps = {
  albumId: string
  playlistId: string
  highlightTrackId: string
  albumDetail: LibraryQueries['albumDetail']
  playlistDetail: LibraryQueries['playlistDetail']
  playlistTracks: LibraryQueries['playlistTracks']
  likedId: string
  player: ReturnType<typeof usePlayer>
  playlistSongs: ReturnType<typeof usePlaylistSongs>
  libraryDelete: ReturnType<typeof useLibraryDelete>
  renamePlaylist: RenamePlaylist
  deletePlaylist: DeletePlaylist
  confirmDelete: (target: LibraryPlaylist | { id: string; name: string }) => void
  renaming: boolean
  setRenaming: (renaming: boolean) => void
  renameValue: string
  setRenameValue: (value: string) => void
  addSongsSearch: RefObject<HTMLInputElement | null>
  playlistTrackQuery: string
  setPlaylistTrackQuery: (query: string) => void
}

export function CollectionDetail({
  albumId,
  playlistId,
  highlightTrackId,
  albumDetail,
  playlistDetail,
  playlistTracks,
  likedId,
  player,
  playlistSongs,
  libraryDelete,
  renamePlaylist,
  deletePlaylist,
  confirmDelete,
  renaming,
  setRenaming,
  renameValue,
  setRenameValue,
  addSongsSearch,
  playlistTrackQuery,
  setPlaylistTrackQuery,
}: CollectionDetailProps) {
  const playlist = playlistDetail.data
  const album = albumId ? albumDetail.data : undefined
  const playlistLiked = Boolean(playlist) && playlist?.id === likedId
  const detailTracks = playlist?.entry ?? albumDetail.data?.song ?? []
  // Four different covers make a mosaic; fewer show the first, and a playlist with no covered
  // song falls back to that song's own cover.
  const playlistCovers = [
    ...new Set((playlist?.entry ?? []).flatMap((song) => (song.coverArt ? [song.coverArt] : []))),
  ]
    .slice(0, COVER_MOSAIC_TILES)
    .map(cover)
  if (!playlistCovers.length && playlist?.coverArt) playlistCovers.push(cover(playlist.coverArt))
  const detailTitle = playlist?.name ?? albumDetail.data?.name ?? ''
  // The closing line under the songs. Only what the data says: an album's release year and genre,
  // and what a playlist's visibility means.
  const foot = playlist
    ? playlistFooter(playlist.public, playlistLiked)
    : [album?.year ? `Released ${album.year}` : '', album?.genre].filter(Boolean).join(' · ')
  const detailSource = playlist ? `playlist:${playlist.id}` : `album:${albumId}`
  let detailError = null
  if (playlistId) detailError = playlistDetail.error
  else if (albumId) detailError = albumDetail.error
  let detailCoverUrls: string[] = []
  if (playlist) detailCoverUrls = playlistCovers
  else if (album?.coverArt) detailCoverUrls = [cover(album.coverArt)]
  let detailByline: ReactNode
  if (playlist) {
    if (playlist.owner) detailByline = <span className="text-body">By {playlist.owner}</span>
  } else if (album?.artistId) {
    detailByline = (
      <Link
        className="inline-flex w-fit items-center text-body text-accent hover:underline coarse:min-h-11"
        to="/library/artists/$artistId"
        params={{ artistId: album.artistId }}
      >
        {album.artist}
      </Link>
    )
  } else {
    detailByline = <span className="text-body">{album?.artist}</span>
  }

  return (
    <section className="library-detail grid gap-[16px]">
      {(album || playlist) && (
        <CollectionHeader
          cover={
            <CollectionCover
              liked={playlistLiked}
              urls={detailCoverUrls}
              fallback={playlist ? <ListMusic /> : <Disc3 />}
            />
          }
          eyebrow={
            playlist
              ? `PLAYLIST · ${playlistVisibilityLabel(playlist.public, playlistLiked)}`
              : ['ALBUM', album?.year].filter(Boolean).join(' · ')
          }
          title={detailTitle}
          titleAction={
            playlist ? (
              <IconButton
                aria-label="Rename playlist"
                aria-expanded={renaming}
                onClick={() => {
                  setRenameValue(playlist.name)
                  setRenaming(!renaming)
                }}
              >
                <Pencil size={15} />
              </IconButton>
            ) : undefined
          }
          byline={detailByline}
          meta={(playlist
            ? [
                songCount(detailTracks.length),
                formatMinutesLong(playlist.duration || sumDuration(detailTracks)),
              ]
            : [
                songCount(detailTracks.length),
                formatMinutesLong(album?.duration || sumDuration(detailTracks)),
                album?.genre,
              ]
          )
            .filter(Boolean)
            .join(' · ')}
        >
          <CollectionPlayButton
            source={detailSource}
            text="Play all"
            variant="primary"
            size={15}
            disabled={!detailTracks.length}
            onPlay={() => player.playAll(detailTracks, detailSource)}
          />
          <Button
            onClick={() => player.shuffleLibrary(detailTracks, detailSource)}
            disabled={!detailTracks.length}
          >
            <Shuffle size={15} /> Shuffle
          </Button>
          {album && (
            <Button onClick={() => player.addToQueue(detailTracks)} disabled={!detailTracks.length}>
              <ListPlus size={15} /> Queue
            </Button>
          )}
          {playlist && (
            <Button
              onClick={() => {
                addSongsSearch.current?.scrollIntoView({ block: 'center' })
                addSongsSearch.current?.focus()
              }}
            >
              <Plus size={15} /> Add songs
            </Button>
          )}
          <RowMenu
            label={`More actions for ${detailTitle}`}
            disabled={!album && !detailTracks.length}
            actions={[
              ...queueActions(
                () => player.playNext(detailTracks),
                () => player.addToQueue(detailTracks),
              ).map((action) => ({ ...action, disabled: !detailTracks.length })),
              ...(album
                ? [
                    {
                      label: 'Delete from library…',
                      disabled: libraryDelete.pending,
                      onSelect: () => libraryDelete.remove('album', album.id, album.name),
                    },
                  ]
                : []),
            ]}
          />
          {playlist && !playlistLiked && (
            <Button
              variant="danger"
              onClick={() => confirmDelete(playlist)}
              disabled={deletePlaylist.isPending}
            >
              <Trash2 size={15} /> Delete
            </Button>
          )}
        </CollectionHeader>
      )}
      {playlist && renaming && (
        <form
          className="flex flex-wrap items-end gap-[10px] rounded-[9px] border border-line bg-raised p-[14px] mb-[20px]"
          onSubmit={(event) => {
            event.preventDefault()
            const name = renameValue.trim()
            if (name && name !== playlist.name) renamePlaylist.mutate({ id: playlist.id, name })
            else setRenaming(false)
          }}
        >
          <label className="grid min-w-[min(320px,100%)] gap-[6px] text-small text-muted">
            Playlist name
            <Field
              autoFocus
              value={renameValue}
              maxLength={200}
              onChange={(event) => setRenameValue(event.target.value)}
            />
          </label>
          <Button type="submit" variant="primary" disabled={renamePlaylist.isPending}>
            {renamePlaylist.isPending ? 'Saving…' : 'Save name'}
          </Button>
          <Button type="button" onClick={() => setRenaming(false)}>
            Cancel
          </Button>
          {renamePlaylist.isError && (
            <ErrorBanner className="w-full m-0">{renamePlaylist.error.message}</ErrorBanner>
          )}
        </form>
      )}
      {deletePlaylist.isError && (
        <ErrorBanner role="alert">{deletePlaylist.error.message}</ErrorBanner>
      )}
      {(albumDetail.isLoading || playlistDetail.isLoading) && <p role="status">Loading songs…</p>}
      {detailError && (
        <InlineError role="alert">
          <span>{detailError.message}</span>
          <Button
            onClick={() => void (playlistId ? playlistDetail.refetch() : albumDetail.refetch())}
          >
            Retry
          </Button>
        </InlineError>
      )}
      <TrackList
        detail
        thirdColumn={playlist ? 'album' : 'genre'}
        thumbs={Boolean(playlist)}
        tracks={detailTracks}
        source={detailSource}
        // A playlist is in the order its owner chose, so its rows count places in it. An album's
        // rows keep the numbers the album gave them.
        numbering={playlist ? 'position' : 'track'}
        highlightId={albumId ? highlightTrackId : ''}
        removing={Boolean(playlist) && playlistSongs.busy(playlist?.id ?? '')}
        onRemove={
          playlist
            ? (index) => playlistSongs.mutation.mutate({ playlistId: playlist.id, index })
            : undefined
        }
      />
      {foot && detailTracks.length > 0 && (
        <p className="library-foot border-t border-line pt-[14px] text-small leading-[1.7] text-faint">
          {foot}
        </p>
      )}
      {playlist && (
        <PlaylistAddSongs
          playlist={playlist}
          addSongsSearch={addSongsSearch}
          playlistTrackQuery={playlistTrackQuery}
          setPlaylistTrackQuery={setPlaylistTrackQuery}
          playlistTracks={playlistTracks}
          playlistSongs={playlistSongs}
        />
      )}
    </section>
  )
}

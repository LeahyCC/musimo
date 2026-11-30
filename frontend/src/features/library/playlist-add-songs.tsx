// A playlist's "Add songs" search, where each found song can be added or removed.
import type { RefObject } from 'react'

import { Plus, Search, X } from 'lucide-react'

import { Button, ErrorBanner, sectionCaptionClassName, sectionHeadingClassName } from '../../ui'
import type { usePlaylistSongs } from '../player/player'
import type { useLibraryQueries } from './use-library-queries'

type LibraryQueries = ReturnType<typeof useLibraryQueries>

type PlaylistAddSongsProps = {
  playlist: NonNullable<LibraryQueries['playlistDetail']['data']>
  addSongsSearch: RefObject<HTMLInputElement | null>
  playlistTrackQuery: string
  setPlaylistTrackQuery: (query: string) => void
  playlistTracks: LibraryQueries['playlistTracks']
  playlistSongs: ReturnType<typeof usePlaylistSongs>
}

export function PlaylistAddSongs({
  playlist,
  addSongsSearch,
  playlistTrackQuery,
  setPlaylistTrackQuery,
  playlistTracks,
  playlistSongs,
}: PlaylistAddSongsProps) {
  return (
    <section className="border-t border-line pt-[12px]">
      <div className={sectionHeadingClassName}>
        <h2 className="text-strong">Add songs</h2>
        <span className={sectionCaptionClassName}>Search your library</span>
      </div>
      <label className="flex w-[min(420px,100%)] items-center rounded-[8px] border border-line bg-sunken px-[12px] text-muted">
        <Search size={17} />
        <input
          className="w-full border-0 bg-transparent p-[11px] text-inherit outline-0"
          ref={addSongsSearch}
          aria-label="Search songs to add"
          value={playlistTrackQuery}
          onChange={(event) => setPlaylistTrackQuery(event.target.value)}
          placeholder="Search songs to add"
        />
      </label>
      {playlistTracks.isLoading && <p role="status">Searching songs…</p>}
      {playlistTracks.isError && <ErrorBanner>{playlistTracks.error.message}</ErrorBanner>}
      <div className="playlist-add-list grid gap-[6px] mt-[12px]">
        {playlistTracks.data?.items.map((track) => {
          const index = playlist.entry.findIndex((item) => item.id === track.id)
          const member = index >= 0
          return (
            <div
              key={track.id}
              className="flex items-center justify-between gap-[12px] rounded-md border border-line bg-raised px-[12px] py-[9px]"
            >
              <span className="grid min-w-0 gap-[3px]">
                <strong>{track.title}</strong>
                <small className="truncate text-muted">
                  {track.artist} · {track.album}
                </small>
              </span>
              <Button
                variant={member ? 'default' : 'primary'}
                aria-label={`${member ? 'Remove' : 'Add'} ${track.title} ${member ? 'from' : 'to'} ${playlist.name}`}
                onClick={() =>
                  playlistSongs.mutation.mutate(
                    member
                      ? { playlistId: playlist.id, index }
                      : { playlistId: playlist.id, songId: track.id },
                  )
                }
                disabled={playlistSongs.busy(playlist.id)}
              >
                {member ? (
                  <>
                    <X size={15} /> Remove
                  </>
                ) : (
                  <>
                    <Plus size={15} /> Add
                  </>
                )}
              </Button>
            </div>
          )
        })}
      </div>
      {playlistSongs.mutation.isError && (
        <ErrorBanner>{playlistSongs.mutation.error.message}</ErrorBanner>
      )}
    </section>
  )
}

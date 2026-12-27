// The footer mini player bar and the add-to-playlist dialog: markup and the state only they use.
import { type CSSProperties, type FormEvent, type RefObject, useImperativeHandle } from 'react'
import { useRef, useState } from 'react'
import type { Ref } from 'react'

import { useMutation, useQueries, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import {
  Disc3,
  ListMusic,
  Maximize2,
  Plus,
  Repeat,
  RotateCcw,
  Shuffle,
  SkipBack,
  SkipForward,
  ThumbsUp,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react'

import { api, libraryPlaylistDetailSchema } from '../../api'
import type { LibraryPlaylist, LibraryTrack, MusicResult } from '../../api'
import { cx } from '../../lib/cx'
import { formatMinutesSeconds } from '../../lib/format'
import { IconButton, iconButtonClassName } from '../../ui'
import type { ToastAction, ToastTone } from '../../ui'
import { CoverTint } from '../now-playing/now-playing-wash'
import { PlayIcon, playLabel } from './play-icon'
import type { RepeatMode } from './player-context'
import type { usePlaylistSongs } from './player-hooks'
import { LOADING_NOTICE, RECONNECTING_NOTICE } from './player-notices'
import { PlaylistPicker } from './playlist-picker'

/** The longest a new playlist name may be. */
const PLAYLIST_NAME_MAX_LENGTH = 200

// One request per row is fine for a picker; filter the list to reach the rest.
const PICKER_ROWS = 25

/* `live-player` carries no styling of its own. It is the hook the player, playlist and popout
   specs use, and the one the seek and volume bar rules in style.css hang off. The idle footer is
   hidden on a phone where it is rendered, not here. */
const footerClassName = cx(
  'live-player fixed right-[var(--safe-right)] bottom-0 left-[calc(var(--sidebar-width)+var(--safe-left))] z-bar grid h-[76px] grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)_minmax(0,1fr)] items-center gap-[20px] border-t border-line-strong bg-raised px-[20px]',
  'max-tablet:gap-[12px] max-tablet:px-[16px]',
  // The phone's mini player is docked: a bar across the screen sitting on the tab bar, tinted with
  // the cover, where the Listening room's floats as an island. The seek line is its top edge.
  'max-phone:right-0 max-phone:bottom-[calc(var(--nav-height)+var(--safe-bottom))] max-phone:left-0 max-phone:flex max-phone:h-auto max-phone:min-h-[60px] max-phone:gap-[6px] max-phone:border-t-0 max-phone:bg-hover max-phone:py-[8px] max-phone:pr-[calc(8px+var(--safe-right))] max-phone:pl-[calc(12px+var(--safe-left))]',
)

type SetNotice = (text: string, tone?: ToastTone, action?: ToastAction) => void

type PlayerBarProps = {
  footerRef: RefObject<HTMLElement | null>
  /** The preview element, which the restart button rewinds. */
  previewAudio: RefObject<HTMLAudioElement | null>
  hidden: boolean
  track: MusicResult | null
  libraryTrack: LibraryTrack | null
  activeTitle: string | undefined
  activeArtist: string | undefined
  activeAlbum: string | undefined
  activeArt: string | undefined
  isLibrary: boolean
  tintArt: string
  playing: boolean
  reconnecting: boolean
  loading: boolean
  ready: boolean
  position: number
  length: number
  seekMax: number
  seekStyle: CSSProperties
  volumeStyle: CSSProperties
  volume: number
  muted: boolean
  shuffle: boolean
  repeat: RepeatMode
  isLiked: boolean
  canToggleLiked: boolean
  likedBusy: boolean
  setNotice: SetNotice
  toggleLikedTrack: () => void
  openPlaylistDialog: () => void
  toggle: () => void
  next: () => void
  previous: () => void
  seek: (seconds: number) => void
  changeVolume: (value: number) => void
  toggleMute: () => void
  toggleShuffle: () => void
  cycleRepeat: () => void
  stop: () => void
}

export function PlayerBar({
  footerRef,
  previewAudio,
  hidden,
  track,
  libraryTrack,
  activeTitle,
  activeArtist,
  activeAlbum,
  activeArt,
  isLibrary,
  tintArt,
  playing,
  reconnecting,
  loading,
  ready,
  position,
  length,
  seekMax,
  seekStyle,
  volumeStyle,
  volume,
  muted,
  shuffle,
  repeat,
  isLiked,
  canToggleLiked,
  likedBusy,
  setNotice,
  toggleLikedTrack,
  openPlaylistDialog,
  toggle,
  next,
  previous,
  seek,
  changeVolume,
  toggleMute,
  toggleShuffle,
  cycleRepeat,
  stop,
}: PlayerBarProps) {
  // A library track links to the library's pages, a preview to the catalog's, else plain text.
  function titleLink() {
    if (isLibrary) return <Link to="/now-playing">{activeTitle}</Link>
    if (track?.album_id) {
      return (
        <Link
          to="/albums/$albumId"
          params={{ albumId: String(track.album_id) }}
          search={{ track: track.id }}
        >
          {track.title}
        </Link>
      )
    }
    return activeTitle ?? 'A little listening goes a long way.'
  }

  function artistLink() {
    if (libraryTrack?.artistId) {
      return (
        <Link to="/library/artists/$artistId" params={{ artistId: libraryTrack.artistId }}>
          {activeArtist}
        </Link>
      )
    }

    if (track?.artist_id) {
      return (
        <Link to="/artists/$artistId" params={{ artistId: String(track.artist_id) }}>
          {activeArtist}
        </Link>
      )
    }
    return activeArtist
  }

  function albumLink() {
    if (libraryTrack?.albumId) {
      return (
        <Link to="/library/albums/$albumId" params={{ albumId: libraryTrack.albumId }}>
          {activeAlbum}
        </Link>
      )
    }

    if (track?.album_id) {
      return (
        <Link to="/albums/$albumId" params={{ albumId: String(track.album_id) }}>
          {activeAlbum}
        </Link>
      )
    }
    return activeAlbum
  }

  const titleNode = titleLink()
  const artistNode = artistLink()
  const albumNode = albumLink()

  const cover = activeArt ? (
    <img className="size-[48px] rounded-md max-phone:size-[40px]" src={activeArt} alt="" />
  ) : (
    <span className="grid size-[48px] place-items-center rounded-md bg-sunken max-phone:size-[40px]">
      <Disc3 size={24} className="text-faint" />
    </span>
  )

  return (
    <footer
      ref={footerRef}
      // The attribute rather than a `hidden` utility: Tailwind's base layer gives it
      // `display: none !important`, so it wins over the footer's own `grid` in any order.
      hidden={hidden}
      data-keyboard-hide=""
      className={cx(footerClassName, !activeTitle && 'max-phone:hidden')}
    >
      {tintArt && <CoverTint art={tintArt} />}
      {/* Left: the cover, what is playing, like. */}
      <div className="flex min-w-0 items-center gap-[12px] text-small max-phone:flex-1 max-phone:gap-[10px] [&_a:hover]:underline">
        {/* Now Playing is for library tracks only, so a preview's thumbnail stays a picture.
              On a phone this is the mini player's way in besides the title. */}
        {isLibrary ? (
          <Link
            to="/now-playing"
            aria-label="Open Now Playing"
            className="cover-link shrink-0"
            data-playing={playing}
          >
            {cover}
          </Link>
        ) : (
          cover
        )}
        <span className="min-w-0">
          <strong className="block truncate text-body font-semibold">{titleNode}</strong>
          {activeArtist && (
            <small className="mt-[3px] block truncate text-small text-muted max-phone:mt-[1px] max-phone:max-w-full max-phone:leading-[1.3]">
              {loading ? (
                LOADING_NOTICE
              ) : (
                <>
                  {artistNode}
                  {activeAlbum && (
                    <span>
                      {' · '}
                      {albumNode}
                    </span>
                  )}
                </>
              )}
            </small>
          )}
        </span>
        {isLibrary && (
          <IconButton
            active={isLiked}
            // The label already says which way the press goes, so a pressed state on top of it
            // would be read out twice.
            aria-pressed={undefined}
            aria-label={
              isLiked ? `Remove ${activeTitle} from liked` : `Add ${activeTitle} to liked`
            }
            className="max-phone:hidden"
            disabled={!canToggleLiked || likedBusy}
            size="compact"
            onClick={() => toggleLikedTrack()}
          >
            <ThumbsUp size={16} fill={isLiked ? 'currentColor' : 'none'} />
          </IconButton>
        )}
      </div>
      {/* Middle: the transport, with the progress bar under it. On a phone only play and next
            stay, and the bar leaves the row to run along the player's top edge, where the
            handwritten rules in style.css draw its track from --progress. */}
      <div className="playback-controls flex flex-col items-center gap-[6px] max-phone:contents">
        <div className="flex items-center gap-[8px] text-muted max-phone:gap-[2px]">
          {isLibrary && (
            <IconButton
              active={shuffle}
              size="compact"
              aria-label="Shuffle"
              className="max-phone:hidden"
              onClick={toggleShuffle}
            >
              <Shuffle size={16} />
            </IconButton>
          )}
          {isLibrary ? (
            <IconButton
              size="compact"
              className="max-phone:hidden"
              aria-label="Previous track"
              onClick={previous}
            >
              <SkipBack size={17} fill="currentColor" />
            </IconButton>
          ) : (
            <IconButton
              size="compact"
              className="max-phone:hidden"
              aria-label="Restart preview"
              disabled={!ready}
              onClick={() => {
                const element = previewAudio.current
                if (element) {
                  element.currentTime = 0
                  void element
                    .play()
                    .catch(() => setNotice('Press play when you are ready.', 'info'))
                }
              }}
            >
              <RotateCcw size={16} />
            </IconButton>
          )}
          <button
            type="button"
            data-ui="icon-button"
            data-variant="play"
            className="inline-flex size-[38px] shrink-0 items-center justify-center rounded-pill border-0 bg-accent p-0 text-accent-ink coarse:min-h-11 coarse:min-w-11 max-phone:size-[44px] max-phone:bg-transparent max-phone:text-text"
            aria-label={playLabel({ playing, reconnecting, loading }, !isLibrary)}
            title={reconnecting ? RECONNECTING_NOTICE : undefined}
            disabled={!activeTitle}
            onClick={toggle}
          >
            <PlayIcon
              playing={playing}
              reconnecting={reconnecting}
              loading={loading}
              size={18}
              filled
            />
          </button>
          {isLibrary && (
            <IconButton
              size="compact"
              className="max-phone:size-[44px]"
              aria-label="Next track"
              onClick={() => next()}
            >
              <SkipForward size={17} fill="currentColor" />
            </IconButton>
          )}
          {isLibrary && (
            <IconButton
              active={repeat !== 'off'}
              size="compact"
              className="max-phone:hidden"
              aria-label={`Repeat ${repeat}`}
              onClick={cycleRepeat}
            >
              <Repeat size={16} />
              {repeat === 'one' && (
                <small className="absolute mt-[5px] block translate-x-[7px] translate-y-[7px] text-micro text-accent">
                  1
                </small>
              )}
            </IconButton>
          )}
        </div>
        <div className="flex w-full max-w-[520px] items-center gap-[10px] text-tiny text-faint tabular-nums max-phone:contents">
          <span className="w-[36px] shrink-0 text-right max-phone:hidden">
            {formatMinutesSeconds(position)}
          </span>
          <input
            className="h-[16px] min-w-0 flex-1 appearance-none bg-transparent accent-accent max-phone:absolute max-phone:top-[-6px] max-phone:left-[8px] max-phone:m-0 max-phone:block max-phone:h-[13px] max-phone:w-[calc(100%-16px)] max-phone:flex-none max-phone:disabled:opacity-60"
            aria-label={isLibrary ? 'Playback position' : 'Preview position'}
            type="range"
            min="0"
            max={seekMax}
            step="0.1"
            value={Math.min(position, seekMax)}
            disabled={!ready}
            style={seekStyle}
            onChange={(event) => seek(Number(event.target.value))}
          />
          <span className="w-[36px] shrink-0 max-phone:hidden">{formatMinutesSeconds(length)}</span>
        </div>
      </div>
      {/* Right: playlist, queue, volume, expand, and the close that ends playback. A phone
            keeps only the close. */}
      <div className="flex items-center justify-end gap-[4px] text-muted max-phone:contents">
        {isLibrary && (
          <IconButton
            aria-label={`Add ${activeTitle} to a playlist`}
            className="max-phone:hidden"
            disabled={!isLibrary}
            size="compact"
            onClick={() => openPlaylistDialog()}
          >
            <Plus size={17} />
          </IconButton>
        )}
        {isLibrary && (
          // The queue lives on Now Playing, so this is a link there.
          <Link
            data-ui="icon-button"
            className={iconButtonClassName(false, 'shrink-0 max-phone:hidden', 'compact')}
            aria-label="Queue"
            to="/now-playing"
          >
            <ListMusic size={17} />
          </Link>
        )}
        <IconButton
          size="compact"
          className="max-phone:hidden"
          aria-label={`${muted ? 'Unmute' : 'Mute'}${isLibrary ? '' : ' preview'}`}
          onClick={toggleMute}
        >
          {muted || volume === 0 ? <VolumeX size={17} /> : <Volume2 size={17} />}
        </IconButton>
        <input
          className="mx-[2px] h-[16px] w-[90px] appearance-none bg-transparent accent-accent max-tablet:w-[56px] max-phone:hidden"
          type="range"
          aria-label={isLibrary ? 'Volume' : 'Preview volume'}
          min="0"
          max="1"
          step="0.01"
          value={muted ? 0 : volume}
          style={volumeStyle}
          onChange={(event) => changeVolume(Number(event.target.value))}
        />
        {isLibrary && (
          // The cover beside the title is the link. This icon shows only where the cover does
          // too, so it is a second way to click, not a second stop for a keyboard or a reader.
          <Link
            data-ui="icon-button"
            className={iconButtonClassName(
              false,
              'shrink-0 max-tablet:hidden max-phone:hidden',
              'compact',
            )}
            aria-hidden="true"
            tabIndex={-1}
            to="/now-playing"
          >
            <Maximize2 size={16} />
          </Link>
        )}
        {(track || libraryTrack) && (
          <IconButton
            size="compact"
            className="max-phone:size-[44px]"
            aria-label={isLibrary ? 'Close player' : 'Close preview'}
            onClick={stop}
          >
            <X size={16} />
          </IconButton>
        )}
      </div>
    </footer>
  )
}

/** What the provider can ask of the dialog: the bar's and the pages' "Add to playlist" buttons. */
export type PlaylistDialogHandle = { open: () => void }

type PlaylistDialogProps = {
  /** How the provider reaches `open`, so the dialog's state stays out of its renders. */
  handle: Ref<PlaylistDialogHandle>
  isLibrary: boolean
  libraryTrack: LibraryTrack | null
  activeTitle: string | undefined
  activeArt: string | undefined
  /** The library's playlists, from the provider's query (it also reads the liked id off it). */
  playlists: LibraryPlaylist[]
  likedId: string | undefined
  playlistsLoading: boolean
  playlistsError: string | undefined
  playlistSongs: ReturnType<typeof usePlaylistSongs>
  setNotice: SetNotice
}

export function PlaylistDialog({
  handle,
  isLibrary,
  libraryTrack,
  activeTitle,
  activeArt,
  playlists,
  likedId,
  playlistsLoading,
  playlistsError,
  playlistSongs,
  setNotice,
}: PlaylistDialogProps) {
  const [playlistSearch, setPlaylistSearch] = useState('')
  const [newPlaylistName, setNewPlaylistName] = useState('')
  const [pickerOpen, setPickerOpen] = useState(false)
  const [expandedPlaylist, setExpandedPlaylist] = useState('')
  const playlistDialog = useRef<HTMLDialogElement>(null)
  const queryClient = useQueryClient()

  const playlistSearchTerms = playlistSearch.trim().toLocaleLowerCase()
  const matchingPlaylists = playlists
    .filter((playlist) => playlist.id !== likedId)
    .filter((playlist) =>
      playlistSearchTerms ? playlist.name.toLocaleLowerCase().includes(playlistSearchTerms) : true,
    )
  const availablePlaylists = matchingPlaylists.slice(0, PICKER_ROWS)
  // Membership decides whether a row offers Add or Remove, so the picker needs each
  // playlist's songs. Only the rows actually on show are fetched, and only while the
  // picker is open. They share the playlist page's cache key, so a change here shows
  // there without a reload.
  const playlistDetails = useQueries({
    queries: availablePlaylists.map((playlist) => ({
      queryKey: ['library-playlist', playlist.id],
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        api(`library/playlists/${encodeURIComponent(playlist.id)}`, libraryPlaylistDetailSchema, {
          signal,
        }),
      enabled: pickerOpen,
    })),
  })
  const songsByPlaylist = new Map(
    playlistDetails.flatMap((result) =>
      result.data ? [[result.data.id, result.data.entry] as const] : [],
    ),
  )
  const failedPlaylists = new Set(
    availablePlaylists.flatMap((playlist, at) =>
      playlistDetails[at]?.isError ? [playlist.id] : [],
    ),
  )
  const createPlaylist = useMutation({
    mutationFn: (name: string) =>
      api('library/playlists', libraryPlaylistDetailSchema, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name,
          song_ids: libraryTrack ? [libraryTrack.id] : [],
        }),
      }),
    onSuccess: (playlist) => {
      void queryClient.invalidateQueries({ queryKey: ['library-playlists'] })
      if (playlist.id) setNotice(`Created playlist ${playlist.name}.`, 'good')
      setNewPlaylistName('')
      closePlaylistDialog()
    },
  })

  function openPlaylistDialog() {
    setPlaylistSearch('')
    setNewPlaylistName('')
    setExpandedPlaylist('')
    setPickerOpen(true)
    playlistDialog.current?.showModal()
  }

  function closePlaylistDialog() {
    setPickerOpen(false)
    playlistDialog.current?.close()
  }

  useImperativeHandle(handle, () => ({ open: openPlaylistDialog }))

  const createBusy = createPlaylist.isPending

  function togglePlaylistTrack(playlist: LibraryPlaylist) {
    const trackId = libraryTrack?.id
    if (!trackId) return
    const index = (songsByPlaylist.get(playlist.id) ?? []).findIndex((item) => item.id === trackId)
    playlistSongs.mutation.mutate(
      index >= 0
        ? { playlistId: playlist.id, index }
        : { playlistId: playlist.id, songId: trackId },
    )
  }

  function submitNewPlaylist(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!libraryTrack) return
    const name = newPlaylistName.trim()
    if (name.length < 1) return
    if (name.length > PLAYLIST_NAME_MAX_LENGTH) return
    createPlaylist.mutate(name)
  }

  // Outside the footer, which Now Playing hides: `display: none` on an ancestor would take the
  // open dialog with it, and the page's Add to playlist button opens this one.
  return (
    isLibrary && (
      <PlaylistPicker
        dialogRef={playlistDialog}
        onClose={closePlaylistDialog}
        onClosed={() => setPickerOpen(false)}
        trackId={libraryTrack?.id ?? ''}
        trackTitle={activeTitle ?? 'this track'}
        trackArt={activeArt}
        search={playlistSearch}
        onSearch={setPlaylistSearch}
        loading={playlistsLoading}
        loadError={playlistsError}
        rows={availablePlaylists.map((playlist) => ({
          playlist,
          songs: songsByPlaylist.get(playlist.id),
          failed: failedPlaylists.has(playlist.id),
          busy: playlistSongs.busy(playlist.id),
        }))}
        matching={matchingPlaylists.length}
        limit={PICKER_ROWS}
        blocked={createBusy}
        expanded={expandedPlaylist}
        onExpand={setExpandedPlaylist}
        onRetry={(playlistId) =>
          void playlistDetails[
            availablePlaylists.findIndex((playlist) => playlist.id === playlistId)
          ]?.refetch()
        }
        onToggleTrack={togglePlaylistTrack}
        onRemoveSong={(playlistId, index) => playlistSongs.mutation.mutate({ playlistId, index })}
        newName={newPlaylistName}
        onNewName={setNewPlaylistName}
        onCreate={submitNewPlaylist}
        createBusy={createBusy}
        changeError={playlistSongs.mutation.error?.message || createPlaylist.error?.message}
      />
    )
  )
}

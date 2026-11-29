import { useEffect } from 'react'

import { Disc3, Pause, Play, X } from 'lucide-react'

import type { LibraryTrack } from '../../api'
import { RowMenu } from '../../components/row-menu'
import { cx } from '../../lib/cx'
import { useLayout } from '../../lib/layout'
import { IconButton } from '../../ui'
import { durationText, usePlayer } from '../player/player'
import { queueActions } from '../player/queue-actions'
import { cover } from './collection-items'
import { useLibraryDelete } from './library-delete'
import { useBrowseVirtual } from './virtual-browse'

/** Brings the row Now Playing's About tab pointed at into view once it is on screen. */
const showRow = (row: HTMLElement | null) => row?.scrollIntoView({ block: 'center' })

/** What the first column of a track row counts:
 *  - `track`: each song's number on its own album, which reads right in album order.
 *  - `position`: its place in this list, for a list a person ordered themselves.
 *  - `none`: nothing, for a list sorted by something a number says nothing about. */
type TrackNumbering = 'track' | 'position' | 'none'

// The columns of the Tracks view's table. It adds a cover to the title and a plays column, so it
// has its own template; the album and artist pages keep the plainer rows. The plays column reads
// its width from `--plays-width`, which the play bars widen (see `PLAY_BARS_WIDTH`).
const tableColumns = {
  numbered:
    'grid-cols-[34px_minmax(170px,2fr)_minmax(100px,1.3fr)_var(--plays-width,56px)_52px_24px] max-phone:grid-cols-[24px_minmax(0,1fr)_24px]',
  plain:
    'grid-cols-[minmax(170px,2fr)_minmax(100px,1.3fr)_var(--plays-width,56px)_52px_24px] max-phone:grid-cols-[minmax(0,1fr)_24px]',
}

/** A wider plays column, for the bar drawn beside each count. */
/** Classes for the table's column-title row, which looks different in a detail page, the room and classic. */
function headerClass(detail: boolean, room: boolean) {
  if (detail)
    return 'mb-[4px] border-b border-line pb-[8px] font-mono text-caption tracking-[0.6px]'
  if (room) return 'pb-[8px] font-mono text-caption tracking-[0.6px]'
  return 'bg-sunken py-[10px] text-tiny font-semibold tracking-[0.5px]'
}

const PLAY_BARS_WIDTH = '[--plays-width:96px]'

/** Fetch the next page once the rendered range is this many rows from the loaded end. */
const NEAR_END_TRACKS = 15

export function TrackList({
  tracks,
  source,
  numbering = 'track',
  highlightId = '',
  removing = false,
  onRemove,
  table: tableView = false,
  detail = false,
  virtualize = false,
  onNearEnd,
  thirdColumn = 'album',
  thumbs = true,
  playBars = false,
}: {
  tracks: LibraryTrack[]
  source: string
  numbering?: TrackNumbering
  /** A song to mark as the playing one even where the queue did not start from this list. */
  highlightId?: string
  removing?: boolean
  onRemove?: (index: number) => void
  /** The Tracks view's table: a header row, a cover on each song and a plays column. */
  table?: boolean
  /** A collection page's list: the table's columns without its frame, under a ruled header. */
  detail?: boolean
  /** What the third column says: the song's album, or its genre on an album's own page. */
  thirdColumn?: 'album' | 'genre'
  /** Whether each song shows its own cover; an album's rows would all repeat the one cover. */
  thumbs?: boolean
  /** Draw a bar beside each play count, scaled to the most played song in this list. */
  playBars?: boolean
  /** Window the rows to the scroll position: for the whole-library Tracks view, whose
   * rows could otherwise number in the thousands. Detail lists stay fully rendered. */
  virtualize?: boolean
  /** Called while the rendered rows are near the loaded end, to fetch ahead of the scroll. */
  onNearEnd?: () => void
}) {
  const table = tableView || detail
  const player = usePlayer()
  const deleting = useLibraryDelete()
  const room = useLayout() === 'room'
  const highlighted = highlightId ? tracks.findIndex((track) => track.id === highlightId) : -1
  const columns = cx(
    numbering === 'none' ? tableColumns.plain : tableColumns.numbered,
    playBars && PLAY_BARS_WIDTH,
  )
  const peakPlays = playBars ? Math.max(0, ...tracks.map((track) => track.playCount)) : 0
  const browseVirtual = useBrowseVirtual({
    countFor: () => tracks.length,
    estimate: 54,
    overscan: 10,
    room,
    enabled: virtualize,
  })
  const virtualEnd = browseVirtual.virtual.range?.endIndex ?? -1
  useEffect(() => {
    if (virtualize && onNearEnd && virtualEnd >= tracks.length - NEAR_END_TRACKS) onNearEnd()
  }, [onNearEnd, tracks.length, virtualEnd, virtualize])
  const renderRow = (track: LibraryTrack, index: number) => {
    // A playlist may hold the same song twice, and the same song appears in several
    // collections, so the queue and the position are both part of "the playing row".
    // An edited queue no longer lines up with the list, so its places say nothing about a row.
    // A shuffled one does not either, so there the song alone marks the row.
    const current =
      player.source === source &&
      !player.edited &&
      (player.shuffle || player.currentIndex === index) &&
      player.libraryTrack?.id === track.id
    const playing = current && player.playing
    const marked = current || index === highlighted
    return (
      <div
        className={cx(
          'library-track-row flex items-center',
          (table && room) || detail ? 'rounded-[10px]' : 'border-b border-line',
          tableView && !room && 'last:border-b-0',
          table && marked && 'bg-accent/10',
        )}
        key={`${track.id}-${index}`}
      >
        <button
          ref={index === highlighted ? showRow : undefined}
          aria-current={marked ? 'true' : undefined}
          className={cx(
            'library-track-play grid w-full items-center gap-[12px] rounded-md border-0 px-[12px] text-left text-inherit hover:bg-hover coarse:min-h-11',
            table ? `py-[8px] ${columns}` : 'py-[10px]',
            !table &&
              (numbering === 'none'
                ? 'grid-cols-[minmax(170px,2fr)_minmax(100px,1fr)_52px_24px] max-phone:grid-cols-[minmax(0,1fr)_24px]'
                : 'grid-cols-[34px_minmax(170px,2fr)_minmax(100px,1fr)_52px_24px] max-phone:grid-cols-[24px_minmax(0,1fr)_24px]'),
            marked && !table ? 'bg-hover' : 'bg-transparent',
          )}
          onClick={() => (current ? player.toggle() : player.playLibrary(tracks, index, source))}
        >
          {numbering !== 'none' && (
            <span
              className={cx(
                'text-small text-muted',
                table && 'text-right',
                table && (room || detail) && 'font-mono text-tiny',
                table && marked && 'text-accent',
              )}
            >
              {numbering === 'position' ? index + 1 : (track.track ?? index + 1)}
            </span>
          )}
          <span className={cx('min-w-0', table ? 'flex items-center gap-[10px]' : 'grid')}>
            {table && thumbs && (
              <span
                className={cx(
                  'grid h-[36px] w-[36px] flex-none place-items-center overflow-hidden bg-raised text-faint',
                  room ? 'rounded-md' : 'rounded-[5px]',
                )}
              >
                {track.coverArt ? (
                  <img
                    src={cover(track.coverArt)}
                    alt=""
                    loading="lazy"
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <Disc3 size={16} />
                )}
              </span>
            )}
            <span className="grid min-w-0 gap-[3px]">
              {/* No aria-label: the name is the row's own text, so it holds what is shown, with the
                  verb ahead of the title. */}
              <span className="sr-only">{playing ? 'Pause' : 'Play'} </span>
              <strong
                className={cx(table && 'text-body font-medium', table && marked && 'text-accent')}
              >
                {track.title}
              </strong>
              <small className="text-small text-muted">{track.artist}</small>
              {track.playbackWarning && (
                <small className="text-small text-muted">{track.playbackWarning}</small>
              )}
            </span>
          </span>
          {/* A long album name wraps to two lines and then stops, so it cannot stretch the row. */}
          <small
            className="line-clamp-2 min-w-0 text-small text-muted [overflow-wrap:anywhere] max-phone:hidden"
            title={track.album}
          >
            {thirdColumn === 'genre' ? track.genre : track.album}
          </small>
          {table && (
            <span
              className={cx(
                'text-right text-small text-faint max-phone:hidden',
                (room || detail) && 'font-mono text-tiny',
                playBars && 'flex items-center justify-end gap-[8px]',
              )}
            >
              {playBars && peakPlays > 0 && (
                <span aria-hidden="true" className="h-[6px] flex-1 overflow-hidden rounded-full">
                  <span
                    className={cx(
                      'block h-full rounded-full',
                      track.playCount === peakPlays ? 'bg-accent' : 'bg-chart-idle',
                    )}
                    style={{ width: `${Math.round((track.playCount / peakPlays) * 100)}%` }}
                  />
                </span>
              )}
              {track.playCount.toLocaleString()}
            </span>
          )}
          <time
            className={cx(
              'text-small text-muted max-phone:hidden',
              table && 'text-right',
              table && (room || detail) && 'font-mono text-tiny',
            )}
          >
            {durationText(track.duration)}
          </time>
          {playing ? <Pause size={15} /> : <Play size={15} fill="currentColor" />}
        </button>
        <RowMenu
          className="mr-[5px]"
          label={`More actions for ${track.title}`}
          actions={[
            ...queueActions(
              () => player.playNext([track]),
              () => player.addToQueue([track]),
            ),
            {
              label: 'Delete from library…',
              disabled: deleting.pending,
              onSelect: () => deleting.remove('track', track.id, track.title),
            },
          ]}
        />
        {onRemove && (
          <IconButton
            className="mr-[5px] w-[38px] flex-none"
            aria-label={`Remove ${track.title} from playlist`}
            // Removal is positional, so a second click during the first would send an
            // index measured against the old list and delete a different song.
            disabled={removing}
            onClick={() => onRemove(index)}
          >
            <X size={16} />
          </IconButton>
        )}
      </div>
    )
  }
  const { virtual, useElement, scrollMargin } = browseVirtual
  return (
    <div
      className={cx(
        'library-tracks grid',
        tableView && !room && 'overflow-hidden rounded-[12px] border border-line',
        (tableView && room) || detail ? 'gap-[2px]' : '',
      )}
    >
      {table && (
        <div
          aria-hidden="true"
          className={cx(
            // Room for the row menu, and on a playlist the remove button beside it (38px + 5px).
            'flex items-center text-faint max-phone:hidden',
            onRemove ? 'pr-[89px]' : 'pr-[46px]',
            headerClass(detail, room),
          )}
        >
          <span className={cx('grid w-full items-center gap-[12px] px-[12px]', columns)}>
            {numbering !== 'none' && <span className="text-right">#</span>}
            <span>TITLE</span>
            <span>{thirdColumn === 'genre' ? 'GENRE' : 'ALBUM'}</span>
            <span className="text-right">PLAYS</span>
            <span className="text-right">TIME</span>
            <span />
          </span>
        </div>
      )}
      {virtualize ? (
        <div
          ref={browseVirtual.container}
          className="relative w-full"
          style={{ height: virtual.getTotalSize() - (useElement ? 0 : scrollMargin) }}
        >
          {virtual.getVirtualItems().map((row) => {
            const track = tracks[row.index]
            return track ? (
              <div
                key={row.key}
                data-index={row.index}
                ref={virtual.measureElement}
                className="absolute top-0 left-0 w-full"
                style={{
                  transform: `translateY(${row.start - (useElement ? 0 : scrollMargin)}px)`,
                  paddingBottom: table && (room || detail) ? 2 : 0,
                }}
              >
                {renderRow(track, row.index)}
              </div>
            ) : null
          })}
        </div>
      ) : (
        tracks.map(renderRow)
      )}
    </div>
  )
}

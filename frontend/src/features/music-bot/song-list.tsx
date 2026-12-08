import { Minus, Music } from 'lucide-react'

import type { BotReply } from '../../api'
import { usePhone } from '../../lib/use-phone'
import { cover } from '../library/collection-items'
import { durationText } from '../player/player'
import { useBotChat } from './bot-chat'
import { PinToggle } from './pin-toggle'
import { SongMenu } from './song-menu'

/** A song's cover at 36px, or a note where it has none. */
function SongArt({ coverArt }: { coverArt?: string }) {
  return (
    <span
      aria-hidden="true"
      className="grid size-[36px] shrink-0 place-items-center overflow-hidden rounded-[6px] bg-hover text-faint"
    >
      {coverArt ? (
        <img src={cover(coverArt)} alt="" loading="lazy" className="size-full object-cover" />
      ) : (
        <Music size={15} />
      )}
    </span>
  )
}

/** The proposed songs as rows, with each song's pin, remove and More controls. */
export function SongList({
  songs,
  draft,
  editable,
  pinned,
  freed,
  locked,
  busy,
  menuFor,
  onMenuChange,
}: {
  songs: BotReply['tracks']
  draft: boolean
  /** A library search, whose songs can be pinned for Another set. */
  editable: boolean
  pinned: ReadonlySet<string>
  /** Songs that can still be removed while a problem holds the rest. */
  freed: readonly string[]
  /** Pinning and removing wait while something else is in flight. */
  locked: boolean
  /** Playing one song waits while anything at all is going on. */
  busy: boolean
  /** The song whose More menu is open. */
  menuFor: string | null
  onMenuChange: (id: string | null) => void
}) {
  const chat = useBotChat()
  // A phone gives the title the row: the length moves under it, beside the artist.
  const phone = usePhone()
  // A row is: [number] art, title and artist, [pin], length, [remove], more. The draft numbers its
  // rows and puts a remove on each; the pin is only there for a library search.
  const columns = [
    draft && '20px',
    '36px',
    'minmax(0,1fr)',
    editable && 'auto',
    !phone && 'auto',
    draft && 'auto',
    'auto',
  ]
    .filter(Boolean)
    .join(' ')

  return (
    <ol aria-label="Proposed songs" className="m-0 grid list-none border-t border-line p-0">
      {songs.map((track, index) => (
        <li
          key={track.id}
          style={{ gridTemplateColumns: columns }}
          className="relative grid items-center gap-[10px] border-b border-line py-[7px] pr-0 pl-[2px]"
        >
          {draft && (
            <span className="font-mono text-[11px] text-faint tabular-nums">{index + 1}</span>
          )}
          <SongArt coverArt={track.coverArt} />
          <span className="grid min-w-0 gap-[2px]">
            <strong className="truncate text-small font-medium">{track.title}</strong>
            {phone ? (
              <small className="flex min-w-0 gap-[6px] text-tiny text-muted">
                <span className="truncate">{track.artist}</span>
                <time className="shrink-0 tabular-nums">{durationText(track.duration)}</time>
              </small>
            ) : (
              <small className="truncate text-tiny text-muted">{track.artist}</small>
            )}
          </span>
          {editable && (
            <PinToggle
              title={track.title}
              pinned={pinned.has(track.id)}
              disabled={locked}
              onToggle={() => chat.togglePin(track.id)}
            />
          )}
          {!phone && (
            <time className="text-tiny whitespace-nowrap text-muted tabular-nums">
              {durationText(track.duration)}
            </time>
          )}
          {draft && (
            <button
              type="button"
              aria-label={`Remove ${track.title}`}
              disabled={locked && !freed.includes(track.id)}
              onClick={() => void chat.removeSong(track.id)}
              className="grid size-[28px] place-items-center rounded-[6px] border-0 bg-transparent p-0 text-faint hover:bg-hover hover:text-text disabled:opacity-50 coarse:size-11"
            >
              <Minus size={14} aria-hidden="true" />
            </button>
          )}
          <SongMenu
            title={track.title}
            open={menuFor === track.id}
            onOpenChange={(value) => onMenuChange(value ? track.id : null)}
            reference={chat.reference?.id === track.id}
            disabled={busy}
            removeDisabled={locked && !freed.includes(track.id)}
            onReference={() =>
              chat.setReference({ id: track.id, label: `${track.title} · ${track.artist}` })
            }
            onPlay={() => void chat.apply('play', track.id)}
            onRemove={() => void chat.removeSong(track.id)}
          />
        </li>
      ))}
    </ol>
  )
}

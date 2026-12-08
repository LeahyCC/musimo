import type { BotReply } from '../../api'
import { cx } from '../../lib/cx'
import { durationText } from '../player/player'
import { useBotChat } from './bot-chat'
import { PinToggle } from './pin-toggle'

/** The Windows 95 list view: a table with column headers, as the skin's design draws it. */
export function SongTable({
  total,
  songs,
  locked,
  editable,
  pinned,
  freed,
}: {
  /** How many songs the whole list has, which can be more than are shown. */
  total: number
  songs: BotReply['tracks']
  /** Delete takes a song off the list, which waits while something else is in flight. */
  locked: boolean
  /** A library search, whose songs can be pinned for Another set. */
  editable: boolean
  pinned: ReadonlySet<string>
  /** Songs that can still be deleted while a problem holds the rest. */
  freed: readonly string[]
}) {
  const chat = useBotChat()
  const columns = editable
    ? 'grid-cols-[minmax(0,1fr)_110px_46px_52px]'
    : 'grid-cols-[minmax(0,1fr)_110px_46px]'
  return (
    <div role="table" aria-label="Proposed songs" data-bot="list-view" className="grid">
      <div role="row" className={cx('grid', columns)}>
        <span role="columnheader" data-bot="column">
          Title
        </span>
        <span role="columnheader" data-bot="column">
          Artist
        </span>
        <span role="columnheader" data-bot="column">
          Length
        </span>
        {editable && (
          <span role="columnheader" data-bot="column">
            Pin
          </span>
        )}
      </div>
      {songs.map((track) => {
        const picked = chat.reference?.id === track.id
        return (
          <div
            key={track.id}
            role="row"
            aria-selected={picked}
            data-bot="list-row"
            tabIndex={0}
            title="Enter uses this song as the reference. Delete removes it from the list."
            onKeyDown={(event) => {
              if (event.key === 'Enter')
                chat.setReference({ id: track.id, label: `${track.title} · ${track.artist}` })
              if (event.key === 'Delete' && (!locked || freed.includes(track.id)))
                void chat.removeSong(track.id)
            }}
            onClick={() =>
              chat.setReference({ id: track.id, label: `${track.title} · ${track.artist}` })
            }
            className={cx('grid cursor-default', columns)}
          >
            <span role="cell" className="truncate px-[5px] py-[2px]">
              {track.title}
            </span>
            <span role="cell" className="truncate px-[5px] py-[2px]">
              {track.artist}
            </span>
            <span role="cell" className="px-[5px] py-[2px]">
              {durationText(track.duration)}
            </span>
            {editable && (
              <span role="cell" className="px-[5px] py-[2px]">
                <PinToggle
                  title={track.title}
                  pinned={pinned.has(track.id)}
                  disabled={locked}
                  onToggle={() => chat.togglePin(track.id)}
                />
              </span>
            )}
          </div>
        )
      })}
      <span className="sr-only">{total} songs in all</span>
    </div>
  )
}

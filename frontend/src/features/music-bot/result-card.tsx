import { useState } from 'react'

import type { BotReply } from '../../api'
import { cx } from '../../lib/cx'
import { useTheme } from '../../theme/store'
import { usePlayer } from '../player/player'
import { AppliedNotice } from './applied-notice'
import { useBotChat } from './bot-chat'
import { filterChips, lengthText, shortMinutes } from './bot-replies'
import { CardActions } from './card-actions'
import { CardEdits } from './card-edits'
import { CardHeading } from './card-heading'
import { foldLabel, openingSongs } from './card-text'
import { ActiveFilters, NoMatches } from './filter-chips'
import { MissingPanel, PreviewFacts, ProblemPanel, SavedLine } from './preview-panels'
import { SongList } from './song-list'
import { SongTable } from './song-table'

/**
 * A result stays a preview until one of its actions is pressed. Every card says so, says what it
 * is based on, and shows the filters that made it; removing a filter sends a follow-up. A stored
 * revision shows what its songs add up to and about six that stand for a long list, with the
 * whole list one press away. A short one is shown whole. Every action confirms that revision.
 */
export function ResultCard({
  reply,
  variant = 'inline',
}: {
  reply: BotReply
  /** `draft` is the Listening room's side panel: every song, numbered, with a remove on each. */
  variant?: 'inline' | 'draft'
}) {
  const draft = variant === 'draft'
  const chat = useBotChat()
  const win95 = useTheme().skin === 'win95'
  const [showAll, setShowAll] = useState(false)
  const [menuFor, setMenuFor] = useState<string | null>(null)
  const player = usePlayer()
  const applied = chat.applied && chat.applied.undo !== 'done' ? chat.applied : null
  // The player stops offering Undo once the queue moves on, so the refusal shows straight away
  // rather than after a press that cannot work.
  const refused = applied !== null && (applied.undo === 'refused' || !player.canUndoBotQueue)
  const busy =
    chat.thinking || chat.applying || chat.confirming || chat.holding || chat.locked !== null
  // Taking a song off stores a new preview, so it waits while anything else is in flight and
  // while a confirmation's outcome is unsettled.
  const changing = chat.thinking || chat.applying || chat.confirming || chat.problem !== null
  const chips = filterChips(reply.plan)
  const filters = chips.map((chip) => chip.value)
  const short = shortMinutes(reply)
  // Everything a shortfall left out on purpose, artists and genres alike.
  const excluded = [...reply.plan.exclude_artists, ...reply.plan.exclude_genres]
  const { preview, problem } = chat
  const opening = openingSongs(reply.tracks, preview)
  const foldable = opening.length > 0 && opening.length < reply.tracks.length
  const songs = showAll || !foldable || draft ? reply.tracks : opening
  // Another set and Add a song need a library search to draw from; the server refuses them on a
  // refinement of a list, so they are not offered there. Nor on a preview that names songs the
  // library lost, which has to be refreshed first.
  const editable = preview !== null && preview.intent.scope === 'library' && !preview.missing
  const pinned = new Set(chat.pins)
  // A kept song that cannot play is named by the problem on the card, and is the one thing that
  // can still be taken off while that problem shows.
  const freed = problem?.kind === 'unavailable' ? problem.songs : []

  return (
    <div
      data-bot="card"
      data-variant={variant}
      className={cx(
        'relative grid min-w-0 gap-[12px] text-small text-text',
        draft
          ? 'min-h-full content-start p-[18px]'
          : 'rounded-[12px] border border-line bg-raised p-[14px]',
      )}
    >
      <CardHeading
        draft={draft}
        win95={win95}
        applied={applied !== null}
        scope={reply.plan.scope}
        filters={filters}
        revision={preview?.revision}
        discovery={preview?.intent.filters.discovery}
      />
      <p className="m-0 leading-[1.5] text-pretty">{reply.summary}</p>
      <ActiveFilters chips={chips} disabled={busy} />
      {preview && <MissingPanel preview={preview} />}
      {preview && reply.tracks.length > 0 && (
        <PreviewFacts preview={preview} approvedSeconds={reply.total_seconds} />
      )}
      {short > 0 && reply.tracks.length > 0 && (
        <p
          role="note"
          className="m-0 flex gap-[8px] rounded-[8px] bg-warn-bg px-[11px] py-[9px] leading-[1.45] text-warn"
        >
          <strong className="shrink-0 font-semibold">{short} min short.</strong>
          <span>
            Only {reply.tracks.length} {reply.tracks.length === 1 ? 'song fits' : 'songs fit'} these
            filters. No exclusions were relaxed
            {excluded.length
              ? `, so ${excluded.join(' and ')} ${excluded.length === 1 ? 'stays' : 'stay'} out`
              : ''}
            .
          </span>
        </p>
      )}
      {chat.stale && !applied && (
        <p className="m-0 text-tiny text-muted">
          Restored from earlier. Send a follow-up to check the current queue before applying.
        </p>
      )}

      {reply.tracks.length > 0 && (
        <>
          {win95 ? (
            <SongTable
              total={reply.tracks.length}
              songs={songs}
              locked={changing}
              editable={editable}
              pinned={pinned}
              freed={freed}
            />
          ) : (
            <SongList
              songs={songs}
              draft={draft}
              editable={editable}
              pinned={pinned}
              freed={freed}
              locked={changing}
              busy={busy}
              menuFor={menuFor}
              onMenuChange={setMenuFor}
            />
          )}
          <div className="flex items-baseline justify-between gap-[10px] text-tiny text-muted">
            {foldable && !draft ? (
              <button
                type="button"
                className="border-0 bg-transparent p-0 text-small whitespace-nowrap text-accent underline-offset-2 hover:underline coarse:min-h-11"
                aria-expanded={showAll}
                onClick={() => setShowAll((value) => !value)}
              >
                {foldLabel(showAll, preview !== null, reply.tracks.length)}
              </button>
            ) : (
              <span />
            )}
            <span className="whitespace-nowrap tabular-nums">
              Total {lengthText(reply.total_seconds)}
            </span>
          </div>
          {editable && <CardEdits tracks={reply.tracks} disabled={changing} />}
        </>
      )}
      {reply.tracks.length === 0 && !preview?.missing && (
        <NoMatches plan={reply.plan} disabled={busy} />
      )}

      <ProblemPanel />
      <SavedLine />
      <CardActions
        hidden={
          applied !== null ||
          problem !== null ||
          Boolean(preview?.missing) ||
          reply.tracks.length === 0
        }
        draft={draft}
        win95={win95}
        busy={busy}
        filters={filters}
      />
      <AppliedNotice applied={applied} refused={refused} playing={player.playing} busy={busy} />
    </div>
  )
}

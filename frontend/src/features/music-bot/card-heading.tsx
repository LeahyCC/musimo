import type { BotScope } from '../../api'
import { cx } from '../../lib/cx'
import { defaultPlaylistName, eyebrowText } from './card-text'
import { DISCOVERY_LABELS } from './proposals'
import type { Discovery } from './proposals'

const SCOPE_LABELS = {
  library: 'WHOLE LIBRARY',
  proposal: 'THIS SELECTION',
  queue: 'UP NEXT',
} as const

/**
 * The top of a result card: whether anything has been applied yet, and what the list is drawn from.
 * The draft panel also gives the selection a title.
 */
export function CardHeading({
  draft,
  win95,
  applied,
  scope,
  filters,
  revision,
  discovery,
}: {
  draft: boolean
  win95: boolean
  applied: boolean
  scope: BotScope
  /** The active filter values, which title a draft. */
  filters: string[]
  /** The stored revision's number, if there is one. */
  revision: number | undefined
  discovery: Discovery | undefined
}) {
  if (draft)
    return (
      <div className="grid gap-[10px]">
        <div className="flex items-center gap-[8px] font-mono text-[10.5px] tracking-[0.6px]">
          <span
            className="rounded-[5px] bg-partial-bg px-[7px] py-[3px] whitespace-nowrap text-partial"
            data-bot="eyebrow"
          >
            {applied ? 'IN YOUR QUEUE' : 'DRAFT · NOT PLAYING'}
          </span>
          <span className="text-faint">REV {revision ?? 1}</span>
          <span className="ml-auto whitespace-nowrap text-faint">{SCOPE_LABELS[scope]}</span>
        </div>
        <h3 className="m-0 text-[20px] leading-[1.2] font-semibold tracking-[-0.4px]">
          {defaultPlaylistName(filters, 'Your selection')}
        </h3>
      </div>
    )

  return (
    <div className="flex items-center justify-between gap-[10px] text-micro tracking-[1.2px] text-faint">
      <span
        className={cx('font-semibold whitespace-nowrap', !win95 && !applied && 'text-partial')}
        data-bot="eyebrow"
      >
        {eyebrowText(win95, applied)}
      </span>
      <span className="whitespace-nowrap">
        {SCOPE_LABELS[scope]}
        {discovery ? ` · ${DISCOVERY_LABELS[discovery].toUpperCase()}` : ''}
        {revision !== undefined && revision > 1 ? ` · REVISION ${revision}` : ''}
      </span>
    </div>
  )
}

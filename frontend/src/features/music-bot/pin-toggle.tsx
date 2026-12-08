import { Pin } from 'lucide-react'

import { cx } from '../../lib/cx'

/**
 * Keeps a song when the rest of the set is drawn again. The label stays "Pin" and the state is
 * `aria-pressed`, so a screen reader hears one button that is on or off rather than a name that
 * changes under it. Clicks bubble to a Windows 95 row, which would make the song the reference, so
 * they stop here.
 */
export function PinToggle({
  title,
  pinned,
  disabled,
  onToggle,
}: {
  title: string
  pinned: boolean
  disabled: boolean
  onToggle: () => void
}) {
  return (
    <button
      type="button"
      aria-pressed={pinned}
      aria-label={`Pin ${title}`}
      disabled={disabled}
      onClick={(event) => {
        event.stopPropagation()
        onToggle()
      }}
      className={cx(
        'inline-flex min-h-[32px] items-center gap-[4px] rounded-pill border bg-transparent px-[8px] text-tiny whitespace-nowrap hover:bg-hover disabled:opacity-50 coarse:min-h-11',
        pinned ? 'border-accent text-accent' : 'border-transparent text-muted hover:text-text',
      )}
    >
      <Pin size={13} aria-hidden="true" fill={pinned ? 'currentColor' : 'none'} />
      Pin
    </button>
  )
}

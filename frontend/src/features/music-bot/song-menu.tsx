import { useEffect, useId, useRef } from 'react'
import type { KeyboardEvent } from 'react'

import { Ellipsis } from 'lucide-react'

import { cx } from '../../lib/cx'

type SongMenuProps = {
  title: string
  open: boolean
  onOpenChange: (open: boolean) => void
  reference: boolean
  disabled: boolean
  removeDisabled: boolean
  onReference: () => void
  onPlay: () => void
  onRemove: () => void
}

/** A song's More menu: Use as reference, Play this song, Remove from this list. */
export function SongMenu({
  title,
  open,
  onOpenChange,
  reference,
  disabled,
  removeDisabled,
  onReference,
  onPlay,
  onRemove,
}: SongMenuProps) {
  const button = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const menuId = useId()

  useEffect(() => {
    if (!open) return
    menu.current?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus()
    const close = (event: PointerEvent) => {
      if (!menu.current?.contains(event.target as Node) && event.target !== button.current)
        onOpenChange(false)
    }
    document.addEventListener('pointerdown', close)
    return () => document.removeEventListener('pointerdown', close)
  }, [open, onOpenChange])

  function choose(action: () => void) {
    onOpenChange(false)
    button.current?.focus()
    action()
  }

  function keys(event: KeyboardEvent<HTMLDivElement>) {
    const items = [
      ...(menu.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? []),
    ]
    const at = items.indexOf(document.activeElement as HTMLButtonElement)
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      onOpenChange(false)
      button.current?.focus()
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const step = event.key === 'ArrowDown' ? 1 : -1
      items[(at + step + items.length) % items.length]?.focus()
    } else if (event.key === 'Tab') onOpenChange(false)
  }

  const item =
    'rounded-[6px] border-0 bg-transparent px-[12px] py-[9px] text-left text-small whitespace-nowrap text-text hover:bg-hover focus-visible:bg-hover coarse:min-h-11'
  return (
    <>
      <button
        ref={button}
        type="button"
        aria-label={`More actions for ${title}`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => onOpenChange(!open)}
        className="inline-flex min-h-[32px] min-w-[32px] items-center justify-center rounded-[6px] border-0 bg-transparent p-0 text-muted hover:bg-hover hover:text-text coarse:min-h-11 coarse:min-w-11"
      >
        <Ellipsis size={17} aria-hidden="true" />
      </button>
      {open && (
        <div
          ref={menu}
          id={menuId}
          role="menu"
          aria-label={`More actions for ${title}`}
          onKeyDown={keys}
          className="absolute top-[calc(100%-2px)] right-0 z-overlay grid min-w-[190px] gap-[2px] rounded-[8px] border border-line bg-raised p-[4px] shadow-[0_14px_36px_color-mix(in_oklab,var(--color-shadow)_53%,transparent)]"
        >
          <button
            type="button"
            role="menuitem"
            className={cx(item, reference && 'text-accent')}
            onClick={() => choose(onReference)}
          >
            {reference ? 'Reference song' : 'Use as reference'}
          </button>
          <button
            type="button"
            role="menuitem"
            className={item}
            disabled={disabled}
            onClick={() => choose(onPlay)}
          >
            Play this song
          </button>
          <button
            type="button"
            role="menuitem"
            className={item}
            disabled={removeDisabled}
            onClick={() => choose(onRemove)}
          >
            Remove from this list
          </button>
        </div>
      )}
    </>
  )
}

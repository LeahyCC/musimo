import { forwardRef } from 'react'
import type { ButtonHTMLAttributes } from 'react'

import { cx } from '../lib/cx'
import type { ClassName } from '../lib/cx'

/**
 * `compact` is the 32 by 36 box a crowded row uses: the footer player and the playlist picker.
 * `box` is the 36px square the library's play, shuffle and delete share in a row's action cluster.
 */
export type IconButtonSize = 'default' | 'compact' | 'box'
/**
 * `outlined` draws a border and takes the surrounding text color: the actions on a job card.
 * `accent` is the album download control: a soft border, accent ink, and on a card a wash of the
 * page color so the icon reads over artwork. `on-media` is the Now Playing stage's controls, drawn
 * over artwork or the visualizer, so they take the on-media color a theme keeps light. `play` is
 * the round accent play and pause button of the footer player and the stage.
 */
export type IconButtonVariant =
  'plain' | 'outlined' | 'accent' | 'accent-washed' | 'on-media' | 'play'

const RESTING_INK: Record<IconButtonVariant, string | undefined> = {
  'plain': 'text-muted',
  'outlined': 'text-text',
  'accent': 'text-accent',
  'accent-washed': 'text-accent',
  'on-media': 'text-on-media',
  // The play button sets its own ink in its base classes.
  'play': undefined,
}

/** Text color: the accent variants and any toggled-on button are accent, the rest rest on their variant. */
function inkClass(variant: IconButtonVariant, active?: boolean) {
  if (variant === 'play') return undefined
  return active ? 'text-accent' : RESTING_INK[variant]
}

/** The `.icon-button` look as a class string, for an element the component can't wrap (a routed link). */
export function iconButtonClassName(
  active?: boolean,
  className?: ClassName,
  size: IconButtonSize = 'default',
  variant: IconButtonVariant = 'plain',
) {
  return cx(
    'inline-flex items-center justify-center',
    variant === 'play'
      ? 'h-[35px] w-[35px] shrink-0 rounded-pill border-0 bg-accent p-0 text-accent-ink'
      : 'p-[7px]',
    (variant === 'plain' || variant === 'on-media') && 'border-0 bg-transparent',
    variant === 'outlined' && 'rounded-[8px] border border-line-strong bg-transparent',
    variant === 'accent' && 'rounded-[8px] border border-line bg-transparent',
    variant === 'accent-washed' && 'rounded-[8px] border border-line bg-canvas/93',
    size === 'compact' && 'min-h-[36px] min-w-[32px]',
    size === 'box' && 'h-[36px] w-[36px]',
    // After the size, so a touch screen still gets its 44px whatever the row asked for.
    'coarse:min-h-11 coarse:min-w-11',
    inkClass(variant, active),
    className,
  )
}

export interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** A toggled-on look (accent color) plus the matching `aria-pressed`, for on/off controls. */
  active?: boolean
  size?: IconButtonSize
  variant?: IconButtonVariant
}

export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { active, size, variant, className, type = 'button', ...props },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      aria-pressed={active}
      data-ui="icon-button"
      data-variant={variant}
      className={iconButtonClassName(active, className, size, variant)}
      {...props}
    />
  )
})

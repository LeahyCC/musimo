import { X } from 'lucide-react'

import type { BotReply } from '../../api'
import { useBotChat } from './bot-chat'
import { loosenChips } from './bot-replies'
import type { FilterChip } from './bot-replies'

/* The filters behind a result. Pressing one away, or loosening one, sends a follow-up. */

const chipClassName =
  'inline-flex h-[26px] items-center gap-[2px] rounded-pill bg-active py-0 pr-[2px] pl-[10px] text-tiny whitespace-nowrap text-text coarse:h-11'

export function ActiveFilters({ chips, disabled }: { chips: FilterChip[]; disabled: boolean }) {
  const chat = useBotChat()
  if (chips.length === 0) return null
  return (
    <ul aria-label="Active filters" className="m-0 flex list-none flex-wrap gap-[6px] p-0">
      {chips.map((chip) => (
        <li key={`${chip.label}${chip.value}`} className={chipClassName}>
          {chip.label && <span className="text-muted">{chip.label}</span>}
          <span>{chip.value}</span>
          <button
            type="button"
            aria-label={`Remove filter ${chip.value}`}
            disabled={disabled}
            onClick={() => void chat.send(chip.followUp)}
            className="grid size-[22px] place-items-center rounded-pill border-0 bg-transparent p-0 text-muted hover:bg-active hover:text-text disabled:opacity-50 coarse:size-10"
          >
            <X size={12} aria-hidden="true" />
          </button>
        </li>
      ))}
    </ul>
  )
}

/** What an empty answer offers instead of songs. */
export function NoMatches({ plan, disabled }: { plan: BotReply['plan']; disabled: boolean }) {
  const chat = useBotChat()
  return (
    <div className="grid gap-[10px]">
      <p className="m-0 text-small leading-[1.5] text-muted">
        None of your library matches all of these filters.
        {loosenChips(plan).length > 0 && ' Loosen one filter?'}
      </p>
      <div className="flex flex-wrap gap-[8px]">
        {loosenChips(plan).map((chip) => (
          <button
            key={chip.followUp}
            type="button"
            data-ui="button"
            data-variant="default"
            disabled={disabled}
            onClick={() => void chat.send(chip.followUp)}
            className="inline-flex min-h-[34px] items-center rounded-pill border border-line-strong bg-hover px-[12px] text-small font-medium whitespace-nowrap text-text first-letter:uppercase disabled:opacity-50 coarse:min-h-11"
          >
            {chip.followUp}
          </button>
        ))}
      </div>
    </div>
  )
}

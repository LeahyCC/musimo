import { Link } from '@tanstack/react-router'
import { Check, Undo2 } from 'lucide-react'

import { Button } from '../../ui'
import { useBotChat } from './bot-chat'
import type { Applied } from './bot-chat-state'
import { appliedText } from './bot-replies'

/** What a card says once its songs are in the queue: Undo, or why Undo can no longer work. */
export function AppliedNotice({
  applied,
  refused,
  playing,
  busy,
}: {
  applied: Pick<Applied, 'action' | 'count'> | null
  refused: boolean
  playing: boolean
  busy: boolean
}) {
  const chat = useBotChat()
  return (
    <>
      {applied && !refused && (
        <div
          role="status"
          className="flex items-center gap-[10px] rounded-[8px] border border-good-line bg-good-bg py-[8px] pr-[8px] pl-[11px] leading-[1.4] text-good"
        >
          <Check size={16} aria-hidden="true" className="shrink-0" />
          <span className="flex-1">{appliedText(applied.action, applied.count, playing)}</span>
          <Button
            className="min-h-[34px] shrink-0 px-[11px] py-0"
            disabled={busy}
            onClick={chat.undo}
          >
            <Undo2 size={14} aria-hidden="true" />
            Undo
          </Button>
        </div>
      )}
      {refused && (
        <div
          role="alert"
          className="grid gap-[8px] rounded-[8px] bg-warn-bg px-[11px] py-[9px] leading-[1.45] text-warn"
        >
          <span>
            <strong className="font-semibold">Can&rsquo;t undo.</strong> The queue changed after my
            edit, so undoing now would throw away your changes. Nothing was undone.
          </span>
          <div className="flex items-center gap-[8px]">
            <Button className="min-h-[34px] px-[11px] py-0" disabled>
              <Undo2 size={14} aria-hidden="true" />
              Undo
            </Button>
            <Link
              to="/now-playing"
              className="text-text underline coarse:min-h-11 coarse:content-center"
            >
              View queue
            </Link>
          </div>
        </div>
      )}
    </>
  )
}

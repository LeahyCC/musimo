import { Plus, Shuffle } from 'lucide-react'

import type { BotReply } from '../../api'
import { Button } from '../../ui'
import { useBotChat } from './bot-chat'

/** Another set and Add a song: both store a new revision of the open preview. */
export function CardEdits({ tracks, disabled }: { tracks: BotReply['tracks']; disabled: boolean }) {
  const chat = useBotChat()
  const pinned = new Set(chat.pins)
  const pinnedHere = tracks.filter((track) => pinned.has(track.id)).length
  const replaceRest = pinnedHere > 0 && pinnedHere < tracks.length
  return (
    <div data-bot="edits" className="flex flex-wrap gap-[8px]">
      <Button
        disabled={disabled}
        title="Pinned songs stay. The rest are drawn again from the same filters."
        onClick={() => void chat.anotherSet()}
      >
        <Shuffle size={14} aria-hidden="true" />
        {replaceRest ? 'Replace the rest' : 'Another set'}
      </Button>
      <Button disabled={disabled} onClick={() => void chat.addSong()}>
        <Plus size={14} aria-hidden="true" />
        Add a song
      </Button>
    </div>
  )
}

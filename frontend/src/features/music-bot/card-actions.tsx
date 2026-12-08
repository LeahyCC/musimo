import { useState } from 'react'

import { ListMusic, ListPlus, ListRestart, ListStart, Play, Save } from 'lucide-react'

import { cx } from '../../lib/cx'
import { Button, Field } from '../../ui'
import { useBotChat } from './bot-chat'
import { defaultPlaylistName } from './card-text'

/**
 * The commit buttons and the form behind Save as playlist. The card renders this even while it is
 * hidden, so an open form and its typed name are still there after an Undo brings the buttons back.
 */
export function CardActions({
  hidden,
  draft,
  win95,
  busy,
  filters,
}: {
  hidden: boolean
  draft: boolean
  win95: boolean
  busy: boolean
  /** The active filter values, which suggest a playlist name. */
  filters: string[]
}) {
  const chat = useBotChat()
  const [saving, setSaving] = useState(false)
  const [playlistName, setPlaylistName] = useState('')
  if (hidden) return null

  return (
    <div
      data-bot="actions"
      className={cx(
        'grid gap-[8px]',
        // A bar along the foot of the card, the way both prototypes draw it.
        !win95 &&
          (draft
            ? 'sticky bottom-0 -mx-[18px] -mb-[18px] mt-[6px] bg-sunken px-[18px] py-[12px]'
            : '-mx-[14px] -mb-[14px] mt-[2px] rounded-b-[12px] border-t border-line bg-sunken px-[14px] py-[12px]'),
      )}
    >
      <div className="flex flex-wrap gap-[8px]">
        <Button variant="primary" disabled={busy} onClick={() => void chat.apply('play')}>
          <Play size={14} aria-hidden="true" fill={win95 ? 'none' : 'currentColor'} />
          {draft || win95 ? 'Play' : 'Play now'}
        </Button>
        <Button disabled={busy} onClick={() => void chat.apply('next')}>
          <ListStart size={14} aria-hidden="true" />
          Play next
        </Button>
        <Button
          disabled={busy}
          aria-label={draft ? 'Add to queue' : undefined}
          onClick={() => void chat.apply('append')}
        >
          <ListPlus size={14} aria-hidden="true" />
          {draft ? 'Queue' : 'Add to queue'}
        </Button>
        <Button
          disabled={busy}
          title="Keeps the song that is playing now"
          onClick={() => void chat.apply('replace')}
        >
          <ListRestart size={14} aria-hidden="true" />
          Replace upcoming
        </Button>
        <Button
          disabled={busy}
          aria-expanded={saving}
          aria-label={draft ? 'Save as playlist' : undefined}
          className={draft ? 'ml-auto' : undefined}
          onClick={() => {
            setPlaylistName((old) => old || defaultPlaylistName(filters))
            setSaving((value) => !value)
          }}
        >
          {draft ? (
            <Save size={14} aria-hidden="true" />
          ) : (
            <ListMusic size={14} aria-hidden="true" />
          )}
          {draft ? 'Save' : `Save as playlist${win95 ? '...' : ''}`}
        </Button>
      </div>
      {saving && (
        <form
          className="flex flex-wrap items-end gap-[8px] rounded-[9px] border border-line bg-raised p-[10px]"
          onSubmit={(event) => {
            event.preventDefault()
            void chat.save(playlistName).then((done) => done && setSaving(false))
          }}
        >
          <label className="grid min-w-[160px] flex-1 gap-[6px] text-small text-muted">
            Playlist name
            <Field
              autoFocus
              maxLength={200}
              value={playlistName}
              onChange={(event) => setPlaylistName(event.target.value)}
            />
          </label>
          <Button type="submit" variant="primary" disabled={busy || !playlistName.trim()}>
            Save
          </Button>
          <Button onClick={() => setSaving(false)}>Cancel</Button>
        </form>
      )}
    </div>
  )
}

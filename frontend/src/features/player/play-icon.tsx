import { LoaderCircle, Pause, Play } from 'lucide-react'

type PlayState = { playing: boolean; reconnecting: boolean; loading?: boolean }

/**
 * What a play button says. While the playing song waits to load again after a dropped connection
 * the button still pauses it, so the name keeps Pause and adds why nothing is heard. While a song is
 * still being fetched the button stops that instead.
 */
export function playLabel(state: PlayState, preview = false) {
  if (state.loading) return LOADING_LABEL
  if (state.reconnecting) return RECONNECTING_LABEL
  if (preview) return state.playing ? 'Pause preview' : 'Play preview'
  return state.playing ? 'Pause' : 'Play'
}

export const RECONNECTING_LABEL = 'Pause, reconnecting'
export const LOADING_LABEL = 'Cancel, loading'

/** Play, Pause, or a spinner while the song loads or reconnects. Every layout's play button uses it. */
export function PlayIcon({
  playing,
  reconnecting,
  loading = false,
  size,
  filled = false,
}: PlayState & { size: number; filled?: boolean }) {
  if (loading || reconnecting)
    return (
      <LoaderCircle
        size={size}
        data-loading={loading ? '' : undefined}
        data-reconnecting={reconnecting ? '' : undefined}
        className="animate-spin motion-reduce:animate-none"
      />
    )
  const Icon = playing ? Pause : Play
  return <Icon size={size} fill={filled ? 'currentColor' : 'none'} />
}

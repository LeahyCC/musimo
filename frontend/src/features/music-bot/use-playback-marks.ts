// When the track last changed and when playback paused, for the pet's poses.
import { useEffect, useRef, useState } from 'react'

import type { usePlayer } from '../player/player'

/** Kept in the chat provider once, not in each pet: a pet that mounts later (the chat's header,
 *  Now Playing) must know the music paused three minutes ago, not when it appeared. */
export function usePlaybackMarks(player: ReturnType<typeof usePlayer>) {
  const trackId = player.libraryTrack?.id ?? (player.track ? `preview-${player.track.id}` : null)
  const [trackChangedAt, setTrackChangedAt] = useState<number | null>(null)
  const [pausedAt, setPausedAt] = useState<number | null>(null)
  const previousTrack = useRef(trackId)

  useEffect(() => {
    if (previousTrack.current !== null && trackId !== null && previousTrack.current !== trackId)
      setTrackChangedAt(Date.now())
    previousTrack.current = trackId
  }, [trackId])

  useEffect(() => {
    setPausedAt(player.playing ? null : Date.now())
  }, [player.playing])

  return { trackChangedAt, pausedAt }
}

// The status lines the player shows, and the helpers that tell them apart.

export const LIBRARY_NOTICE = 'Your music library'
export const LOADING_NOTICE = 'Loading from Deezer…'
export const RESTORED_NOTICE = 'Queue restored. Press play to continue.'
/** Why the queue is not saved: a save that did not land, or another browser took it over. */
export type QueueTrouble = 'failed' | 'replaced' | null
/** The notices a failed queue save leaves, so the Listening room can show them in Up next too. */
export const QUEUE_SAVE_FAILED = "Couldn't save the queue to the server."
export const QUEUE_REPLACED =
  'Another browser saved the queue. Refresh to restore it before saving more changes.'
export const SLEEP_ENDED_NOTICE = 'Sleep timer ended. Playback paused.'
export const SLEEP_CANCELLED_NOTICE = 'Sleep timer cancelled.'
export const SLEEP_QUEUE_LOST_NOTICE =
  'Sleep timer cancelled. Shuffle and repeat never reach the end of the queue.'

/**
 * The status lines that only say where the sound comes from or how the player woke up. The
 * footer shows them; Now Playing has the title, the source and a play button on screen already,
 * so it repeats only what is left: errors and confirmations.
 */
export const isPassiveNotice = (text: string) =>
  text === LIBRARY_NOTICE || text === RESTORED_NOTICE || text === 'Deezer account'

export const RECONNECTING_NOTICE = 'Lost the connection to the server. Trying again…'
export const CONNECTION_LOST_NOTICE = 'Lost the connection to the server. Press play to try again.'
/** Tracks that may fail one after another before playback stops, rather than racing the queue. */
export const MAX_FAILURES = 3

export const skippedNotice = (title: string) => `Skipped ${title}, it could not be played`
export const failureLimitNotice = `Stopped after ${MAX_FAILURES} tracks in a row could not be played. Check that the music folder is mounted.`

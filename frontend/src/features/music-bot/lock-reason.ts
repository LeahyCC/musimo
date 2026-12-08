// Why the chat cannot take a request right now. `chat-locked.tsx` shows the reason.
import type { BotChat } from './bot-chat-context'

export type LockState = {
  /** The library is being scanned. */
  scanning: boolean
  /** The settings or the model list could not be read. */
  unreachable: boolean
  settingsLoaded: boolean
  /** The chosen model, or '' for none. */
  model: string
  /** The models Ollama has, or undefined until the list has loaded. */
  installed: readonly string[] | undefined
}

export function lockReason({
  scanning,
  unreachable,
  settingsLoaded,
  model,
  installed,
}: LockState): BotChat['locked'] {
  if (scanning) return 'busy'
  if (unreachable) return 'offline'
  const modelMissing = !model || (installed !== undefined && !installed.includes(model))
  return settingsLoaded && modelMissing ? 'nomodel' : null
}

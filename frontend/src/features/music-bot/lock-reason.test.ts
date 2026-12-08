import { describe, expect, it } from 'vitest'

import { lockReason } from './lock-reason'
import type { LockState } from './lock-reason'

const ready: LockState = {
  scanning: false,
  unreachable: false,
  settingsLoaded: true,
  model: 'qwen',
  installed: ['qwen', 'llama'],
}

describe('lockReason', () => {
  it('leaves the chat open when the chosen model is installed', () => {
    expect(lockReason(ready)).toBeNull()
  })

  it('says a scan before anything else, since the scan ends by itself', () => {
    expect(lockReason({ ...ready, scanning: true, unreachable: true, model: '' })).toBe('busy')
  })

  it('says offline before a missing model: the model list cannot be trusted then', () => {
    expect(lockReason({ ...ready, unreachable: true, model: '', installed: undefined })).toBe(
      'offline',
    )
  })

  it('asks for a model when none is chosen, or the chosen one is not installed', () => {
    expect(lockReason({ ...ready, model: '' })).toBe('nomodel')
    expect(lockReason({ ...ready, model: 'gone' })).toBe('nomodel')
  })

  it('does not call a chosen model missing while the model list is still loading', () => {
    expect(lockReason({ ...ready, installed: undefined })).toBeNull()
  })

  it('does not ask for a model before the settings say which one is chosen', () => {
    expect(lockReason({ ...ready, settingsLoaded: false, model: '', installed: [] })).toBeNull()
  })
})

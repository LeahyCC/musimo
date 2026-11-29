import { describe, expect, it } from 'vitest'

import { formatBytes, formatDuration, formatMinutesLong, formatMinutesSeconds } from './format'

describe('formatDuration', () => {
  it('reads minutes and seconds under an hour', () => {
    expect(formatDuration(0)).toBe('0:00')
    expect(formatDuration(187.9)).toBe('3:07')
    expect(formatDuration(3599)).toBe('59:59')
  })

  it('adds hours from an hour up', () => {
    expect(formatDuration(3600)).toBe('1:00:00')
    expect(formatDuration(3725)).toBe('1:02:05')
    expect(formatDuration(7200)).toBe('2:00:00')
  })
})

describe('formatMinutesSeconds', () => {
  it('keeps counting minutes past an hour', () => {
    expect(formatMinutesSeconds(0)).toBe('0:00')
    expect(formatMinutesSeconds(187.9)).toBe('3:07')
    expect(formatMinutesSeconds(3727)).toBe('62:07')
    expect(formatMinutesSeconds(-5)).toBe('0:00')
  })
})

describe('formatMinutesLong', () => {
  it('reads minutes under an hour, rounded and never below one', () => {
    expect(formatMinutesLong(0)).toBe('')
    expect(formatMinutesLong(10)).toBe('1 min')
    expect(formatMinutesLong(2520)).toBe('42 min')
  })

  it('adds hours from an hour up and drops a zero minute part', () => {
    expect(formatMinutesLong(3600)).toBe('1 hr')
    expect(formatMinutesLong(3840)).toBe('1 hr 4 min')
  })
})

describe('formatBytes', () => {
  it('picks the unit that keeps the number short', () => {
    expect(formatBytes(0)).toBe('0 KB')
    expect(formatBytes(300)).toBe('1 KB')
    expect(formatBytes(512 * 1024)).toBe('512 KB')
    expect(formatBytes(35_840_000)).toBe('34.2 MB')
    expect(formatBytes(2 * 1024 ** 3)).toBe('2.0 GB')
  })
})

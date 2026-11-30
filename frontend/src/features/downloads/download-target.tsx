import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { AlertTriangle } from 'lucide-react'

import { api, diagnosticsSchema, settingsSchema } from '../../api'
import type { Controls } from '../../api'
import { cx } from '../../lib/cx'

export function formatLabel(format: string): string {
  if (format === 'original') return 'Original source quality'
  if (format === 'm4a') return 'M4A / AAC'
  if (format === 'opus') return 'Opus'
  return 'MP3 · converted'
}

/**
 * The name of the site a job downloads from. The server owns the names, so this only builds one
 * from the source when a payload from an older server did not send it.
 */
export function siteLabel(source: string, label?: string): string {
  return label || source.charAt(0).toUpperCase() + source.slice(1)
}

/** The settings a queued catalog card needs. Already loaded with the queue. */
export type CatalogSourceChoice = {
  source_order: readonly string[]
  disabled_sources: readonly string[]
  deezer_audio: boolean
  /** Whether a Deezer cookie is saved. */
  deezer_cookie: boolean
}

/**
 * The first catalog row that can run. Same rules as the server's `opening_source`.
 * A paused row is skipped while another row can run. If the only hold is a pause, that
 * row is the one the song is waiting on.
 */
export function firstLiveSource(settings: CatalogSourceChoice, paused: readonly string[]): string {
  const held = new Set(paused)
  const off = new Set(settings.disabled_sources)
  let waiting = ''
  for (const name of settings.source_order) {
    if (off.has(name)) continue
    if (name === 'deezer' && !(settings.deezer_audio && settings.deezer_cookie)) continue
    if (held.has(name)) {
      if (!waiting) waiting = name
      continue
    }
    return name
  }
  return waiting
}

type CatalogCardJob = {
  catalog: string
  stage: string
  lap: number
  selected: string
  source: string
  source_label?: string
}

/** What the "from {site}" line should say. A job the worker has already asked keeps its source. */
export function catalogCardSource(
  job: CatalogCardJob,
  settings: CatalogSourceChoice | undefined,
  paused: readonly string[],
  labels?: Readonly<Record<string, string>>,
): { source: string; label?: string } {
  const stored = { source: job.source, label: job.source_label }
  const waiting =
    settings && job.catalog === 'deezer' && job.stage === 'queued' && job.lap === 0 && !job.selected
  if (!waiting || !settings) return stored
  const live = firstLiveSource(settings, paused)
  if (live === job.source) return stored
  if (!live) return { source: '' }
  return { source: live, label: labels?.[live] || undefined }
}

/**
 * Every source paused by blocking errors, with its name. A server from before per-source pausing
 * sends only the flag, and that flag has always meant YouTube.
 */
export function pausedSources(controls: Controls | undefined): { source: string; label: string }[] {
  if (!controls) return []
  if (!controls.paused_sources.length) {
    return controls.source_paused ? [{ source: 'youtube', label: 'YouTube' }] : []
  }
  return controls.paused_sources.map((source) => ({
    source,
    label: siteLabel(source, controls.source_labels[source]),
  }))
}

export const DESTINATION_PROBLEM =
  'That folder is missing or read-only. Choose another destination, or fix it in Settings.'

/**
 * Whether a download to `target` cannot work. It is false while the disks are still unknown, so the
 * button is not held back by a slow request.
 */
export function destinationBroken(
  disks: { path: string; exists: boolean; writable: boolean }[] | undefined,
  target: string,
): boolean {
  if (!disks || !target) return false
  const disk = disks.find((item) => item.path === target)
  return !disk || !disk.exists || !disk.writable
}

/** The short format choices a track's download controls offer, in one place. */
export function FormatOptions() {
  return (
    <>
      <option value="original">Original</option>
      <option value="m4a">M4A</option>
      <option value="opus">Opus</option>
      <option value="mp3">MP3</option>
    </>
  )
}

export function DownloadTarget({
  format,
  target,
  lead = 'to',
  className,
}: {
  format?: string
  target?: string
  /** The words before the destination. A page that shows the line once says "Downloads go to". */
  lead?: string
  className?: string
}) {
  const settings = useQuery({
    queryKey: ['settings'],
    queryFn: ({ signal }) => api('settings', settingsSchema, { signal }),
  })
  const diagnostics = useQuery({
    queryKey: ['diagnostics'],
    queryFn: ({ signal }) => api('diagnostics', diagnosticsSchema, { signal }),
  })

  const chosenFormat = format ?? settings.data?.output_format.value ?? 'original'
  const chosenTarget = target ?? settings.data?.destination.value ?? ''
  const problem = destinationBroken(diagnostics.data?.disks, chosenTarget)

  return (
    <small className={cx('download-target', className)}>
      {lead}{' '}
      <Link to="/settings" hash="library">
        {chosenTarget || '(not set)'}
      </Link>{' '}
      · {formatLabel(chosenFormat)}
      {problem && (
        <>
          {' '}
          {/* The icon moves to the next line with its link, never without it. */}
          <span className="whitespace-nowrap">
            <AlertTriangle size={14} aria-hidden="true" className="inline-block align-[-2px]" />{' '}
            <Link to="/settings" hash="library">
              not available
            </Link>
          </span>
        </>
      )}
    </small>
  )
}

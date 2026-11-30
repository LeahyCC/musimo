import type { MusicResult } from '../src/api'
import { ORIGIN } from './env'
import { emptyQueue } from './queue-fixtures'
import { expect, test } from './test'

const track: MusicResult = {
  id: 101,
  kind: 'track',
  title: 'Recording 1',
  artist: 'Fixture artist',
  artist_id: 7,
  album: 'Fixture album',
  album_id: 42,
  art: '',
  duration: 180,
  year: 2020,
  explicit: false,
  preview: '',
  isrc: '',
  popularity: 1,
  track_count: 2,
  record_type: 'album',
  ownership: 'missing',
  matched_paths: [],
  matched_by: '',
  matched_album: '',
  spotify_id: '',
  matched_song: '',
  owned_count: 0,
  coverage_verified: true,
  disc: 1,
  position: 1,
}

test('an unavailable destination is flagged on one line', async ({ page }) => {
  await page.route('**/*', async (route) => {
    if (new URL(route.request().url()).origin !== ORIGIN) await route.abort()
    else await route.fallback()
  })
  await emptyQueue(page)
  await page.route('**/api/albums/42*', (route) =>
    route.fulfill({
      json: {
        album: { ...track, id: 42, kind: 'album', title: 'Fixture album' },
        tracks: [track],
        label: 'Fixture label',
        duration: 180,
        complete: true,
      },
    }),
  )

  await page.route('**/api/diagnostics', (route) =>
    route.fulfill({
      json: {
        health: { status: 'ok', version: '1.0.0', uptime_seconds: 100, phase: 1 },
        versions: {},
        disks: [
          { path: '/data', free_bytes: 10000, total_bytes: 20000, exists: true, writable: true },
          { path: '/music', free_bytes: 10000, total_bytes: 20000, exists: true, writable: false },
        ],
        sources: [],
        events: [],
        database: { mode: 'wal', schema: 1, retained_events: 0 },
        library: {
          status: 'idle',
          walked: 0,
          indexed: 0,
          errors: 0,
          elapsed: 0,
          detail: 'Ready',
          total_files: 0,
          roots: ['/music'],
        },
        queue: { paused: false, source_paused: false },
        capabilities: { settings: true, events: true, search: true, downloads: true },
        player: null,
        last_download: null,
      },
    }),
  )

  await page.goto('/albums/42')
  const target = page.locator('.album-actions .download-target')
  const warning = target.getByRole('link', { name: 'not available' })
  await expect(warning).toBeVisible()
  // The warning icon stays on its link's line, at the page's own width and as the line narrows
  // enough to wrap. Both boxes are read in one call: the live-updates banner above the page leaves
  // once the stream opens, so between two calls the page can move and skew the comparison.
  const splitAt = await warning.evaluate((link) => {
    const line = link.closest<HTMLElement>('.download-target')
    const icon = line?.querySelector('svg')
    if (!line || !icon) throw new Error('Missing warning icon')
    const centre = (box: DOMRect) => box.y + box.height / 2
    // '' is the page's own width. The rest runs from 300px down to 100px, one pixel at a time.
    const widths = ['', ...Array.from({ length: 201 }, (_, step) => `${300 - step}px`)]
    return widths.filter((width) => {
      line.style.width = width
      return Math.abs(centre(icon.getBoundingClientRect()) - centre(link.getClientRects()[0]!)) >= 6
    })
  })
  expect(splitAt).toEqual([])
})

for (const ownedCount of [0, 1, 2]) {
  test(`album download adapts to ${ownedCount} of 2 owned tracks`, async ({ page }) => {
    await page.route('**/*', async (route) => {
      if (new URL(route.request().url()).origin !== ORIGIN) await route.abort()
      else await route.fallback()
    })
    // The download buttons below read the queue, so it comes from the fixture rather than
    // from whatever the shared backend happens to be holding.
    await emptyQueue(page)
    const tracks: MusicResult[] = [0, 1].map((index) => ({
      ...track,
      id: 101 + index,
      title: `Recording ${index + 1}`,
      ownership: index < ownedCount ? 'owned' : 'missing',
    }))
    await page.route('**/api/albums/42*', (route) =>
      route.fulfill({
        json: {
          album: {
            ...track,
            id: 42,
            kind: 'album',
            title: 'Fixture album',
            owned_count: ownedCount,
            ownership: ownedCount === 2 ? 'owned' : ownedCount === 1 ? 'partial' : 'missing',
          },
          tracks,
          label: 'Fixture label',
          duration: 360,
          complete: true,
        },
      }),
    )
    let batch: unknown
    await page.route('**/api/batches', async (route) => {
      batch = route.request().postDataJSON()
      await route.fulfill({ json: { id: 'fixture', jobs: [], skipped: ownedCount } })
    })
    await page.goto('/albums/42')
    // The hero's bar says it in words too: what is here, and what is still missing.
    const coverage = page.locator("[data-ui='coverage-bar']")
    await expect(coverage).toContainText(
      ownedCount === 0 ? '2 missing of 2' : `${ownedCount} in library`,
    )
    if (ownedCount === 1) await expect(coverage).toContainText('1 missing of 2')
    // The hero also offers a Preview, so the download is the one that is not that.
    const action = page
      .locator('.album-actions')
      .getByRole('button')
      .filter({ hasNotText: 'Preview' })
    await expect(action).toHaveCount(1)
    await expect(action).toHaveText(ownedCount === 1 ? 'Download missing (1)' : 'Download album')
    await expect(page.locator('.album-actions').getByText('to /music · Original')).toBeVisible()
    if (ownedCount === 2) await expect(action).toBeDisabled()
    else {
      await expect(action).toBeEnabled()
      await action.click()
      await expect
        .poll(() => batch)
        .toMatchObject({
          album_id: 42,
          missing_only: ownedCount > 0,
          format: 'original',
          target: '/music',
        })
    }

    for (const item of tracks) {
      const row = page.locator('.track-row', { hasText: item.title })
      if (item.ownership === 'owned') {
        // The badge says it; there is no download button or disabled tick beside it.
        await expect(row.locator("[data-ui='ownership']")).toHaveText('In library')
        await expect(row.getByRole('button', { name: /^Download Recording/ })).toHaveCount(0)
        await expect(row.getByRole('button', { name: /in your library/ })).toHaveCount(0)
      } else {
        // The chosen format shows on the button's name and tooltip, not in a select on the row.
        const button = row.getByRole('button', {
          name: `Download ${item.title} to /music · Original source quality`,
        })
        await expect(button).toBeEnabled()
        await expect(button).toHaveAttribute('title', 'to /music · Original source quality')
      }
      await expect(row.getByRole('combobox')).toHaveCount(0)
    }
  })
}

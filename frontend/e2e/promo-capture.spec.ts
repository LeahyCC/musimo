import type { APIRequestContext, Locator, Page } from '@playwright/test'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import type { DownloadJob } from '../src/api'
import { ORIGIN, playerFixtures } from './library-fixtures'
import { searchFixtures } from './search-fixtures'
import { showcaseFixtures } from './showcase-fixtures'
import { test } from './test'

/* Footage for the promo video, from the invented library in `showcase-fixtures.ts`. Not part of a
   normal run: `MUSIMO_PROMO=1 npx playwright test promo-capture --project=chromium` writes into
   MUSIMO_PROMO_OUT:
     frames/ + frames.txt   the desktop walk, as JPEGs and an FFmpeg concat list
     beats.json             when each beat starts, in seconds of footage
     phone-*.png            four phone screens
   MUSIMO_PROMO_AUDIO, a WAV, is streamed as every song so the visualizer moves with the video's
   own soundtrack.

   Sharpness: Chrome's screencast sends frames at CSS-pixel size and ignores deviceScaleFactor, so
   the page is opened 2880 x 1620 with the whole document zoomed 2x. It lays out as the 1440 x 810
   desktop but every frame is twice as sharp, which the edit needs for close-ups.

   Four listener names are made on the isolated stack (never the live port) so the name picker
   has a household to show. */

test.skip(!process.env.MUSIMO_PROMO, 'Set MUSIMO_PROMO=1 to record the promo footage.')

const OUT =
  process.env.MUSIMO_PROMO_OUT ?? fileURLToPath(new URL('../test-results/promo/', import.meta.url))
const AUDIO = process.env.MUSIMO_PROMO_AUDIO ?? ''
const W = 2880
const H = 1620
const ZOOM = 2
const HOUSEHOLD = ['Maya', 'Sam', 'Jules', 'Theo'] as const

type Listener = { id: string; name: string }

/** The listener named `name` on the isolated stack, made if it is not there yet. */
async function listener(request: APIRequestContext, name: string): Promise<Listener> {
  const made = await request.post('/api/listeners', { data: { name } })
  if (made.ok()) return (await made.json()) as Listener
  const list = (await (await request.get('/api/listeners')).json()) as { items: Listener[] }
  const found = list.items.find((item) => item.name === name)
  if (!found) throw new Error(`could not make listener ${name}`)
  return found
}

async function household(request: APIRequestContext): Promise<Listener[]> {
  const everyone: Listener[] = []
  for (const name of HOUSEHOLD) everyone.push(await listener(request, name))
  return everyone
}

/** A download in the shape the queue reads, for the album the search says is missing. */
function job(index: number, stage: string, over: Partial<DownloadJob> = {}): DownloadJob {
  const now = Math.floor(Date.now() / 1000)
  const titles = ['Hothouse', 'Fern Light', 'Condensation', 'Orchid Hours', 'Humid', 'Petal Count']
  return {
    id: `promo-${index}`,
    batch_id: 'hothouse',
    batch_label: 'Hothouse (Deluxe)',
    album_id: 43,
    catalog: 'deezer',
    source: 'youtube',
    track_id: 700 + index,
    format: 'original',
    target: '/music',
    stage,
    desired: 'run',
    meta: {
      id: 700 + index,
      title: titles[index]!,
      artist: 'Mira Vale',
      album: 'Hothouse (Deluxe)',
      art: '/api/player/art/heatwave-tapes',
      duration: 200 + index * 13,
    },
    candidates: [],
    selected: '',
    check_match: false,
    attempts: 1,
    lap: 0,
    laps: 0,
    retry_at: 0,
    progress: 0,
    downloaded: 0,
    total: 0,
    speed: 0,
    eta: null,
    error_code: '',
    error: '',
    retryable: false,
    error_hint: '',
    error_fix: '',
    tool_tail: '',
    tool_version: '',
    warnings: [],
    notes: [],
    final_path: '',
    codec: '',
    actual_bitrate: 0,
    created_at: now - 60 + index,
    updated_at: now,
    hidden: false,
    ...over,
  }
}

/** Every song's step at a moment of the downloads beat: each one starts two steps after the last. */
function downloadsAt(step: number): DownloadJob[] {
  const stages = ['queued', 'matching', 'downloading', 'converting', 'tagging', 'moving', 'done']
  return [0, 1, 2, 3, 4, 5].map((index) => {
    const at = Math.max(0, Math.min(stages.length - 1, step - index * 2))
    const stage = stages[at]!
    const total = 6_000_000 + index * 400_000
    const progress = stage === 'downloading' ? 0.35 + ((step * 0.31) % 0.6) : 0
    return job(index, stage, {
      progress,
      total,
      downloaded: Math.round(total * progress),
      speed: stage === 'downloading' ? 1_600_000 : 0,
      eta: stage === 'downloading' ? 3 : null,
      ...(stage === 'done'
        ? {
            final_path: `/music/Mira Vale/Hothouse (Deluxe)/0${index + 1}.opus`,
            codec: 'opus',
            actual_bitrate: 160,
          }
        : {}),
    })
  })
}

async function coversLoaded(page: Page) {
  await page.waitForFunction(() =>
    Array.from(document.images)
      .filter((image) => {
        const box = image.getBoundingClientRect()
        return box.width > 0 && box.bottom > 0 && box.top < window.innerHeight
      })
      .every((image) => image.complete && image.naturalWidth > 0),
  )
}

/** Moves the pointer in 1440 x 810 layout coordinates, the way the page is laid out. */
async function glide(page: Page, x: number, y: number, steps = 30) {
  await page.mouse.move(x * ZOOM, y * ZOOM, { steps })
}

/** The pointer onto the middle of an element, slowly enough to read as a hand moving. */
async function point(page: Page, target: Locator, steps = 30) {
  const box = await target.boundingBox()
  if (box) await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps })
}

/** Routes, names and the stand-in live feed every page here shares. */
async function stage(page: Page, me: Listener, everyone: Listener[]) {
  await playerFixtures(page)
  await searchFixtures(page)
  await showcaseFixtures(page, me.id)
  await page.route('**/api/music-bot/models', (route) =>
    route.fulfill({ json: { models: [], elapsed_ms: 1 } }),
  )

  await page.route(`${ORIGIN}/api/listeners`, (route) =>
    route.request().method() === 'GET'
      ? route.fulfill({ json: { items: everyone } })
      : route.fallback(),
  )
  const start = { jobs: downloadsAt(4), controls: { paused: false, source_paused: false } }
  const summary = { active: 5, failed: 0, failure_reasons: [] }
  await page.route('**/api/snapshot', async (route) => {
    const live = await route.fetch()
    const snapshot: unknown = live.ok() ? await live.json() : {}
    await route.fulfill({ json: { ...(snapshot as object), ...start, summary } })
  })

  await page.route('**/api/jobs', (route) =>
    route.request().method() === 'GET'
      ? route.fulfill({ json: { ...start, summary } })
      : route.fallback(),
  )
  if (AUDIO) {
    const body = readFileSync(AUDIO)
    await page.route('**/api/player/stream/**', (route) =>
      route.fulfill({ contentType: 'audio/wav', body }),
    )
  }
  await page.addInitScript(
    ([id, name]) => {
      // The first visit only: after Sam is picked, a reload keeps Sam.
      if (!sessionStorage.getItem('promo-started')) {
        sessionStorage.setItem('promo-started', '1')
        localStorage.setItem('musimo.listener', id)
        localStorage.setItem('musimo.listener-name', name)
      }

      if (!sessionStorage.getItem('promo-layout')) {
        localStorage.setItem('musimo.layout', 'classic')
        localStorage.setItem('musimo.now-playing-view', 'artwork')
      }
      // The downloads beat drives the queue itself, so the page's live feed is a stand-in the
      // test pushes events through.
      const streams: EventTarget[] = []
      class PromoEvents extends EventTarget {
        readyState = 1
        onopen: ((event: Event) => void) | null = null
        onerror: ((event: Event) => void) | null = null
        constructor(readonly url: string) {
          super()
          streams.push(this)
          setTimeout(() => this.onopen?.(new Event('open')), 30)
        }
        close() {
          this.readyState = 2
        }
      }
      Object.assign(window, {
        EventSource: PromoEvents,
        promoEmit: (data: string) => {
          for (const stream of streams) stream.dispatchEvent(new MessageEvent('change', { data }))
        },
      })
    },
    [me.id, me.name] as const,
  )
}

test('promo footage', async ({ page, browserName, request }) => {
  test.skip(browserName !== 'chromium')
  test.setTimeout(180_000)
  await page.setViewportSize({ width: W, height: H })
  mkdirSync(OUT, { recursive: true })

  const everyone = await household(request)
  await stage(page, everyone[0]!, everyone)
  await page.addInitScript((zoom) => {
    document.documentElement.style.zoom = String(zoom)
  }, ZOOM)

  await page.goto('/library/albums')
  await coversLoaded(page)
  await glide(page, 1200, 700, 1)
  await page.waitForTimeout(800)

  // Chrome sends a frame on each repaint. Each is saved with its time, so the concat list holds it
  // until the next. Footage time runs on the wall clock and stops while `rolling` is off, which
  // hides a reload's blank page.
  const frames = `${OUT}frames/`
  rmSync(frames, { recursive: true, force: true })
  mkdirSync(frames, { recursive: true })
  const shots: { file: string; at: number }[] = []
  let rolling = false
  let kept = 0
  let since = 0
  const clock = () => kept + (rolling ? Date.now() / 1000 - since : 0)
  const cdp = await page.context().newCDPSession(page)
  cdp.on('Page.screencastFrame', ({ data, sessionId }) => {
    void cdp.send('Page.screencastFrameAck', { sessionId })
    if (!rolling) return
    const file = `${String(shots.length).padStart(5, '0')}.jpg`
    writeFileSync(`${frames}${file}`, Buffer.from(data, 'base64'))
    shots.push({ file, at: clock() })
  })
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 90, maxWidth: W, maxHeight: H })
  const cut = () => {
    kept = clock()
    rolling = false
  }

  const roll = () => {
    since = Date.now() / 1000
    rolling = true
  }

  const beats: Record<string, number> = {}
  const mark = (name: string) => {
    beats[name] = Math.round(clock() * 100) / 100
  }
  roll()

  // 1 · The library: a wall of covers, the pointer drifting across them.
  mark('library')
  await page.waitForTimeout(900)
  await glide(page, 300, 330, 20)
  await glide(page, 1180, 330, 80)
  await glide(page, 1180, 560, 16)
  await glide(page, 520, 560, 60)

  // 2 · Open an album and play it.
  const album = page.getByRole('link', { name: /Glass Garden/ }).first()
  await point(page, album, 20)
  mark('album')
  await album.click()
  await coversLoaded(page)
  const playAll = page.getByRole('button', { name: 'Play all' }).first()
  await page.waitForTimeout(500)
  await point(page, playAll, 24)
  await page.waitForTimeout(250)
  mark('play')
  await playAll.click()
  await page.waitForTimeout(1300)

  // 3 · Now Playing, then the visualizer on the stage.
  const nowPlaying = page.getByRole('link', { name: 'Now Playing' }).first()
  await point(page, nowPlaying, 20)
  mark('now-playing')
  await nowPlaying.click()
  await coversLoaded(page)
  await glide(page, 450, 300, 20)
  await page.waitForTimeout(1200)
  mark('visualizer')
  await page.getByRole('button', { name: 'Visualizer' }).first().click()
  await page.waitForTimeout(1500)
  await glide(page, 1000, 760, 14)
  await page.waitForTimeout(3600)

  // 4 · Search, and see what you already own and what is missing.
  mark('search')
  await page.keyboard.press('/')
  await page.waitForTimeout(250)
  await page.keyboard.type('Mira', { delay: 130 })
  await page.keyboard.press('Enter')
  await page.waitForURL(/\/search/)
  await coversLoaded(page)
  await page.waitForTimeout(500)
  const notOwned = page.getByText('Not in library').first()
  mark('owned')
  await point(page, page.getByText('In library', { exact: true }).first(), 26)
  await page.waitForTimeout(700)
  await point(page, notOwned, 22)
  await page.waitForTimeout(700)
  const getMissing = page.getByRole('button', { name: 'Get missing albums' }).first()
  await point(page, getMissing, 24)
  mark('get-missing')
  await page.waitForTimeout(900)

  // 5 · Downloads: each song walks match, download, convert, tag, move.
  const downloads = page.getByRole('link', { name: /^Downloads/ }).first()
  await point(page, downloads, 22)
  mark('downloads')
  await downloads.click()
  await page.waitForURL(/\/downloads/)
  await page.waitForTimeout(600)
  await page.waitForTimeout(300)
  // Stops while the last songs are still moving, so the beat never ends on an empty queue.
  for (let step = 5; step <= 12; step++) {
    for (const each of downloadsAt(step))
      await page.evaluate(
        (data) => (window as unknown as { promoEmit: (d: string) => void }).promoEmit(data),
        JSON.stringify({ kind: 'job.updated', payload: each }),
      )
    await page.waitForTimeout(500)
  }
  await page.waitForTimeout(500)

  // 6 · Everyone at home: the name picker, and Sam taking over.
  const brand = page.getByRole('button', { name: /Listening as/ }).first()
  await point(page, brand, 24)
  mark('listeners')
  await brand.click()
  const sheet = page.getByRole('dialog')
  await sheet.waitFor()
  await page.waitForTimeout(300)
  await page.waitForTimeout(500)
  const sam = sheet.getByRole('button', { name: /^Sam/ }).first()
  await point(page, sam, 22)
  await page.waitForTimeout(400)
  mark('sam')
  await sam.click()
  await page.getByRole('button', { name: 'Listening as Sam' }).waitFor()
  await page.waitForTimeout(1600)

  // 7 · The other layout: the Listening room.
  cut()
  await page.evaluate(() => {
    sessionStorage.setItem('promo-layout', 'room')
    localStorage.setItem('musimo.layout', 'room')
  })
  await page.goto('/')
  await coversLoaded(page)
  await page.waitForTimeout(1200)
  roll()
  mark('room')
  await glide(page, 700, 500, 40)
  await page.waitForTimeout(3000)

  mark('end')
  cut()
  await cdp.send('Page.stopScreencast')
  writeFileSync(`${OUT}beats.json`, `${JSON.stringify(beats, null, 2)}\n`)
  const list = shots.map((shot, i) => {
    const next = shots[i + 1]?.at ?? kept
    return `file 'frames/${shot.file}'\nduration ${(next - shot.at).toFixed(4)}`
  })
  writeFileSync(`${OUT}frames.txt`, `${list.join('\n')}\nfile 'frames/${shots.at(-1)!.file}'\n`)
})

test.describe('phones', () => {
  test.use({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 3,
    isMobile: true,
    hasTouch: true,
  })

  const screens: [string, 'classic' | 'room', string][] = [
    ['phone-home', 'classic', '/'],
    ['phone-library', 'room', '/library/albums'],
    ['phone-now-playing', 'room', '/now-playing'],
    ['phone-downloads', 'classic', '/downloads'],
  ]
  for (const [name, layout, path] of screens) {
    test(name, async ({ page, browserName, request }) => {
      test.skip(browserName !== 'chromium')
      const everyone = await household(request)
      await stage(page, everyone[0]!, everyone)
      await page.addInitScript((value) => {
        sessionStorage.setItem('promo-layout', value)
        localStorage.setItem('musimo.layout', value)
        localStorage.setItem('musimo.now-playing-view', 'artwork')
      }, layout)
      await page.goto(path)
      await coversLoaded(page)
      await page.waitForTimeout(1200)
      mkdirSync(OUT, { recursive: true })
      await page.screenshot({ path: `${OUT}${name}.png` })
    })
  }
})

import type { Page } from '@playwright/test'

import { librarySong, playerFixtures } from './library-fixtures'
import { expect, skipWithoutAudio, test } from './test'

const song = librarySong('song-1', { title: 'First Light', duration: 30 })
const NOTICE = 'This browser has no WebGL 2'
const DEFAULT_PRESET = 'Flexi, martin + geiss - dedicated to the sherwin maxawow'
// `data-preset` is written once a preset has loaded, and headless Chromium compiles a preset's
// shaders on its software renderer, which can take several seconds.
const LOADED = { timeout: 20_000 }

// Artwork is the default, so a test that needs the canvas asks for it. Only on a browser that has
// stored nothing, so a choice made in the test survives its own reload.
const showVisualizerFirst = (page: Page) =>
  page.addInitScript(() => {
    if (localStorage.getItem('musimo.now-playing-view') === null)
      localStorage.setItem('musimo.now-playing-view', 'visualizer')
  })

// Whether this browser can make a WebGL 2 context. Headless Chromium can, through its software
// renderer; an engine that cannot runs the artwork test only.
const hasWebGl2 = (page: Page) =>
  page.evaluate(() => Boolean(document.createElement('canvas').getContext('webgl2')))

// Play a library track and open Now Playing. The saved queue carries the
// track, so a reload lands back on the same stage.
async function openNowPlaying(page: Page) {
  await playerFixtures(page)
  await page.route('**/api/player/queue', (route) =>
    route.fulfill(
      route.request().method() === 'GET'
        ? { json: { current: 'song-1', position: 0, entry: [song] } }
        : { status: 204 },
    ),
  )
  await page.route('**/api/player/lyrics/song-1', (route) => route.fulfill({ json: { items: [] } }))
  await page.route('**/api/library/albums/album-1', (route) =>
    route.fulfill({
      json: {
        id: 'album-1',
        name: 'Clear Water',
        artist: 'Harbor Static',
        coverArt: 'cover-1',
        songCount: 1,
        song: [song],
      },
    }),
  )
  await page.goto('/library/albums/album-1')
  await page.getByRole('button', { name: 'Play all' }).click()
  await page.getByRole('link', { name: 'Open Now Playing' }).click()
  await expect(page.getByRole('heading', { name: 'First Light' })).toBeVisible()
  return page.locator('.stage')
}

test('without WebGL 2 the stage shows artwork and says so once', async ({ page, isMobile }) => {
  test.skip(isMobile, 'The stage controls are checked on desktop.')
  await page.addInitScript(() => {
    Object.defineProperty(window, 'WebGL2RenderingContext', {
      value: undefined,
      configurable: true,
    })
  })
  const stage = await openNowPlaying(page)
  await expect(stage.locator('img.stage-art')).toBeVisible()
  await expect(stage.locator('canvas.stage-visualizer')).toHaveCount(0)
  await expect(page.getByText(NOTICE)).toBeVisible()
  await stage.hover()
  await expect(stage.getByRole('button', { name: 'Full screen' })).toBeVisible()
  await expect(stage.getByRole('button', { name: /Show (artwork|visualizer)/ })).toHaveCount(0)

  // The notice is for the first visit only.
  await page.reload()
  await expect(page.getByRole('heading', { name: 'First Light' })).toBeVisible()
  await expect(page.locator('.stage img.stage-art')).toBeVisible()
  await expect(page.getByText(NOTICE)).toHaveCount(0)
  expect(
    await page.evaluate(() => localStorage.getItem('musimo.now-playing-visualizer-notice')),
  ).toBe('shown')
})

test('artwork is the default even with WebGL 2, and the Visualizer button turns it on', async ({
  page,
  isMobile,
}) => {
  skipWithoutAudio()
  test.skip(isMobile, 'The stage controls are checked on desktop.')
  const stage = await openNowPlaying(page)
  test.skip(!(await hasWebGl2(page)), 'No WebGL 2 in this browser.')

  await expect(stage.locator('img.stage-art')).toBeVisible()
  await expect(stage.locator('canvas.stage-visualizer')).toHaveCount(0)
  await stage.hover()
  const toggle = stage.getByRole('button', { name: /^Visualizer/ })
  await expect(toggle).toHaveAttribute('aria-pressed', 'false')
  await toggle.click()
  await expect(stage.locator('canvas.stage-visualizer')).toBeVisible()
})

test('the visualizer stops drawing while the tab is hidden and resumes, audio untouched', async ({
  page,
  isMobile,
}) => {
  skipWithoutAudio()
  test.skip(isMobile, 'The stage controls are checked on desktop.')
  await showVisualizerFirst(page)
  const stage = await openNowPlaying(page)
  test.skip(!(await hasWebGl2(page)), 'No WebGL 2 in this browser.')

  const canvas = stage.locator('canvas.stage-visualizer')
  await expect(canvas).toBeVisible()
  // Headless has no real tab switch, so the document's state is faked and the event fired.
  const setVisibility = (state: 'hidden' | 'visible') =>
    page.evaluate((next) => {
      Object.defineProperty(document, 'visibilityState', { value: next, configurable: true })
      document.dispatchEvent(new Event('visibilitychange'))
    }, state)
  await setVisibility('hidden')
  await expect(canvas).toHaveCount(0)
  await expect(stage.locator('img.stage-art')).toBeVisible()
  await setVisibility('visible')
  await expect(canvas).toBeVisible()
})

test('the visualizer rests after a long pause, keeps its picture through a short one, and returns on play', async ({
  page,
  isMobile,
}) => {
  skipWithoutAudio()
  test.skip(isMobile, 'The stage controls are checked on desktop.')
  await showVisualizerFirst(page)
  const stage = await openNowPlaying(page)
  test.skip(!(await hasWebGl2(page)), 'No WebGL 2 in this browser.')

  const canvas = stage.locator('canvas.stage-visualizer')
  await expect(canvas).toBeVisible()
  await page.getByRole('button', { name: 'Pause' }).click()
  // Well short of ten seconds: the picture stays.
  await page.waitForTimeout(3000)
  await expect(canvas).toBeVisible()
  // Past ten, the artwork takes over, the way it does for a hidden tab.
  await expect(canvas).toHaveCount(0, { timeout: 15_000 })
  await expect(stage.locator('img.stage-art')).toBeVisible()
  await page.getByRole('button', { name: 'Play', exact: true }).click()
  await expect(canvas).toBeVisible()
})

test('with WebGL 2 V and the button switch the view, and the choice sticks', async ({
  page,
  isMobile,
}) => {
  skipWithoutAudio()
  test.skip(isMobile, 'The stage controls are checked on desktop.')
  await showVisualizerFirst(page)
  const stage = await openNowPlaying(page)
  test.skip(!(await hasWebGl2(page)), 'No WebGL 2 in this browser.')

  const canvas = stage.locator('canvas.stage-visualizer')
  await expect(canvas).toBeVisible()
  // Structure only: that frames are being drawn, not what they look like.
  await expect(canvas).toHaveAttribute('data-frame-ms', /^\d/)
  await stage.hover()
  await expect(stage.getByRole('button', { name: /^Visualizer/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await expect(stage.getByRole('combobox', { name: 'Preset' })).toBeVisible()

  // Shortcuts apply while the stage holds focus.
  await stage.focus()
  await page.keyboard.press('v')
  await expect(stage.locator('img.stage-art')).toBeVisible()
  await expect(canvas).toHaveCount(0)
  expect(await page.evaluate(() => localStorage.getItem('musimo.now-playing-view'))).toBe('artwork')
  await page.keyboard.press('m')
  // The mute button is in the page's control row now, not over the picture.
  await expect(page.getByRole('button', { name: 'Unmute' })).toBeVisible()

  await page.reload()
  await expect(page.getByRole('heading', { name: 'First Light' })).toBeVisible()
  await expect(page.locator('.stage img.stage-art')).toBeVisible()
  await page.locator('.stage').hover()
  const toggle = page.getByRole('button', { name: /^Visualizer/ })
  await expect(toggle).toHaveAttribute('aria-pressed', 'false')
  await toggle.click()
  await expect(page.locator('.stage canvas.stage-visualizer')).toBeVisible()
  expect(await page.evaluate(() => localStorage.getItem('musimo.now-playing-view'))).toBe(
    'visualizer',
  )
})

test('the preset picker, [ and ], and the choice surviving a reload', async ({
  page,
  isMobile,
}) => {
  skipWithoutAudio()
  test.skip(isMobile, 'The stage controls are checked on desktop.')
  await showVisualizerFirst(page)
  // A beat would change the preset under test. This one is about the picker.
  await page.addInitScript(() => localStorage.setItem('musimo.visualizer-auto', 'off'))
  const stage = await openNowPlaying(page)
  test.skip(!(await hasWebGl2(page)), 'No WebGL 2 in this browser.')

  const picker = stage.getByRole('combobox', { name: 'Preset' })
  const canvas = stage.locator('canvas.stage-visualizer')
  await stage.hover()
  // The pack's own order, read off the picker, so the test does not repeat the list.
  const names = await picker
    .locator('option')
    .evaluateAll((options) => options.map((option) => (option as HTMLOptionElement).value))
  const next = names[names.indexOf(DEFAULT_PRESET) + 1] ?? ''
  const first = names[0] ?? ''
  const last = names[names.length - 1] ?? ''
  // Structure only: which preset the canvas names, not what it draws.
  await expect(picker).toHaveValue(DEFAULT_PRESET)
  await expect(canvas).toHaveAttribute('data-preset', DEFAULT_PRESET, LOADED)

  // ] walks forward and [ walks back.
  await stage.focus()
  await page.keyboard.press(']')
  await expect(picker).toHaveValue(next)
  await expect(canvas).toHaveAttribute('data-preset', next, LOADED)
  await page.keyboard.press('[')
  await expect(picker).toHaveValue(DEFAULT_PRESET)

  // The picker itself sets it the same way, and [ wraps from the first to the last.
  await picker.selectOption(first)
  await expect(canvas).toHaveAttribute('data-preset', first, LOADED)
  await stage.focus()
  await page.keyboard.press('[')
  await expect(picker).toHaveValue(last)
  expect(await page.evaluate(() => localStorage.getItem('musimo.visualizer-preset'))).toBe(last)

  await page.reload()
  await expect(page.getByRole('heading', { name: 'First Light' })).toBeVisible()
  await page.locator('.stage').hover()
  await expect(page.getByRole('combobox', { name: 'Preset' })).toHaveValue(last)
})

test('a preset left by the old visualizer starts on the default', async ({ page, isMobile }) => {
  skipWithoutAudio()
  test.skip(isMobile, 'The stage controls are checked on desktop.')
  await page.addInitScript(() => localStorage.setItem('musimo.visualizer-preset', 'plume'))
  await showVisualizerFirst(page)
  const stage = await openNowPlaying(page)
  test.skip(!(await hasWebGl2(page)), 'No WebGL 2 in this browser.')

  await stage.hover()
  await expect(stage.getByRole('combobox', { name: 'Preset' })).toHaveValue(DEFAULT_PRESET)
})

test('the preset bar steps the presets, and Auto or Hold is the stored choice', async ({
  page,
  isMobile,
}) => {
  skipWithoutAudio()
  test.skip(isMobile, 'The stage controls are checked on desktop.')
  await showVisualizerFirst(page)
  const stage = await openNowPlaying(page)
  test.skip(!(await hasWebGl2(page)), 'No WebGL 2 in this browser.')

  await stage.hover()
  const picker = stage.getByRole('combobox', { name: 'Preset' })
  const names = await picker
    .locator('option')
    .evaluateAll((options) => options.map((option) => (option as HTMLOptionElement).value))
  const next = names[names.indexOf(DEFAULT_PRESET) + 1] ?? ''

  // Nothing stored and no reduced motion: the preset changes with the music.
  const auto = stage.getByRole('button', { name: 'Change with the music' })
  await expect(auto).toHaveAttribute('aria-pressed', 'true')
  await expect(stage.getByText('· changes with the music')).toBeVisible()
  await auto.click()
  await expect(auto).toHaveAttribute('aria-pressed', 'false')
  await expect(auto).toHaveText('HOLD')
  await expect(stage.getByText('· held')).toBeVisible()
  expect(await page.evaluate(() => localStorage.getItem('musimo.visualizer-auto'))).toBe('off')

  // The arrows are the same walk as [ and ].
  await stage.getByRole('button', { name: 'Next preset' }).click()
  await expect(picker).toHaveValue(next)
  await stage.getByRole('button', { name: 'Previous preset' }).click()
  await expect(picker).toHaveValue(DEFAULT_PRESET)

  await page.reload()
  await page.locator('.stage').hover()
  await expect(
    page.locator('.stage').getByRole('button', { name: 'Change with the music' }),
  ).toHaveAttribute('aria-pressed', 'false')
})

// A stage with Hold on (a beat would change the preset under test) and its picker's own order.
async function heldStage(page: Page) {
  await page.addInitScript(() => {
    if (localStorage.getItem('musimo.visualizer-auto') === null)
      localStorage.setItem('musimo.visualizer-auto', 'off')
  })
  await showVisualizerFirst(page)
  const stage = await openNowPlaying(page)
  test.skip(!(await hasWebGl2(page)), 'No WebGL 2 in this browser.')
  await stage.hover()
  const picker = stage.getByRole('combobox', { name: 'Preset' })
  const names = await picker
    .locator('option')
    .evaluateAll((options) => options.map((option) => (option as HTMLOptionElement).value))
  const canvas = stage.locator('canvas.stage-visualizer')
  await expect(canvas).toHaveAttribute('data-preset', DEFAULT_PRESET, LOADED)
  return { stage, picker, canvas, next: names[names.indexOf(DEFAULT_PRESET) + 1] ?? '' }
}

test('T holds two presets on screen, a change swaps the older one out, and T goes back to one', async ({
  page,
  isMobile,
}) => {
  skipWithoutAudio()
  test.skip(isMobile, 'The stage controls are checked on desktop.')
  const { stage, picker, canvas, next } = await heldStage(page)
  const two = stage.getByRole('button', { name: 'Two presets at once' })
  await expect(two).toHaveAttribute('aria-pressed', 'false')
  // One preset: nothing behind it, and no split to redraw or pair to keep.
  await expect(canvas).not.toHaveAttribute('data-behind')
  await expect(stage.getByRole('button', { name: 'New split' })).toHaveCount(0)

  // Step once, so there is a preset to come back in front of this one.
  await stage.focus()
  await page.keyboard.press(']')
  await expect(canvas).toHaveAttribute('data-preset', next, LOADED)

  await page.keyboard.press('t')
  await expect(two).toHaveAttribute('aria-pressed', 'true')
  await expect(picker).toHaveValue(DEFAULT_PRESET)
  await expect(canvas).toHaveAttribute('data-preset', DEFAULT_PRESET, LOADED)
  await expect(canvas).toHaveAttribute('data-behind', next, LOADED)
  // Structure only: the melt stops at the mix and stays there. What it looks like is not checked.
  await expect(canvas).toHaveAttribute('data-melt', '0.50', LOADED)
  await page.waitForTimeout(2500)
  await expect(canvas).toHaveAttribute('data-melt', '0.50')
  expect(await page.evaluate(() => localStorage.getItem('musimo.visualizer-two'))).toBe('on')
  // The bar names the preset behind. On the small stage the three pair buttons take its room, so
  // this is that it is said, not that it fits.
  await expect(stage.getByText('· over ')).toBeAttached()

  // R draws the line between them again, and the two presets stay.
  const split = () => page.evaluate(() => localStorage.getItem('musimo.visualizer-split'))
  const before = await split()
  await stage.focus()
  await page.keyboard.press('r')
  await expect.poll(split).not.toBe(before)
  await expect(canvas).toHaveAttribute('data-behind', next)

  // A new preset comes in over the one in front, which goes behind; the older one leaves.
  await page.keyboard.press(']')
  await expect(canvas).toHaveAttribute('data-preset', next, LOADED)
  await expect(canvas).toHaveAttribute('data-behind', DEFAULT_PRESET, LOADED)
  await expect(canvas).toHaveAttribute('data-melt', '0.50', LOADED)

  // One again: the preset in front stays, and the melt runs out.
  await page.keyboard.press('t')
  await expect(two).toHaveAttribute('aria-pressed', 'false')
  await expect(canvas).not.toHaveAttribute('data-behind', /./, LOADED)
  await expect(canvas).toHaveAttribute('data-preset', next)
  await expect(canvas).not.toHaveAttribute('data-melt', /./, LOADED)
})

test('a saved pair comes back from the picker, and two held presets survive a reload', async ({
  page,
  isMobile,
}) => {
  skipWithoutAudio()
  test.skip(isMobile, 'The stage controls are checked on desktop.')
  const { stage, picker, canvas, next } = await heldStage(page)
  await stage.focus()
  await page.keyboard.press(']')
  await expect(canvas).toHaveAttribute('data-preset', next, LOADED)
  await page.keyboard.press('t')
  await expect(canvas).toHaveAttribute('data-behind', next, LOADED)

  await stage.hover()
  await stage.getByRole('button', { name: 'Save this pair' }).click()
  await expect(stage.getByRole('button', { name: 'Forget this pair' })).toBeVisible()
  const saved = () =>
    page.evaluate(
      () =>
        JSON.parse(localStorage.getItem('musimo.visualizer-pairs') ?? '[]') as {
          front: string
          behind: string
        }[],
    )
  expect(await saved()).toMatchObject([{ front: DEFAULT_PRESET, behind: next }])

  // Back to one preset, then the pair from the head of the picker brings both back.
  await page.keyboard.press('t')
  await expect(canvas).not.toHaveAttribute('data-behind', /./, LOADED)
  await stage.hover()
  await expect(picker.locator('optgroup').first()).toHaveAttribute('label', 'Saved pairs')
  await picker.selectOption('pair:0')
  await expect(canvas).toHaveAttribute('data-preset', DEFAULT_PRESET, LOADED)
  await expect(canvas).toHaveAttribute('data-behind', next, LOADED)
  await expect(stage.getByRole('button', { name: 'Two presets at once' })).toHaveAttribute(
    'aria-pressed',
    'true',
  )

  // The same two, held, after a reload.
  await page.reload()
  await expect(page.getByRole('heading', { name: 'First Light' })).toBeVisible()
  const again = page.locator('.stage canvas.stage-visualizer')
  await expect(again).toHaveAttribute('data-preset', DEFAULT_PRESET, LOADED)
  await expect(again).toHaveAttribute('data-behind', next, LOADED)
  await expect(again).toHaveAttribute('data-melt', '0.50', LOADED)

  // Forgetting it takes it off the picker.
  await page.locator('.stage').hover()
  await page.locator('.stage').getByRole('button', { name: 'Forget this pair' }).click()
  expect(await saved()).toEqual([])
  await expect(
    page.locator('.stage').getByRole('combobox', { name: 'Preset' }).locator('optgroup'),
  ).toHaveCount(0)
})

test('a preset from each of the other packs loads', async ({ page, isMobile }) => {
  skipWithoutAudio()
  test.skip(isMobile, 'The stage controls are checked on desktop.')
  const { picker, canvas } = await heldStage(page)
  // One preset each from the extra pack, the image pack (which fetches its pictures too) and the
  // MilkDrop 1 pack. Each is a file of its own that only arrives when a preset in it is asked for.
  for (const name of [
    '_Eo.S. - glowsticks v2 02 - Geiss HPF',
    '_Geiss - Brain Zoom 3 (Color Emboss Mix)',
    'Aderrasi - Halls Of Centrifuge',
  ]) {
    await picker.selectOption(name)
    await expect(canvas).toHaveAttribute('data-preset', name, { timeout: 40_000 })
  }
})

test('Your settings carries the two-preset controls, and they reach the stored choices', async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, 'The settings layout is checked on desktop.')
  await page.goto('/settings/user')
  const two = page.getByLabel('Two presets at once')
  const mix = page.getByLabel('Mix')
  await expect(two).toHaveValue('off')
  // The mix only means something with two showing.
  await expect(mix).toBeDisabled()
  await two.selectOption('on')
  await expect(mix).toBeEnabled()
  await mix.fill('0.7')
  await page.getByLabel('Melt shape').selectOption('spiral')
  await page.getByLabel('Song title on a new track').selectOption('on')
  expect(
    await page.evaluate(() =>
      ['two', 'mix', 'shape', 'titles'].map((key) =>
        localStorage.getItem(`musimo.visualizer-${key}`),
      ),
    ),
  ).toEqual(['on', '0.7', 'spiral', 'on'])
})

test('the music picks from the presets sorted by hand until all of them are asked for', async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, 'The settings layout is checked on desktop.')
  await page.goto('/settings/user')
  const auto = page.getByLabel('Change with the music')
  const pool = page.getByLabel('Presets the music picks from')
  await auto.selectOption('on')
  await expect(pool).toBeEnabled()
  await expect(pool).toHaveValue('sorted')
  // The two sizes are counted from the piles, so a pack that changes shows here.
  await expect(pool.locator('option')).toHaveText(['Sorted by hand (106)', 'All of them (468)'])
  await pool.selectOption('all')
  expect(await page.evaluate(() => localStorage.getItem('musimo.visualizer-auto-pool'))).toBe('all')
  await page.reload()
  await expect(page.getByLabel('Presets the music picks from')).toHaveValue('all')
  // The pool only means something while the music is choosing.
  await page.getByLabel('Change with the music').selectOption('off')
  await expect(page.getByLabel('Presets the music picks from')).toBeDisabled()
})

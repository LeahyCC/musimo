// Watches every visualizer preset draw against one known clip, and writes down how much its
// picture moves and how much of that follows the kick. The piles "Change with the music" picks
// from are made from these numbers by `write-preset-piles.ts`.
//
//   a fresh page ──► the app's first preset draws for 3 s
//                ──► the preset is picked and melts in over it, as it would in the app
//                ──► seek to 17 s, settle
//                ──► watch 21.5 s to 31.5 s: 600 frames at 64 by 48, kicks at 22, 23 ... 31
//
// Every preset gets the same start and the same stretch of the clip. It arrives over another
// preset because some presets only rework the picture that is already there: on an empty page
// they have nothing to rework and draw black, which says nothing about how they look in use.
//
// It drives a real Musimo in headless Chromium, so the picture is the one the stage draws. Point
// it at an isolated stack (`compose.ci.yaml` with a project name and port of its own), never at a
// Musimo someone is listening to: it copies a clip into that stack's music folder and plays it.
//
//   node scripts/watch-presets.ts --url http://127.0.0.1:18791 --project musimo-ci-piles
//
// Only numbers leave the page. Nothing here is in the app bundle.
import { chromium } from '@playwright/test'
import type { Browser, Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

import { scoreFrames } from '../src/features/visualizer/preset-watch.ts'
import type { Frames, Watched } from '../src/features/visualizer/preset-watch.ts'
import { CLIP_RATE, drumLoop, drumLoopNoKick } from '../src/features/visualizer/testing/clips.ts'
import type { Clip } from '../src/features/visualizer/testing/clips.ts'
import {
  WATCHED_HARD_PRESETS,
  WATCHED_PULSE_PRESETS,
  WATCHED_SOFT_PRESETS,
  WATCHED_UNSEEN_PRESETS,
} from '../src/features/visualizer/visualizer-scenes-watched.ts'
import { scoreFile, SCORES } from './score-file.ts'
import type { ScoreFile } from './score-file.ts'

// The loop has a crash every 16 s that rings for most of a second. Seeking to just past one
// leaves 15 s with nothing in it but the pattern.
const SEEK_TO = 17
// How long the app's first preset draws before the one being watched is picked: long enough to
// have a picture worth melting from. A melt by hand takes 2.7 s, so it is over before the watch.
const FIRST_SECONDS = 3
const WATCH_FROM = 21.5
const WATCH_SECONDS = 10
// Small enough that a frame is a few thousand numbers, large enough that a shape moving a
// twentieth of the picture still changes some of them.
const FRAME_WIDTH = 64
const FRAME_HEIGHT = 48
// A picture this dark for the whole watch is listed as drawing black.
const BLACK_LEVEL = 0.004
// Below this the browser was not keeping up (something else had the machine), and the preset is
// watched again, up to this many times in all.
const SLOWEST_FPS = 58
const TRIES = 3
const LOAD_MS = 30_000

const REPO = fileURLToPath(new URL('../../', import.meta.url))

const { values: args } = parseArgs({
  options: {
    'url': { type: 'string' },
    'project': { type: 'string', default: process.env.MUSIMO_CI_PROJECT ?? 'musimo-ci' },
    // Where the scores go. Left out, a watch of every preset replaces the stored scores.
    'out': { type: 'string' },
    'workers': { type: 'string', default: '6' },
    // How many times to watch each preset. The scores are averaged, which steadies the presets
    // that start from a random picture.
    'runs': { type: 'string', default: '2' },
    // The control: the same loop with the kick taken out.
    'no-kick': { type: 'boolean', default: false },
    // Every nth preset, for a quick look or for measuring the noise.
    'every': { type: 'string', default: '1' },
    // A JSON file with a list of preset names, to watch those and no others. The rest keep the
    // scores the file already has. With `--workers 1`, this is how a preset that would not reach
    // full speed beside five others is watched again alone.
    'only': { type: 'string' },
    // Keeps each preset's frame by frame numbers in this folder, for a closer look.
    'frames': { type: 'string' },
  },
})

function fail(message: string): never {
  console.error(message)
  process.exit(1)
}

const base = (args.url ?? '').replace(/\/$/, '')
if (!base) fail('Say which Musimo to drive: --url http://127.0.0.1:<port>')
if (new URL(base).port === '8765') fail('Refusing the live Musimo port. Use an isolated stack.')

// The stored scores are every preset against the loop with its kick. A watch of some presets, or
// against the control, must not land on top of them by leaving `--out` off.
const partial = args['no-kick'] || Number(args.every) > 1
if (partial && !args.out) fail('With --every or --no-kick, say where the scores go: --out <file>')
const out = args.out ?? fileURLToPath(SCORES)

const clip: Clip = args['no-kick'] ? drumLoopNoKick() : drumLoop()
// The kick is on beats one and three of the bar and the snare on two and four, so every other
// beat. The control clip has no kick, but its windows are scored at the same places.
const kicks = clip.beats.filter((_, beat) => beat % 2 === 0)
const snares = clip.beats.filter((_, beat) => beat % 2 === 1)

const compose = (...command: string[]) =>
  execFileSync('docker', ['compose', '-f', 'compose.ci.yaml', '-p', args.project, ...command], {
    cwd: REPO,
    stdio: ['ignore', 'pipe', 'inherit'],
    timeout: 120_000,
  })

/** The clip as a 16 bit mono WAV, which every browser and the scanner can read. */
function wav(samples: Float32Array) {
  const data = Buffer.alloc(samples.length * 2)
  samples.forEach((value, index) => {
    data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, value)) * 32767), index * 2)
  })
  const head = Buffer.alloc(44)
  head.write('RIFF', 0)
  head.writeUInt32LE(36 + data.length, 4)
  head.write('WAVEfmt ', 8)
  head.writeUInt32LE(16, 16)
  head.writeUInt16LE(1, 20)
  head.writeUInt16LE(1, 22)
  head.writeUInt32LE(CLIP_RATE, 24)
  head.writeUInt32LE(CLIP_RATE * 2, 28)
  head.writeUInt16LE(2, 32)
  head.writeUInt16LE(16, 34)
  head.write('data', 36)
  head.writeUInt32LE(data.length, 40)
  return Buffer.concat([head, data])
}

async function api(path: string, listener: string, init: RequestInit = {}) {
  const response = await fetch(`${base}${path}`, {
    ...init,
    headers: { 'content-type': 'application/json', 'X-Musimo-Listener': listener },
  })
  if (!response.ok) fail(`${init.method ?? 'GET'} ${path} answered ${response.status}`)
  return response
}

// The app asks who is listening before it plays anything, so the stack needs one name.
async function listenerId() {
  const made = await fetch(`${base}/api/listeners`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'Listener' }),
  })
  const body: unknown = await (made.ok ? made : await fetch(`${base}/api/listeners`)).json()
  const items: unknown[] =
    body && typeof body === 'object' && 'items' in body && Array.isArray(body.items)
      ? body.items
      : [body]
  for (const item of items)
    if (item && typeof item === 'object' && 'id' in item && typeof item.id === 'string')
      return item.id
  return fail('The stack gave no listener to play as.')
}

async function albumId(album: string, listener: string) {
  const found = await api(`/api/library/albums?q=${encodeURIComponent(album)}`, listener)
  const body: unknown = await found.json()
  const first: unknown =
    body && typeof body === 'object' && 'items' in body && Array.isArray(body.items)
      ? body.items[0]
      : undefined
  return first && typeof first === 'object' && 'id' in first && typeof first.id === 'string'
    ? first.id
    : undefined
}

/** Puts the clip in the stack's music folder as an album of one song, and gives the album's id. */
async function seedClip(listener: string) {
  const album = `Visualizer clip: ${clip.name}`
  const known = await albumId(album, listener)
  if (known) return known

  const folder = mkdtempSync(join(tmpdir(), 'musimo-watch-'))
  const file = args['no-kick'] ? 'drum-loop-no-kick.wav' : 'drum-loop.wav'
  try {
    writeFileSync(join(folder, file), wav(clip.samples))
    compose('exec', '-T', '--user', 'root', 'musimo', 'mkdir', '-p', '/music/visualizer-clips')
    compose('cp', join(folder, file), `musimo:/music/visualizer-clips/${file}`)
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
  // The scanner files a song by its tags, and a bare WAV has none.
  compose(
    'exec',
    '-T',
    '--user',
    'root',
    'musimo',
    'python',
    '-c',
    `from mutagen.wave import WAVE
from mutagen.id3 import TIT2, TPE1, TALB
audio = WAVE('/music/visualizer-clips/${file}')
audio.add_tags()
audio.tags.add(TIT2(encoding=3, text='${clip.name}'))
audio.tags.add(TPE1(encoding=3, text='Made-up clips'))
audio.tags.add(TALB(encoding=3, text='${album}'))
audio.save()`,
  )
  await api('/api/library/scan', listener, { method: 'POST' })
  for (let tries = 0; tries < 60; tries++) {
    const id = await albumId(album, listener)
    if (id) return id
    await new Promise((done) => setTimeout(done, 500))
  }
  return fail('The clip never showed up in the library.')
}

// Runs in the page. Shrinks every frame the stage draws and keeps three numbers from it, until
// the clip reaches `until`. Registered between frames, so each time it runs after the stage has
// drawn that frame: a WebGL canvas is only readable in the frame it was drawn in.
function watchStage({ until, width, height }: { until: number; width: number; height: number }) {
  const stage = document.querySelector<HTMLCanvasElement>('canvas.stage-visualizer')
  const audio = document.querySelector<HTMLAudioElement>('audio.library-audio[data-role="active"]')
  const small = document.createElement('canvas')
  small.width = width
  small.height = height
  const pen = small.getContext('2d', { willReadFrequently: true })
  if (!stage || !audio || !pen) throw new Error('no stage to watch')
  pen.imageSmoothingQuality = 'high'
  const frames: { at: number[]; change: number[]; level: number[] } = {
    at: [],
    change: [],
    level: [],
  }
  let before: Uint8ClampedArray | undefined
  return new Promise<typeof frames>((done) => {
    const tick = () => {
      pen.drawImage(stage, 0, 0, width, height)
      const pixels = pen.getImageData(0, 0, width, height).data
      let bright = 0
      let moved = 0
      // Red, green and blue each count, so a picture that only changes colour still moves.
      for (let i = 0; i < pixels.length; i += 4) {
        for (let channel = 0; channel < 3; channel++) {
          const value = pixels[i + channel] ?? 0
          bright += value
          if (before) moved += Math.abs(value - (before[i + channel] ?? 0))
        }
      }
      const full = width * height * 3 * 255
      frames.at.push(audio.currentTime)
      frames.change.push(moved / full)
      frames.level.push(bright / full)
      before = pixels
      if (audio.currentTime < until && !audio.paused) requestAnimationFrame(tick)
      else done(frames)
    }
    requestAnimationFrame(tick)
  })
}

type Outcome = { score: Watched; frames: Frames } | { failed: string }

const ACTIVE = 'audio.library-audio[data-role="active"]'

// Resolves once the clip has played to `seconds`.
const playedTo = (page: Page, seconds: number) =>
  page.waitForFunction(
    ([selector, until]) =>
      (document.querySelector<HTMLAudioElement>(selector)?.currentTime ?? 0) >= until,
    [ACTIVE, seconds] as const,
    { timeout: LOAD_MS, polling: 'raf' },
  )

// Resolves with the preset the stage has loaded, once it is `name`, or any preset when no name is
// given.
async function shows(page: Page, name = '') {
  const loaded = await page.waitForFunction(
    (wanted) => {
      const preset =
        document.querySelector<HTMLCanvasElement>('canvas.stage-visualizer')?.dataset.preset
      return preset && (!wanted || preset === wanted) ? preset : false
    },
    name,
    { timeout: LOAD_MS },
  )
  return String(await loaded.jsonValue())
}

/** One preset, from a fresh page, arriving over the preset every browser starts on. */
async function watch(page: Page, album: string, preset: string): Promise<Outcome> {
  // With nothing stored the app picks its own first preset, so this never has to name it.
  await page.evaluate(() => localStorage.removeItem('musimo.visualizer-preset'))
  await page.goto(`${base}/library/albums/${album}`)
  await page.getByRole('button', { name: 'Play all', exact: true }).click()
  await page.getByRole('link', { name: 'Open Now Playing' }).click()
  try {
    const first = await shows(page)
    await playedTo(page, FIRST_SECONDS)
    if (first !== preset) {
      // The stage's controls only show under the pointer.
      const stage = page.locator('.stage')
      await stage.hover()
      await stage.getByRole('combobox', { name: 'Preset' }).selectOption(preset)
      await shows(page, preset)
    }
  } catch {
    return { failed: 'did not load' }
  }
  await page.evaluate(
    ([selector, seconds]) => {
      const audio = document.querySelector<HTMLAudioElement>(selector)
      if (audio) audio.currentTime = seconds
    },
    [ACTIVE, SEEK_TO] as const,
  )
  await playedTo(page, WATCH_FROM)
  const frames = await page.evaluate(watchStage, {
    until: WATCH_FROM + WATCH_SECONDS,
    width: FRAME_WIDTH,
    height: FRAME_HEIGHT,
  })
  return { score: scoreFrames(frames, kicks, snares), frames }
}

async function newPage(browser: Browser, listener: string) {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 720 },
    deviceScaleFactor: 1,
    reducedMotion: 'no-preference',
    serviceWorkers: 'block',
  })
  // One preset on the stage and nothing changing it: the visualizer showing, Change with the
  // music off. Everything else is as a new browser has it.
  await context.addInitScript((id) => {
    localStorage.setItem('musimo.listener', id)
    localStorage.setItem('musimo.listener-name', 'Listener')
    localStorage.setItem('musimo.now-playing-view', 'visualizer')
    localStorage.setItem('musimo.visualizer-auto', 'off')
  }, listener)
  const page = await context.newPage()
  await page.goto(`${base}/library`)
  return page
}

const round = (value: number, places: number) => Number(value.toFixed(places))

// By character code, not by the machine's language, so the order is the same everywhere.
const inOrder = (names: readonly string[]) => [...names].sort((a, b) => (a < b ? -1 : 1))

type Result = { score: Watched; black: boolean } | { failed: string }

/** One preset, watched `runs` times and averaged. `index` only names its frame files. */
async function watchRuns(page: Page, album: string, preset: string, index: number, runs: number) {
  const scores: Watched[] = []
  let black = true
  for (let run = 0; run < runs; run++) {
    let outcome: Outcome = { failed: 'did not load' }
    // Again for a page that fell over or a browser that dropped frames.
    for (let tries = 0; tries < TRIES; tries++) {
      try {
        outcome = await watch(page, album, preset)
      } catch (error: unknown) {
        outcome = { failed: String(error).split('\n')[0] ?? 'failed' }
      }
      if ('score' in outcome && outcome.score.fps >= SLOWEST_FPS) break
    }
    if ('failed' in outcome) return outcome
    scores.push(outcome.score)
    black &&= Math.max(...outcome.frames.level) < BLACK_LEVEL
    if (args.frames)
      writeFileSync(join(args.frames, `${index}-${run}.json`), JSON.stringify(outcome.frames))
  }
  const mean = (pick: (score: Watched) => number, places: number) =>
    round(scores.reduce((sum, score) => sum + pick(score), 0) / scores.length, places)
  const score: Watched = {
    moves: mean((one) => one.moves, 4),
    kick: mean((one) => one.kick, 3),
    snare: mean((one) => one.snare, 3),
    level: mean((one) => one.level, 3),
    // The slowest run, since one slow run is what would make a score wrong.
    fps: round(Math.min(...scores.map((one) => one.fps)), 1),
  }
  return { score, black } satisfies Result
}

// One preset a line, in a fixed order, so a new run reads as a diff of the numbers that moved.
function write(path: string, result: ScoreFile) {
  const lines = inOrder(Object.keys(result.presets)).map(
    (name) => `    ${JSON.stringify(name)}: ${JSON.stringify(result.presets[name])}`,
  )
  const head = JSON.stringify(
    { ...result, presets: undefined, black: undefined, failed: undefined },
    null,
    2,
  ).replace(/\n\}$/, '')
  const tail = [
    `  "presets": {\n${lines.join(',\n')}\n  }`,
    `  "black": ${JSON.stringify(inOrder(result.black))}`,
    `  "failed": ${JSON.stringify(inOrder(result.failed))}`,
  ]
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, `${head},\n${tail.join(',\n')}\n}\n`)
  // Read back, so a file that is not what the next script expects fails here and not there.
  scoreFile.parse(JSON.parse(readFileSync(path, 'utf8')))
  return lines.length
}

async function main() {
  const every = Math.max(1, Number(args.every) || 1)
  const runs = Math.max(1, Number(args.runs) || 1)
  const only: unknown = args.only ? JSON.parse(readFileSync(args.only, 'utf8')) : undefined
  if (only !== undefined && !Array.isArray(only)) fail('--only wants a JSON list of preset names.')
  // These four lists between them hold every preset the app offers: a unit test says so. The
  // ones that drew nothing last time are watched again, in case they draw now.
  const names = inOrder([
    ...WATCHED_SOFT_PRESETS,
    ...WATCHED_PULSE_PRESETS,
    ...WATCHED_HARD_PRESETS,
    ...WATCHED_UNSEEN_PRESETS,
  ])
    .filter((name) => !only || only.includes(name))
    .filter((_, index) => index % every === 0)
  const listener = await listenerId()
  const album = await seedClip(listener)

  // Headless Chromium draws on a software renderer unless it is told to use the graphics card.
  // ANGLE's Direct3D backend is how Chromium reaches it on Windows, and what Chrome and Edge use
  // there, so a preset that draws black on Direct3D is black for most people on Windows.
  const browser = await chromium.launch({
    args: [
      '--enable-gpu',
      '--ignore-gpu-blocklist',
      '--mute-audio',
      ...(process.platform === 'win32' ? ['--use-angle=d3d11'] : []),
    ],
  })
  const probe = await newPage(browser, listener)
  const renderer = await probe.evaluate(() => {
    const gl = document.createElement('canvas').getContext('webgl2')
    const info = gl?.getExtension('WEBGL_debug_renderer_info')
    return gl && info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : 'no WebGL 2'
  })
  await probe.context().close()
  console.log(`${names.length} presets, ${clip.name}, drawn by ${renderer}`)

  // With --only, every preset that is not watched now keeps what the file already says of it.
  const kept =
    only && existsSync(out) ? scoreFile.parse(JSON.parse(readFileSync(out, 'utf8'))) : undefined
  const others = (list: readonly string[]) => list.filter((name) => !names.includes(name))
  const result: ScoreFile = {
    about:
      'How each visualizer preset drew against one made-up clip. Written by scripts/watch-presets.ts; see docs/visualizer.md.',
    clip: clip.name,
    from: WATCH_FROM,
    seconds: WATCH_SECONDS,
    frame: [FRAME_WIDTH, FRAME_HEIGHT],
    runs,
    renderer,
    presets: Object.fromEntries(
      Object.entries(kept?.presets ?? {}).filter(([name]) => !names.includes(name)),
    ),
    black: others(kept?.black ?? []),
    failed: others(kept?.failed ?? []),
  }
  if (args.frames) mkdirSync(args.frames, { recursive: true })

  let next = 0
  let done = 0
  const worker = async () => {
    const page = await newPage(browser, listener)
    for (let index = next++; index < names.length; index = next++) {
      const preset = names[index] ?? ''
      const outcome = await watchRuns(page, album, preset, index, runs)
      done += 1
      if ('failed' in outcome) {
        result.failed.push(preset)
        console.log(`${done}/${names.length}  FAILED (${outcome.failed})  ${preset}`)
        continue
      }
      const { score, black } = outcome
      if (black) result.black.push(preset)
      else result.presets[preset] = score
      console.log(
        `${done}/${names.length}  moves ${score.moves.toFixed(3)}  kick ${score.kick.toFixed(2)}  ${score.fps.toFixed(0)} fps  ${black ? 'BLACK  ' : ''}${preset}`,
      )
    }
    await page.context().close()
  }
  await Promise.all(Array.from({ length: Math.max(1, Number(args.workers) || 1) }, worker))
  await browser.close()

  const scored = write(out, result)
  const slow = Object.values(result.presets).filter((score) => score.fps < SLOWEST_FPS).length
  console.log(
    `${scored} scored, ${result.black.length} black, ${result.failed.length} failed. Wrote ${out}`,
  )
  if (slow > 0)
    console.log(
      `${slow} ran under ${SLOWEST_FPS} frames a second. Watch those again alone: --only <list> --workers 1`,
    )
}

await main()

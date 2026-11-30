# Now Playing visualizer

The visualizer draws MilkDrop presets on the [Now Playing](now-playing-popout.md) stage, moving with the library song that plays. It is [butterchurn](https://github.com/jberg/butterchurn), the WebGL 2 port of Winamp's MilkDrop, with the base pack of `butterchurn-presets`.

```text
library element -> GainNode -> bus -> speakers
                                  \-> butterchurn -> stage canvas
                                  \-> bass reading -> preset changes with the music
```

Turn it on with the Visualizer button on the stage, the Art | MilkDrop switch, `V`, or [Your settings](settings.md#visualizer). Artwork is the default.

## How it is wired in

```text
frontend/package.json                        butterchurn 3.0.0-beta.5, butterchurn-presets 3.0.0-beta.4 (exact pins)
features/visualizer/visualizer-presets.ts    the base pack's preset names, and stepping through them
features/player/audio-graph.ts               the one AudioContext, and the bus the library elements feed
features/visualizer/milkdrop-stage.tsx       butterchurn and the presets themselves, loaded lazily
features/now-playing/now-playing-popout.tsx  mounts the stage, keeps the chosen preset
features/player/media-handlers.ts            routeToAnalyser: each library element into the bus
```

Paths are under `frontend/src/`. `features/visualizer/butterchurn.d.ts` types the parts Musimo calls, since neither package ships types. Both packages are 3.0 betas, pinned exactly.

- butterchurn 3 compiles each preset to WebAssembly, so the Content-Security-Policy carries `script-src 'self' 'wasm-unsafe-eval'` (`backend/main.py`, checked in `tests/test_foundation.py`). Without it every preset fails and butterchurn draws its blank default. The Vite dev server sends no policy, so only a built app shows this.
- Only `milkdrop-stage.tsx` may import butterchurn or the presets (about 1.1 MB, 230 KB gzipped). An import anywhere else pulls them into the main bundle and nothing fails, so watch the build output.

## What stays on Musimo's side

| Key                                    | What it holds                                        |
| -------------------------------------- | ---------------------------------------------------- |
| `musimo.now-playing-view`              | artwork or visualizer, toggled with V                |
| `musimo.now-playing-size`              | small or large docked stage, toggled with S          |
| `musimo.visualizer-auto`               | on or off: whether the preset changes with the music |
| `musimo.visualizer-preset`             | the chosen preset's name, walked with `[` and `]`    |
| `musimo.now-playing-visualizer-notice` | the one-time notice shown where WebGL 2 is missing   |

A stored preset name the pack does not have starts on the default, `Flexi, martin + geiss - dedicated to the sherwin maxawow`.

[Your settings, Visualizer](settings.md#visualizer) shares this state through `useNowPlayingPopout()`, so it and an open stage never disagree.

The pickers show only a preset's title (`Cauldron`, not `Geiss - Cauldron - painterly 2 (saturation remix)`), A to Z, and `[` and `]` walk that order. The full name is what is stored, and the tooltip shows it to credit the authors. On a touch screen the preset name is a button that opens a sheet.

## Changing with the music

With Change with the music on (the default), the preset moves by itself. `music-moments.ts` watches the bass on the bus once a frame while the stage draws, keeping a fast average (about half a second) and a slow one (about six seconds). A sharp rise in the bass is a kick.

```text
kicks ──► a beat
where the song is ──► how many beats to wait

start of the song     a big hit only, 2.7 s melt
middle third          every 8 beats, 0.9 s melt
last third            every 4 beats, 0.35 s melt
silence               stay
```

- A big hit is the fast average rising 0.12 above the slow one.
- The cut lands on a kick, or after a short wait when none comes.
- Presets are split into three piles by how hard their equations follow the beat (`visualizer-scenes.ts`). A big hit picks from the loud pile, a quieter stretch from the quiet pile, anything else from the middle. Never the preset already showing.
- Picking a preset yourself starts the wait again and melts over 2.7 seconds.
- Silence never triggers a change. A preset whose shaders will not compile leaves the last one drawing.

Auto / Hold on the stage is the same setting. `music-moments.test.ts` covers the rules.

## The command palette

Ctrl+K offers Toggle visualizer, Next and Previous visualizer preset, and Fullscreen visualizer. Each opens `/now-playing` first if needed and calls the stage's own functions. They are hidden without WebGL 2 or with no library song loaded.

## Where it can draw

The stage checks butterchurn's `isSupported()` (WebGL 2 and Web Audio) when it mounts. If it fails, the stage shows the artwork and says so once. There is no other fallback. Headless Chromium has WebGL 2, so the drawing tests run in CI.

## The audio graph

`audio-graph.ts` owns the one `AudioContext`. Each library element's source goes through its own gain node into a bus, and the bus goes to the speakers. butterchurn listens to the bus, so it hears whichever element plays, at the level you hear.

```text
each library element:  source -> GainNode -> bus -> speakers
                                               \-> butterchurn's analysers
```

- [Gapless playback](player.md#gapless-playback) swaps two library elements. `routeToAnalyser` wires each the first time it plays, both the same way, so the stage keeps moving after a handover.
- A source is made only once the context is running, since a source on a suspended context is silent. `resumeAudio` waits with no time limit, because Firefox takes about a second to start.
- Previews are never wired. They stream from provider CDNs without CORS headers, and a media element source on such audio is silenced for good. Now Playing says a preview is playing instead.

### The ReplayGain boost

An element's `volume` cannot pass 1, so a [ReplayGain](player.md#volume-levelling) gain above 1 is applied in the graph. The element keeps its volume up to 1 (`splitLevel`) and its gain node carries the rest. The bus is after the node, so the stage sees the boosted level. The boost needs a peak tag and a running context, and never applies to a preview.

## When it draws

- The docked stage draws only while you can see it. A hidden tab or a stage scrolled out of view shows the artwork instead (`useStageVisible`).
- After 10 seconds paused (`PAUSE_REST_MS`) it rests the same way, in the popout too. Play brings it back.
- The popout counts as visible while it is open, and draws at full rate.
- One butterchurn visualizer lives for the whole tab and gets each new canvas, so a remount keeps the preset and costs no new WebGL context.

## How big it draws

The drawing buffer is the canvas's CSS size times `devicePixelRatio`, with no cap. A Large stage or full screen on a high-DPI screen is a lot of pixels. On a low-end machine, read `data-frame-ms` on `canvas.stage-visualizer` (the average `render()` time over 30 frames) before trusting it. `data-preset` names the preset that actually loaded.

# Now Playing visualizer

The visualizer draws MilkDrop presets on the [Now Playing](now-playing-popout.md) stage, moving with the library song that plays. It is [butterchurn](https://github.com/jberg/butterchurn), the WebGL 2 port of Winamp's MilkDrop, with every pack of `butterchurn-presets`.

```text
library element -> GainNode -> bus -> speakers
                                  \-> butterchurn -> stage canvas
                                  \-> bass reading -> preset changes with the music
```

Turn it on with the Visualizer button on the stage, the Art | MilkDrop switch, `V`, or [Your settings](settings.md#visualizer). Artwork is the default.

## How it is wired in

```text
frontend/package.json                        butterchurn 3.0.0-beta.5, butterchurn-presets 3.0.0-beta.4 (exact pins)
features/visualizer/visualizer-presets.ts    every preset's name, pack and short label, and stepping through them
features/visualizer/visualizer-scenes*.ts    which presets suit a quiet, middling or loud moment
features/visualizer/blend-shapes.ts          the shapes a melt follows
features/visualizer/visualizer-pairs.ts      the mix of two presets, and saved pairs
features/player/audio-graph.ts               the one AudioContext, and the bus the library elements feed
features/visualizer/milkdrop-stage.tsx       butterchurn and the presets themselves, loaded lazily
features/now-playing/now-playing-popout.tsx  mounts the stage, keeps what it shows
features/player/media-handlers.ts            routeToAnalyser: each library element into the bus
```

Paths are under `frontend/src/`. `features/visualizer/butterchurn.d.ts` types the parts Musimo calls, since neither package ships types. Both packages are 3.0 betas, pinned exactly.

- butterchurn 3 compiles each preset to WebAssembly, so the Content-Security-Policy carries `script-src 'self' 'wasm-unsafe-eval'` (`backend/main.py`, checked in `tests/test_foundation.py`). Without it every preset fails and butterchurn draws its blank default. The Vite dev server sends no policy, so only a built app shows this.
- Only `milkdrop-stage.tsx` may import butterchurn or the presets. An import anywhere else pulls them into the main bundle and nothing fails, so watch the build output.

## The presets

468 presets from butterchurn's four packs. The base pack comes with the stage. Each of the others is a file of its own, fetched the first time a preset in it is wanted, and all three are fetched three seconds after the stage starts drawing so a later change does not wait.

```text
pack     presets   file                     gzipped
base       106     with the stage (1.1 MB)   228 KB
extra      185     1.3 MB                    234 KB
image      150     1.0 MB + 0.2 MB pictures  316 KB
md1         27     0.3 MB                     52 KB
```

- The MilkDrop 1 pack repeats presets from the other three. A preset is loaded from the first pack that has it, in the order above.
- The image pack's presets draw with pictures, which arrive with the pack (`loadExtraImages`).
- Four presets do not draw and are left out of every list (`BROKEN_PRESETS`). Two stop while their equations compile and two only draw black. One of them, `Flexi + Martin - astral projection`, is in the base pack.
- The pickers show a short label, A to Z, and `[` and `]` walk that order. The first preset with a title keeps it bare (`Cauldron`, not `Geiss - Cauldron - painterly 2 (saturation remix)`). The packs hold many mixes of one preset, so a later one adds what sets it apart: `Hurricane Nightmare (Relief Mix)`. The full name is what is stored, and the tooltip shows it to credit the authors. On a touch screen the preset name is a button that opens a sheet.

## Two presets at once

butterchurn melts from one preset to the next by drawing both for a while. Musimo can stop that melt part way, which leaves two presets sharing the picture.

```text
a melt       behind ------------------> front     2.7 s, then one preset
held         behind --------->| mix               stays until something changes
```

Turn it on with the layers button on the preset bar, `T`, or [Your settings](settings.md#visualizer).

- **Front and behind.** The preset the picker shows is in front. The one that was showing before it is behind.
- **A change** brings the new preset in over the one in front, which goes behind. The older one leaves.
- **Turning it on** puts the preset that was showing before back in front of the current one, or a random one where there is none. butterchurn can only bring a preset in over what is in front.
- **Mix** is the front preset's share of the picture, 10% to 90%.
- **By hand or by the music.** butterchurn holds two presets at most, so a third drops the oldest in one frame. A change made by hand first lets the pair settle on the front preset (0.35 s), so nothing jumps. A change the music asked for skips that, so the cut lands on the beat.
- **Cost.** Two presets take about as long to draw as both do alone.
- **Not every pair looks good.** Both presets draw into one shared picture, so some pairs go muddy or dark. That is what saved pairs are for.

Holding a melt and shaping it both reach into butterchurn's renderer (`blendStartTime`, `blendDuration`, `blendPattern`), which is not a public interface. `milkdrop-stage.tsx` checks every field it needs (`meltOf`) and draws one preset at a time if any is missing. Check it when the butterchurn pin moves; `e2e/visualizer.spec.ts` fails if the hold stops working.

## Melt shapes

Every melt follows a shape: the parts of the picture that take the new preset first. Two held presets meet along the same shape.

```text
wipe  circle  diamond  clouds  curtain  blinds  columns  checkerboard
spiral  clock  rings  corner  cross  star  waves
```

- butterchurn has three patterns of its own and picks one at random. `blend-shapes.ts` writes these fifteen over the same two arrays.
- **Melt shape** in Your settings is one shape every time, or a new one for each melt (the default).
- A new one each time picks from seven: wipe, circle, diamond, clouds, spiral, rings and waves (`SOFT_SHAPE_IDS`). Those look like one picture melting into the next. The other eight cut the picture into blocks, slats or wedges, which reads as a slide transition, so they come up only when chosen by name.
- Each melt has a seed, which picks the shape when the choice is random and draws its details (the angle of a wipe, the number of rings). The same seed always draws the same picture.
- **New split** (the dice button, or `R`) draws the line between two held presets again.
- The shape is drawn on butterchurn's warp mesh, 48 by 36 cells, so its edges are soft and fine patterns are coarse.

## Saved pairs

A pair that looks good can be kept: the bookmark button on the preset bar, or Save this pair in Your settings.

- A saved pair keeps its two presets, which is in front, its mix, its shape and its seed, so it comes back as it was.
- Saved pairs head the preset picker. Picking one turns two presets on.
- Up to 40, in this browser only. Saving the same two again updates how they are drawn.

## Song title

With **Song title on a new track** on, the title flies across the picture when a song starts (`launchSongTitleAnim`), as MilkDrop does. Off by default. The stage in the Listening room dock does not show it.

## What stays on Musimo's side

| Key                                    | What it holds                                        |
| -------------------------------------- | ---------------------------------------------------- |
| `musimo.now-playing-view`              | artwork or visualizer, toggled with V                |
| `musimo.now-playing-size`              | small or large docked stage, toggled with S          |
| `musimo.visualizer-auto`               | on or off: whether the preset changes with the music |
| `musimo.visualizer-auto-pool`          | all or base: which presets the music picks from      |
| `musimo.visualizer-preset`             | the chosen preset's name, walked with `[` and `]`    |
| `musimo.visualizer-behind`             | the preset that was showing before it                |
| `musimo.visualizer-two`                | on or off: two presets at once, toggled with T       |
| `musimo.visualizer-mix`                | the front preset's share while two show, 0.1 to 0.9  |
| `musimo.visualizer-shape`              | the melt shape chosen, or `random`                   |
| `musimo.visualizer-split`              | the shape and seed in use, as `shape:seed`           |
| `musimo.visualizer-pairs`              | the saved pairs, as JSON                             |
| `musimo.visualizer-titles`             | on or off: the song title on a new track             |
| `musimo.now-playing-visualizer-notice` | the one-time notice shown where WebGL 2 is missing   |

A stored preset name the packs do not have starts on the default, `Flexi, martin + geiss - dedicated to the sherwin maxawow`. A saved pair whose presets are gone is dropped.

[Your settings, Visualizer](settings.md#visualizer) shares this state through `useNowPlayingPopout()`, so it and an open stage never disagree.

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
- Presets are split into three piles by how hard they follow the beat. A big hit picks from the loud pile, a quieter stretch from the quiet pile, anything else from the middle. Never the preset already showing.
- With two presets at once, each change swaps one of the two.
- Picking a preset yourself starts the wait again and melts over 2.7 seconds.
- Silence never triggers a change. A preset whose shaders will not compile leaves the last one drawing.

Auto / Hold on the stage is the same setting. `music-moments.test.ts` covers the rules.

### Which presets the music picks from

```text
pool             presets   what is in it
all (default)      468     the 106, plus the other packs' 362 (visualizer-scenes-more.ts)
base               106     the base pack (visualizer-scenes.ts)
```

- Every pile was filled by reading the presets' equations. The base pack was ranked by how strongly its equations listen for the bass attack, then the rest of the low end. The other packs were ranked by counting how often each preset's equations read the bass attack, then the bass, then the mids. Both rankings were cut in thirds.
- The two rankings put 84 of the base pack's 107 in the same pile, about four in five. Neither has been checked by watching the presets draw, so a calm preset can land on a drop from either pool.
- The music starts with all 468. **Presets the music picks from** in Your settings keeps it to the base pack's 106, which is all it picked from before the other packs were added.
- This is only about what the music picks. The preset picker, `[` and `]`, and saved pairs always have every preset.
- Sorting every pack by watching it draw would settle which pile each preset belongs in.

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

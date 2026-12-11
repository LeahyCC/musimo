# Now Playing visualizer

The visualizer draws MilkDrop presets on the [Now Playing](now-playing-popout.md) stage, moving with the library song that plays. It is [butterchurn](https://github.com/jberg/butterchurn), the WebGL 2 port of Winamp's MilkDrop, with every pack of `butterchurn-presets`.

```text
library element -> GainNode -> bus -> speakers
                                  \-> butterchurn -> stage canvas
                                  \-> bass reading -> preset changes with the music (Classic)
                                  \-> newest samples -> beat, hits -> the same (Follow the song)
```

Turn it on with the Visualizer button on the stage, the Art | MilkDrop switch, `V`, or [Your settings](settings.md#visualizer). Artwork is the default.

## How it is wired in

```text
frontend/package.json                        butterchurn 3.0.0-beta.5, butterchurn-presets 3.0.0-beta.4 (exact pins)
features/visualizer/visualizer-presets.ts    every preset's name, pack and short label, and stepping through them
features/visualizer/visualizer-scenes*.ts    which presets suit a quiet, middling or loud moment
features/visualizer/preset-watch.ts          how a preset is scored from its picture, and filed from its scores
features/visualizer/blend-shapes.ts          the shapes a melt follows, still or moving
features/visualizer/visualizer-pairs.ts      the mix of two presets, and saved pairs
features/visualizer/music-moments.ts         Classic: when to change, by how far through the song it is
features/visualizer/song-map.ts              Follow the song: the song's parts, from its waveform
features/visualizer/hearing.ts               Follow the song: five bands, onsets, a hit
features/visualizer/beat-clock.ts            Follow the song: the tempo and the next beat
features/visualizer/song-moments.ts          Follow the song: when to change, from the three above
features/visualizer/picture-motion.ts        the mix, the split and the speed moving with the sound
features/visualizer/visualizer-trace.ts      the recorder for tuning, and trace-replay.ts to play one back
features/visualizer/testing/                 made-up clips with known answers, for the tests
features/player/audio-graph.ts               the one AudioContext, and the bus the library elements feed
features/visualizer/milkdrop-stage.tsx       butterchurn and the presets themselves, loaded lazily
features/now-playing/now-playing-popout.tsx  mounts the stage, keeps what it shows
features/player/media-handlers.ts            routeToAnalyser: each library element into the bus
```

Paths are under `frontend/src/`. `features/visualizer/butterchurn.d.ts` types the parts Musimo calls, since neither package ships types. Both packages are 3.0 betas, pinned exactly.

- butterchurn 3 compiles each preset to WebAssembly, so the Content-Security-Policy carries `script-src 'self' 'wasm-unsafe-eval'` (`backend/main.py`, checked in `tests/test_foundation.py`). Without it every preset fails and butterchurn draws its blank default. The Vite dev server sends no policy, so only a built app shows this.
- Only `milkdrop-stage.tsx` may import butterchurn or the presets. An import anywhere else pulls them into the main bundle and nothing fails, so watch the build output.

## The presets

465 presets from butterchurn's four packs. The base pack comes with the stage. Each of the others is a file of its own, fetched the first time a preset in it is wanted, and all three are fetched three seconds after the stage starts drawing so a later change does not wait.

```text
pack     presets   file                     gzipped
base       105     with the stage (1.1 MB)   233 KB
extra      184     1.3 MB                    234 KB
image      149     1.0 MB + 0.2 MB pictures  316 KB
md1         27     0.3 MB                     52 KB
```

- The MilkDrop 1 pack repeats presets from the other three. A preset is loaded from the first pack that has it, in the order above.
- The image pack's presets draw with pictures, which arrive with the pack (`loadExtraImages`).
- Seven presets are left out of every list (`BROKEN_PRESETS`). The table above does not count them.
  - Four do not draw anywhere. Two stop while their equations compile and two only draw black. One of them, `Flexi + Martin - astral projection`, is in the base pack. They were found on Chromium's software renderer.
  - Three draw black on Direct3D, which is what Chrome and Edge draw with on Windows, and draw on the other renderers tried: `Geiss - Spiral Artifact` (base pack), `beta106i - Burning Form (Seething Mass) - mash0000 - fire paint easter egg internals` and `martin - shifter - armorial bearings of robotopia`. They were found when every preset was [watched on a graphics card](#sorting-by-watching). They are out for everyone, not only on Windows: the app does not ask what draws its pictures.
  - Three more drew black on that watch and are still in the picker.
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

| Key                                    | What it holds                                           |
| -------------------------------------- | ------------------------------------------------------- |
| `musimo.now-playing-view`              | artwork or visualizer, toggled with V                   |
| `musimo.now-playing-size`              | small or large docked stage, toggled with S             |
| `musimo.visualizer-auto`               | on or off: whether the preset changes with the music    |
| `musimo.visualizer-auto-pool`          | all or base: which presets the music picks from         |
| `musimo.visualizer-timing`             | `classic` or `song`: which detector makes the changes   |
| `musimo.visualizer-mix-motion`         | `off`, `pulse` or `sweep`: how the mix moves            |
| `musimo.visualizer-split-motion`       | on or off: whether the split moves                      |
| `musimo.visualizer-speed`              | on or off: whether the presets' clock follows the music |
| `musimo.visualizer-preset`             | the chosen preset's name, walked with `[` and `]`       |
| `musimo.visualizer-behind`             | the preset that was showing before it                   |
| `musimo.visualizer-two`                | on or off: two presets at once, toggled with T          |
| `musimo.visualizer-mix`                | the front preset's share while two show, 0.1 to 0.9     |
| `musimo.visualizer-shape`              | the melt shape chosen, or `random`                      |
| `musimo.visualizer-split`              | the shape and seed in use, as `shape:seed`              |
| `musimo.visualizer-pairs`              | the saved pairs, as JSON                                |
| `musimo.visualizer-titles`             | on or off: the song title on a new track                |
| `musimo.now-playing-visualizer-notice` | the one-time notice shown where WebGL 2 is missing      |

A stored preset name the packs do not have starts on the default, `Flexi, martin + geiss - dedicated to the sherwin maxawow`. A saved pair whose presets are gone is dropped.

[Your settings, Visualizer](settings.md#visualizer) shares this state through `useNowPlayingPopout()`, so it and an open stage never disagree.

## Changing with the music

With Change with the music on (the default), the preset moves by itself. **Change timing** picks which of two detectors decides when. Auto / Hold on the stage switches both off and on.

```text
Classic (default)      how far through the song it is ──► how many kicks to wait
Follow the song        the song's parts and its beat  ──► a change where a part or a phrase starts
```

Classic hears every frame. Follow the song hears only while something uses it (the timing, a moving mix, split or speed, or a trace), so with those off a frame costs what it did before; switched on mid-song it takes a few seconds to find the beat. Whichever is chosen:

- Presets are split into three piles by how hard they follow the beat: quiet, middle and loud. Never the preset already showing. The music starts with every preset that drew when it was watched (see [which presets the music picks from](#which-presets-the-music-picks-from)).
- With two presets at once, each change swaps one of the two.
- Silence never triggers a change. A preset whose shaders will not compile leaves the last one drawing.
- With reduced motion set on the device, Classic is used at its calm pace (a change at most every 8 s, melting over 2.7 s), whatever is chosen, and nothing moves between changes.

### Which presets the music picks from

```text
pool                   presets   how they were put in a pile
all (default)            462     by watching each one draw (visualizer-scenes-watched.ts)
base                     105     a count of the bass words in each preset's equations (visualizer-scenes.ts)
```

- **Presets the music picks from** in Your settings switches between them. It is stored as `all` or `base`, and the setting calls them All of them and The first pack. A stored value other than `base` reads as all.
- The first pack is the base pack, which is all the music picked from before the other packs were added. It keeps the piles it was given in October 2026: a ranking by how often each preset's equations read the bass attack, then the rest of the low end, cut in thirds. Nobody sorted a pile by eye.
- All of them is every preset that drew when it was watched, the base pack included, filed by [watching it draw](#sorting-by-watching). Three drew black and are left out.
- The music starts with all of them. The first pack's piles are a word count too, so there was never a reason to hold the other packs back. Nobody has looked at the watched piles by eye yet. Once someone has, the first pack, its lists and the setting can go.
- This is only about what the music picks. The preset picker, `[` and `]`, and saved pairs always have every preset.

### Sorting by watching

`frontend/scripts/watch-presets.ts` plays one made-up clip through a real Musimo in headless Chromium and watches each preset alone on the stage, with Change with the music off.

```text
drum loop, 120 bpm     a kick every second, a snare half way between, hats
      │
      ▼
each preset, from a fresh page     the app's first preset draws for 3 s, then this one melts in over it
      │                            seek to 17 s, settle, watch 21.5 s to 31.5 s
      │                            every frame shrunk to 64 by 48, three numbers kept
      ▼
moves   how much the picture changes in a second (1 is every pixel going black to white)
kick    how much more it changes in the quarter second after a kick than in the one before
        (0 no more, 1 only after a kick)
```

Each preset is watched twice and the two are averaged. The scores are in `frontend/scripts/preset-scores.json`, one preset a line. `frontend/scripts/write-preset-piles.ts` files each preset from its scores (`pileFor` in `preset-watch.ts`) and writes `visualizer-scenes-watched.ts`:

```text
moves under 0.5                                   soft    it barely moves, whatever the kick does
kick 0.15 or more, and moves x kick 0.4 or more   hard    it moves, and a lot of that lands on the kick
anything else                                     pulse   it moves, and the kick adds little

soft 112     pulse 192     hard 158     in no pile 3 (they drew black)
```

What the numbers are worth. They were measured in December 2026 on an RTX 5090 through Direct3D 11, at 60 frames a second:

- **The kick score follows the kick.** Of 21 presets, 12 scored 0.3 or more. Against the same loop with the kick taken out, all 12 fell, ten of them to 0.1 or less.
- **Two watches of one preset mostly agree.** Movement differs by 4% as a rule and by 22% or more one time in ten. The kick score differs by 0.02 as a rule and by 0.09 or more one time in ten. 27 of 462 presets (6%) would land in a different pile on one watch than on the other, mostly presets that start from a random picture. Moving the lines does not change that.
- **The older piles were close to chance.** Watching puts 41 of the base pack's 104 where the October count had them (39%), and 156 of the other 358 where the December count had them (44%). Three piles agree a third of the time by luck. The "84 of 107" this page used to quote was one word count agreeing with the other.
- **Six presets drew black, and three of them were taken out of the app.** Those three are black only on Direct3D, which is what Chrome and Edge draw with on Windows, and draw on OpenGL, Vulkan and the software renderer the browser tests use: `Geiss - Spiral Artifact`, `beta106i - Burning Form (Seething Mass) - mash0000 - fire paint easter egg internals` and `martin - shifter - armorial bearings of robotopia`. They are in `BROKEN_PRESETS` now, so they are no longer watched and no longer in the score file.
- **The other three are in no pile**, so the music never picks one from the pool of all. They are still in the picker. Two drew black against this loop on every renderer tried: `shifter - dark tides bdrv mix` and `shifter - dark tides bdrv mix 2`. `Zylot - In death there is life (Geiss Layered Mix)` draws one thin line on the others and nothing on Direct3D. `dark tides bdrv mix 2` is in the base pack, so the first pack can still land on it.
- **Three presets flash most of the picture many times a second**: `yin - 315 - Ocean of Light (yo im peakin yo Eo.S.-Phat)`, `raron - a grayish blob - mash0000 - pungent gastric automata cloud fumigation` and `Geiss - Skin Dots Multi-layer 3`. Their movement scores are 10 to 17, where the middle preset scores 1.1. Nothing is done about them yet.

What it does not show:

- It is one clip and one machine. A preset is filed by how it takes a kick, not by how it looks under a pad or a voice.
- Each preset arrives over the app's first preset, because some only rework the picture that is already there and draw black on an empty page. Those keep some of that first picture, as they would keep some of whatever came before them in use.
- Nobody has looked at the piles yet, and they are what the music starts with. The first pack is there for anyone who wants the older piles.

To watch again, and to file again after changing the rule:

```text
MUSIMO_CI_PORT=18791 MUSIMO_CI_TAG=ci-piles docker compose -f compose.ci.yaml -p musimo-ci-piles up -d --build --wait
npm run presets:watch --prefix frontend -- --url http://127.0.0.1:18791 --project musimo-ci-piles
npm run presets:piles --prefix frontend
docker compose -f compose.ci.yaml -p musimo-ci-piles down --volumes
docker image rm musimo:ci-piles
```

- It needs an isolated stack: it copies the clip into that stack's music folder and plays it. It refuses port 8765.
- It starts Chromium with the graphics card switched on (`--enable-gpu --ignore-gpu-blocklist`, and `--use-angle=d3d11` on Windows) and writes the renderer into the score file. Headless Chromium draws on a software renderer otherwise. Sound is muted.
- A watch of every preset takes about 50 minutes with six pages at once. Leave the machine alone while it runs. A preset watched at under 58 frames a second is watched again, up to three times, and the slowest run is written beside its scores. A few heavy presets never reach 58 beside five others: watch those again alone with `--only <a JSON list of names> --workers 1`, which leaves every other score as it was. A unit test fails while any score in the file is from a slow watch.
- `--no-kick` plays the same loop with the kick taken out, `--every 23` watches one preset in 23, `--runs 1` watches each once, and `--frames <folder>` keeps every frame's numbers. With `--every` or `--no-kick` it asks for `--out <file>`, so a partial watch cannot replace the stored scores.
- A preset that draws black or never appears is listed in the score file and in `WATCHED_UNSEEN_PRESETS`, and is in no pile. It is watched again on the next run.
- To take such a preset out of the app, add it to `BROKEN_PRESETS`, delete it from the score file's `black` list (and from `visualizer-scenes.ts` if it is in the base pack), and run `presets:piles`. The unit tests fail until all of those agree.

### Classic

`music-moments.ts` watches the bass on the bus once a frame (four bins of a 1024 sample analyser, about 40 to 190 Hz), keeping a fast average (about half a second) and a slow one (about six seconds). A sharp rise in the bass is a kick.

```text
kicks ──► a beat
where the song is ──► how many beats to wait

start of the song     a big hit only, 2.7 s melt
middle third          every 8 beats, 0.9 s melt
last third            every 4 beats, 0.35 s melt
silence               stay
```

- A big hit is the fast average rising 0.12 above the slow one, and picks from the loud pile. A stretch quieter than usual picks from the quiet pile, anything else from the middle.
- The cut lands on a kick, or after a short wait when none comes.
- Picking a preset yourself starts the wait again and melts over 2.7 seconds.

What it gets wrong, measured on made-up clips (`timing-proof.test.ts`), and why Follow the song exists:

- Two low notes held together ripple in those four bins, and the ripple reads as a kick about three times a second. A pad with no drums changes every second or two through its last third.
- The pace follows the clock, not the music. The same drop got 9 changes a minute the first time and 30 the second, and a fading outro got the most of all.
- It counts beats from the last change, so a change lands on a bar line only by luck.
- Its thresholds are fixed levels after the volume slider, so turning the volume down changes when the picture changes.

`music-moments.test.ts` covers its rules.

### Follow the song

```text
song's waveform ──► map: quiet / build / full, and where the drops are   (song-map.ts, known ahead)
newest samples  ──► five bands ──► onsets ──► tempo and the next beat    (hearing.ts, beat-clock.ts)
                                └─► a hit: the low end back, well above where it was
                         │
        a part starts ──► new picture      (a drop cuts on its hit: loud pile, 0.35 s melt)
        every 8 bars  ──► new picture      (16 in a quiet part and in the outro)
        every 4 bars  ──► new split        (full parts, two presets held; nothing loads, so it is instant)
        a build       ──► nothing: the picture holds through the run-up to a drop
        no beat       ──► a new picture every 22 to 28 s, slowly, on a phrase when one starts
```

**The map.** `song-map.ts` reads the 800 point waveform the seek bar already fetched (`player/waveform/{trackId}`). Each point's bass, mids and highs are measured against that band's average over the song, so "full" is a share of the song's own usual level.

- A **boundary** is where the next 8 s differ enough from the last 8 s.
- A part is **quiet** when its fullness is under 0.7 of the song's average, or its bass alone is. A breakdown keeps its vocal and its chords; what it has lost is the low end.
- A **drop** is a boundary where the bass comes in.
- A **build** is the run-up to a drop, where the picture holds: the climb in level where there is one, and otherwise the last 16 s. Many builds do not get louder (the bass is pulled out and a riser sits over the top), so every drop gets one.
- The **outro** is a fade to the end, a quiet last part, or a last part the song falls into that is no more than 90 s and a third of the song. A dance track's outro keeps its beat, so it is paced like a quiet part and gets no new splits.

The bar heights are not used for fullness: they are stretched to the song's own range, and a pad's swells looked like sections. A point is 0.3 s of a four minute song and 4.5 s of an hour long mix, so a boundary is "about here". No bands (an old server) or a song under 30 s means no map, and the detector goes by ear alone.

**Hearing.** A second analyser on the bus hands over the newest samples each frame, a third of a second of them, so a slow frame misses none. `hearing.ts` splits them into five bands and adds up each band's power over every 512 samples (about 11 ms). An onset is a band rising above each of its last three hops, which a drum does and a rippling held note does not. Everything is in decibels against the sound's own recent level, so the volume slider does not move anything until the sound is near silence.

**A hit** is a low onset that lands 6 dB above the hardest the low end has hit in the last few seconds. It compares peaks with peaks, so it is known on the kick itself. A drop is cut on its hit when it has one. A mapped drop with no hit (in drum and bass the kick is as hard in the build, and the low end fills in under it) is still cut hard, on the first beat after it was due, as long as the sound has drums in it.

**The beat.** `beat-clock.ts` compares eight seconds of onsets with themselves to find the beat's length (60 to 200 a minute), then fits a grid to them. Where half and double fit, it firmly prefers the one nearer 120, counts a repeat at two beats for nearly as much as one at one beat, and leaves a tempo it holds only for one that fits clearly better. Half or double would still count bars, at another pace; moving between them is what loses the count. Beats are predicted, so a change is asked for before its beat by as long as a preset usually takes to appear (the last nine loads, `data-cut-ms`), less the time the sound takes to reach the speakers. A beat is only counted on after it has held for 8 s, and needs about one onset a second to exist at all.

**Checked on real songs.** The made-up clips are too clean, and three rules that passed on them failed on the first real song (Zedd's Spectrum, Deniz Koyu Remix, read from the file and run offline; nothing was played):

```text
the made-up clip                          the real song
silence under the build, then the drop    the build's low end peaks 9 dB under the drop's
an onset on every beat                    an onset on every other beat; one beat apart repeats 0.0 to 0.4
the level climbs through the build        the level stays flat; the bass is pulled out
the outro fades to nothing                the outro keeps its beat for a minute
```

With those four fixed, on that song: the tempo holds at 128 from the first bar to the last, both drops are cut hard within 25 ms of their first kick with no other hit heard in six and a half minutes, both builds hold, and the outro slows down. It makes 19 pictures where Classic makes 146. Five other songs it was not tuned on (pop, drum and bass, an acoustic version, Aphex Twin, a live Doors medley) give maps that match what the waveform shows and 6 to 22 pictures a song, against 42 to 150. That is six songs. Whether it feels right is still someone watching.

**What it cannot know.** Nothing in the sound says reliably which beat is the first of a bar. Bars are counted from the first sound of the song, and again from each part's start and each hit, since that is where phrases start. Between those the beat is right and the bar may be a beat or two off. A stored beat and downbeat grid for the whole song would fix this (see [not built yet](#not-built-yet)).

- With no map, a hit still cuts hard, at most every 8 s, and busy sound counts as a full part. A drop that falls on a bar line where a change was already due gets that change.
- A change by hand is waited out for 8 s.
- No two changes of any kind land within a second of each other.

`song-map.test.ts`, `hearing.test.ts`, `beat-clock.test.ts` and `song-moments.test.ts` cover the parts. `timing-proof.test.ts` runs both detectors over the same made-up clips and holds Follow the song to its numbers: paced changes within 50 ms of a bar line on a drum loop, a hard pick within a beat of each drop, no change faster than 8 s in a fading outro, a pad changed at least every 30 s and at most every 15, the same changes at any volume and at 30, 60 or 144 frames a second.

### Not built yet

- **A stored beat and downbeat grid.** Beat This! already runs in the audio worker (`worker/audio_worker/beat.py`) and finds every beat, but only the tempo is kept (`tempo_bpm`). Keeping the beat times and which of them start a bar would let changes land on true bar lines from the first second, with no warm-up and no guessing. It needs a column or table for the grid (a few hundred numbers a song), the worker result and lease contract to carry it, a route that gives one song's grid to the player, and a fallback to the live beat for songs that have not been analysed.
- **One song's tempo for the player.** No route gives the playing song's `tempo_bpm` (only the analysis page's lists do), so the live beat cannot be seeded from it. It would settle the half or double choice sooner.
- **Looking at the watched piles.** They are built (see [sorting by watching](#sorting-by-watching)) and the music starts with them, but nobody has checked by eye that the calm pile looks calm and the loud pile loud. Once someone has, the first pack and the older lists can go.
- **Watching against more than a drum loop.** One clip says how a preset takes a kick. It does not say how it looks under a pad or a voice, where nothing hits.
- **Which beat starts a bar, by ear.** Kicks tend to fall on beats one and three. Counting where the low end lands could correct a count that is one beat off, though not one that is two off.

## Moving between changes

Three settings, each off to begin with, move the picture with the sound between changes (`picture-motion.ts`). None runs with reduced motion.

```text
Mix moves      Pulse   the line between two presets is pushed on the beat and eases back
               Sweep   it drifts across and back over eight bars
Split moves            the shape the two meet along turns or slides, a bar at a time
Speed follows the music   every preset's own clock runs at 0.75 to 1.25 of its usual speed
```

- **Pulse** needs a beat that Follow the song has found and trusts. It is on every beat up to about 117 a minute and every other beat when faster, and two pulses are never closer than 0.49 s, so it stays at two a second or under (three is where flashing becomes a risk). Each pulse moves the mix by 0.12 with a 50 ms ramp.
- **In a build**, with Mix moves on and Follow the song choosing, the mix closes in on the chosen preset until the drop.
- **Split moves** applies to seven shapes: the clock's hand goes round once a bar, the rings step outward once a bar, blinds, columns, the spiral and waves slide once in two, and a wipe turns once in eight. The other eight stay still. With a new shape each time, which picks from the seven soft shapes, the wipe, spiral, rings and waves move and the circle, diamond and clouds do not. Without a beat, a bar is taken as 8 s. A saved pair keeps the split as it is first drawn.
- **Speed** follows how busy the sound is (onsets a second), not the tempo, which reads half or double too often to trust. butterchurn takes the frame time it is given in place of its own (`render({ elapsedTime })`), so a shorter one slows everything a preset does, including how fast it reacts to the bass. Melts run on the same clock, so their lengths are corrected to stay as long as they were asked to be.

## Recording a trace

For tuning the timing. The command palette's **Record a visualizer trace** starts it, and a note on the stage says it is on. While it records, `M` on the stage marks "it should change here" (and does not mute). **Stop and save the visualizer trace** downloads one JSON file with a trace per song played.

A trace holds what the visualizer heard (five band levels about 90 times a second, and Classic's bass reading every frame), every change made and how long each preset took to appear, the marks, and the song's waveform. `trace-replay.ts` plays one back through either detector and scores the result against the marks: the share of marks with a change within one beat, and the changes a minute that are near no mark.

```text
MUSIMO_TRACES=<folder of trace files> npm run test --prefix frontend -- trace-replay --silent=false
```

A trace holds no audio, but it is made from the song. Keep traces of your own library out of the repository.

## The command palette

Ctrl+K offers Toggle visualizer, Next and Previous visualizer preset, Fullscreen visualizer, and Record a visualizer trace. Each opens `/now-playing` first if needed and calls the stage's own functions. They are hidden without WebGL 2 or with no library song loaded.

## Where it can draw

The stage checks butterchurn's `isSupported()` (WebGL 2 and Web Audio) when it mounts. If it fails, the stage shows the artwork and says so once. There is no other fallback. Headless Chromium has WebGL 2, so the drawing tests run in CI.

## The audio graph

`audio-graph.ts` owns the one `AudioContext`. Each library element's source goes through its own gain node into a bus, and the bus goes to the speakers. butterchurn listens to the bus, so it hears whichever element plays, at the level you hear.

```text
each library element:  source -> GainNode -> bus -> speakers
                                               \-> butterchurn's analysers
                                               \-> analyser (Classic's bass reading)
                                               \-> ear (the newest samples, for Follow the song)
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

The drawing buffer is the canvas's CSS size times `devicePixelRatio`, with no cap. A Large stage or full screen on a high-DPI screen is a lot of pixels. On a low-end machine, read `data-frame-ms` on `canvas.stage-visualizer` (the average `render()` time over 30 frames, with any moving mix and split) before trusting it. `data-preset` names the preset that actually loaded.

The canvas also says what the detectors are doing, for the tests and for anyone inspecting the page:

| Attribute        | What it holds                                                                               |
| ---------------- | ------------------------------------------------------------------------------------------- |
| `data-listen-ms` | the average time a frame spends hearing and deciding, apart from drawing                    |
| `data-timing`    | `classic` or `song`: the detector making the changes                                        |
| `data-part`      | `quiet`, `build` or `full`: the part Follow the song thinks is playing, while it is hearing |
| `data-tempo`     | beats a minute, while it is hearing and there is a steady beat                              |
| `data-cut-ms`    | how long the last preset the music asked for took to appear                                 |

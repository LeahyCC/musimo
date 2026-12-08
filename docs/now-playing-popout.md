# Now Playing

Now Playing is the page for the library song that is playing: a big stage with the cover or the [visualizer](visualizer.md), every player control, and a panel of tabs. The stage can go full screen or pop out into a floating window.

## Layout

```text
desktop (Classic, Small stage)              phone (under 768px)
+--------------------+-----------------+   +------------------+
|                    | Up next | Lyrics|   |     stage        |
|      stage         | About | History |   +------------------+
|      (square)      |-----------------|   | title, artist    |
|                    | Playing from .. |   | like, add        |
+--------------------+ next track      |   | seek             |
| title, artist      | next track      |   | transport        |
| like, add          |  ... scrolls    |   +------------------+
| seek               |  inside itself  |   | tabs             |
| transport, volume  |                 |   |  list            |
+--------------------+-----------------+   +------------------+
```

The page fits the window's height, so nothing starts below the fold. The stage takes the room left above the controls, so a short window shrinks the square rather than pushing the controls down.

Under the stage, in order: the title, the artist and album as links, the format chips (FLAC, 44.1 kHz, 1,012 kbps, year), Like and Add to playlist, the [waveform seek bar](player.md#waveform-seek-bar), the transport, then Sleep, More like this, mute, volume and Close. Close empties the player.

The panel has four tabs: **Up next**, **Lyrics**, **About** and **History**. Each scrolls inside itself, so a long queue never moves the page. The chosen tab is remembered as `musimo.now-playing-tab`. With nothing stored, Classic opens on Up next and the Listening room on Lyrics.

- **Up next** lists what follows the playing song, how many songs the queue holds and "Playing from" its source. It is where the queue is edited: see [Editing the queue](player.md#editing-the-queue).
- **Lyrics:** see [Lyrics](#lyrics).
- **About** and **History:** see [About this track](player.md#about-this-track) and [Play history](player.md#play-history).

The tabs follow the ARIA tabs pattern (`TabList` in `frontend/src/ui/tabs.tsx`): arrows, Home and End move between tabs.

**More like this** sets the playing song as Octive's reference and opens `/music-bot`. It sends nothing; you ask.

### Two layouts

The page follows the layout chosen in Settings, Yours (`musimo.layout`). Both have every control; they place them differently. The prototypes are `Musimo A.dc.html` (Classic) and `Musimo B.dc.html` (Listening room) in `docs/design/ui-refactor/`.

```text
Classic                                        Listening room
+------------------+  +--------------------+   +-------------------------------------------+
| [~][⧉][▭][⤢]     |  | Up next Lyrics ... |   | +-------------+  (Lyrics) Up next About   |
|                  |  |--------------------|   | |             |                           |
|     artwork      |  | Playing from ..    |   | |   artwork   |   line already sung       |
|     (≤520px)     |  | [art] next track   |   | |             |   THE CURRENT LINE        |
| album art · V .. |  | [art] next track   |   | |(Art|MilkDrop) name  ‹ › AUTO ⧉ ▭ ⤢|     |
+------------------+  |                    |   | +-------------+                           |
Title       [♥][+]    |                    |   | Title                    chips (♥)(+)(✦) |
Artist · Album        |                    |   | ▂▅▇▅▃▂▅▇▆▃▂▅▇▅▃▂▅▇▆▃▂▅▇▅▃▂▅▇▆▃▂▅▇▅▃▂▅▇  |
[FLAC][44.1 kHz]..    |                    |   | ☾        ⤮  ⏮  ( ▶ )  ⏭  ↻     🔈── ✕ |
▂▅▇▅▃▂▅▇▆▃▂▅▇▅▃       |                    |   +-------------------------------------------+
⤮    ⏮  (▶)  ⏭    ↻   |                    |     one card, tinted from the cover
☾ Sleep ✦ More  🔈─ ✕ +--------------------+
```

- **Classic.** The stage is up to 520px. Its top right holds Visualizer, pop out, stage size and full screen. Over the artwork a hint says `album art · V for visualizer`. Over the visualizer it becomes the preset bar. The panel has underline tabs.
- **Listening room.** One card tinted by the cover. The art (up to 440px) and the tabs share the top row. The tabs are pills, Lyrics first, with large lyrics. One pill along the bottom of the art holds Art | MilkDrop, the preset controls, pop out, stage size and full screen. Sleep sits left of the transport; mute, volume and Close sit right.

### Phone

Under 768px Now Playing is a screen of its own. The top bar, tab bar and mini player stand down. A chevron closes the page and a "Playing from" line links the album. One column scrolls: the stage, the controls, then the tabs. Volume is left to the device's buttons.

On a touch screen the stage's controls are one block along the bottom of the picture. While music plays it fades 4 seconds after the last tap. A tap on the picture brings it back. Where the browser cannot fullscreen a canvas (iOS), full screen fixes the stage to the viewport with an X to leave.

### The footer and status lines

The footer player is hidden while a library song is on this page, at every width, since the page has all its controls. While a catalog preview plays, the page says "A preview is playing." and the footer stays.

The page repeats the footer's status line only for errors and confirmations, such as a song that will not play.

While the stage is popped out, its slot shows the dimmed artwork with Bring back, and the controls stay on the page.

## Stage size

The docked stage has two sizes. Small is the default.

```text
Small (default)                            Large
+--------------------+-----------------+   +------------------------------------+
|      artwork       | Up next | Lyrics|   |   artwork, letterboxed             |
|      (square)      |-----------------|   |   (visualizer fills it)            |
+--------------------+ scrolls inside  |   +------------------------------------+
| title, controls    |                 |   | title, controls, seek, transport   |
+--------------------+-----------------+   +------------------------------------+
                                             page scrolls
                                           +------------------------------------+
                                           | tabs, scroll inside themselves     |
                                           +------------------------------------+
```

- **Large** takes the page's width and the window's height, with the controls under it and the tabs below those. Artwork is letterboxed, never cropped.
- **Switch** with the button beside full screen, or `S`. The choice is `musimo.now-playing-size`. [Your settings](settings.md#visualizer) has the same choice.
- Switching does not restart the visualizer or move the focus.
- Full screen, the popout and a phone have one size. There the button is not drawn and `S` does nothing. The choice is kept for the desktop.

## Lyrics

The Lyrics tab shows the song's lyrics from `GET /api/player/lyrics/{id}`.

```text
+-------------------------------------------+
| Earlier 0.5 s   +1.0 s   Later 0.5 s   [] |  <- timing, open the large view
|                                           |
|   line that has passed        (dim)       |
|   line that has passed        (dim)       |
|                                           |
|   > the current line          (bright)    |  <- about a third from the top
|   next line                   (dim)       |
+-------------------------------------------+
```

- **Synced.** The current line is bright and stays about a third of the way down. Scrolling by hand pauses the follow for four seconds. Every line is a button: choose one to seek there. Reduced motion jumps instead of scrolling.
- **Timing.** Earlier and Later shift every line by 0.5 s. The offset is kept per song in `musimo.lyrics-offset` (up to 200 songs).
- **Not timed.** Plain text under a "Not timed" note, with no highlight or seeking.
- **No lyrics.** "No lyrics found for this track." with Search again. A failed request says "Lyrics could not be loaded."

### The lyrics view

The Large type button, or `L`, opens a view that takes over the content area.

```text
desktop                                          phone
+-----------------------------------------+      +------------------+
|            Earlier  +0.0 s  Later       |      | Earlier  Later   |
|                                         |      |                  |
|        a line that has passed  (dim)    |      |   line (dim)     |
|      > the current line     (bright)    |      | > current line   |
|        next line               (dim)    |      |   next line      |
|                                         |      |                  |
| [cover] Title  |<  (>)  >|  0:12 ==== X |      | [c] Title |< > X |
|         Artist                          |      |   0:12 ======    |
+-----------------------------------------+      +------------------+
                                                 |  bottom bar      |
                                                 +------------------+
```

Everything the tab does still works. `L`, Escape or the close button closes it, and focus returns to Large type. `Q` closes it and opens Up next. `L` does nothing in full screen. The view ends with the song and is not remembered.

On a phone the tab's lines sit in a box up to 60% of the screen height, so they can scroll and follow.

## The stage

The stage shows the cover or the visualizer. Artwork is the default. A sharp copy of the cover sits over a blurred fill, so nothing is cropped.

- **Switch** with the Visualizer button (Classic), the Art | MilkDrop switch (Listening room) or `V`. The choice is `musimo.now-playing-view`.
- **Presets.** While the visualizer shows, the preset bar or pill holds the preset select, previous and next, and Auto / Hold (the same setting as Change with the music). `[` and `]` walk the presets. See [the visualizer](visualizer.md).
- **Two at once.** The layers button beside Auto / Hold, or `T`, shows two presets together. While two show, the bar adds New split (the dice, or `R`) and a bookmark that saves or forgets the pair, and Classic's bar names the preset behind (`· over Charisma`). On the small stage that caption gives way to the buttons. See [two presets at once](visualizer.md#two-presets-at-once).
- **Idle.** The bars fade after two and a half seconds without movement while music plays, and hovering the stage brings them back. They stay while paused.
- **Without WebGL 2** the stage shows the artwork and says so once per browser.
- The visualizer stops drawing while the tab is hidden, the stage is off screen, or playback has been paused for 10 seconds. See [When it draws](visualizer.md#when-it-draws).

Full screen and the popout add the player's controls along the bottom of the picture. Docked, the page's own controls hold them.

## Backdrop and track changes

- **Wash.** A soft colour from the cover sits behind the page. It is mixed into the theme's canvas only as far as every text colour keeps WCAG AA (4.5:1). If no mix passes, there is no wash. The rule is `washFor` in `frontend/src/features/now-playing/wash.ts`.
- **Glow.** A stronger ring of the cover's colour around the stage, drawn only where no text sits.
- **Cross-fade.** On a song change the artwork, wash and glow cross-fade over about 300 ms (`FADE_MS` in `frontend/src/lib/use-leaving.ts`). Under reduced motion it is a cut. The visualizer does not cross-fade.
- **Right-click** the docked stage for Go to album, Go to artist, Add to playlist and Full screen. The Menu key and Shift+F10 open it too.

A colour that cannot be read (a grey cover, a cover that fails to load) means no wash or glow, never an error.

## Full screen

The ⤢ button, a double-click on the stage, or F with the stage focused. Esc leaves.

## Popout

The ⧉ button opens the stage in a Document Picture-in-Picture window: 420 by 420 to start, resizable, always on top. Music keeps playing in the tab however it closes. Moving around the app keeps it open; closing or reloading the tab closes it.

- The visualizer follows the stage there and keeps its preset.
- A popout cannot go full screen. Its ⤢ closes it, brings the tab forward and puts the docked stage into full screen. If the browser refuses, a notice says to press F.
- Only Chrome and Edge on desktop have the API. Elsewhere the button is not shown.

## Keyboard

Two sets. The page's keys work anywhere on Now Playing. The stage's keys work in the popout, and in the tab while the stage is full screen or focused.

**The page.** `?` opens a cheat sheet of these keys.

| Key       | Action                                               |
| --------- | ---------------------------------------------------- |
| Space     | play or pause (the player's own key)                 |
| ← →       | seek back or forward five seconds                    |
| Shift+← → | previous, next track                                 |
| ↑ ↓       | volume up or down                                    |
| M         | mute                                                 |
| L         | Lyrics tab; on it, large view. See [Lyrics](#lyrics) |
| Q         | Up next tab                                          |
| S         | small or large stage. See [Stage size](#stage-size)  |
| ?         | the cheat sheet                                      |

They do nothing while a text field, select or slider has focus, a modifier is held, or a dialog is open. A focused tab list, menu or scrolling list keeps its own arrow keys. While the stage has the keys, it handles the arrows and M, so nothing happens twice.

**The stage.**

| Key   | Action                                                            |
| ----- | ----------------------------------------------------------------- |
| Space | play or pause (popout; the tab already handles it)                |
| ← →   | seek back or forward five seconds                                 |
| ↑ ↓   | volume up or down                                                 |
| M     | mute                                                              |
| F     | full screen (from the popout: back to the tab, full screen there) |
| Esc   | popout: close it. Tab: leave full screen                          |
| N, P  | next, previous track                                              |
| V     | artwork or visualizer, where WebGL 2 is available                 |
| [ ]   | previous, next visualizer preset                                  |
| T     | two visualizer presets at once, or one                            |
| R     | a new split between two presets                                   |

## Edges

- The footer is hidden here because the page has every footer control. A control added to the footer must be added here in the same change.
- The page height is `100dvh` less the top bar and `--page-pad`, and it takes back `main`'s bottom padding for the footer with a negative margin. If that padding changes, change both.
- Now Playing is for library songs only. A preview has no stage.

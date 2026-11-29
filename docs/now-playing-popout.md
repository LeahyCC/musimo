# Now Playing popout

Now Playing is a stage that can go full screen in the tab or pop out into a floating window above other applications, keeping the artwork and playback controls in reach wherever it sits. In the tab it sits beside the track's controls and a tabbed panel of Up next and Lyrics, in one of two sizes: Small, beside the panel, or Large, a theater layout that takes the page's width. The stage is a shell: it shows the artwork, or the [visualizer](visualizer.md) where the browser has WebGL 2 and it has been switched on, and the two swap without the shell caring. The stage and like button exist only for library tracks.

## Two layouts

The page follows the layout chosen in Settings › Yours (`musimo.layout`, see [the UI refactor plan](history/ui-refactor-plan.md)). Both have every control below; they place them differently. The prototypes are `design/ui-refactor/Musimo A.dc.html` (Classic) and `Musimo B.dc.html` (Listening room).

```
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

**Classic.** The stage is up to 520px. Its top right holds the Visualizer button (an icon, pressed while the visualizer shows), pop out, the stage size button and full screen. Over the artwork a mono hint along the bottom says `album art · V for visualizer`; over the visualizer the hint becomes the preset bar: the preset's name (the preset select itself), `· changes with the music` or `· held`, an Auto / Hold button and previous and next preset. Under the stage: the title, the artist and album as links, the format chips, like and Add to playlist as two square buttons, the waveform seek bar, the transport (shuffle and repeat at its ends, a 60px play disc in the middle), and a row with Sleep, More like this, mute, volume and close. The panel is a sunken box with underline tabs, Up next first. These are `ClassicControls` in `now-playing-controls.tsx` and `ClassicNowPlaying` in `now-playing-page.tsx`.

**Listening room.** One card, tinted by the same cover wash the Classic page uses (`NowPlayingWash` with `place="card"`, a radial wash from the art's corner into the canvas), so every text colour on it keeps the contrast `washFor` guarantees. The art and the tabs share the top row: the art is up to 440px (less on a short window, so a laptop screen holds the whole card) and the tabs are laid over the row beside it, as tall as the art, scrolling inside. The tabs are a pill group, Lyrics first, and the lyrics are large with the current line a size up. One pill along the bottom of the art holds an Art | MilkDrop switch (real radios, so the arrow keys move between them), the album and year over the artwork or the preset select over the visualizer, previous and next preset and Auto / Hold while it is MilkDrop, then pop out, stage size and full screen. Under the row: a large title, the artist and album, the chips (mono, on a soft fill), round like, Add to playlist and More like this, a wide waveform, and the transport centred with a 64px play disc. The prototype has no place for the sleep timer, volume and close, so they sit at the two ends of the transport row (sleep left, mute, volume and close right). The play disc is the text colour with the canvas colour on it, not `on-media`: that is the prototype's white disc in a dark theme, and stays visible on a light theme's card. These are `RoomControls` and `RoomNowPlaying`.

**Phone (both).** One column that scrolls: the stage, the controls, then the tabs. On a touch screen the stage's own controls are one block along the bottom of the picture: Art or MilkDrop, the preset name (a button that opens a sheet of presets, closed with its X, the dimmed picture, or a row), previous and next preset, Auto or Hold, and full screen. While music plays the block fades after 4 seconds without a tap (`TOUCH_IDLE_MS`); a tap on the picture brings it back or puts it away, a tap on one of its controls keeps it up another 4 seconds, and it stays while the preset sheet is open or the music is paused. A phone whose browser cannot fullscreen a canvas (`requestFullscreen` rejected, which is iOS) still fills the viewport: the stage is fixed to the screen, with an X to leave, and Escape leaves too. In the Listening room the sleep timer, volume and close drop under the transport.

**Listening room, small.** The tabs are clipped to the art, so the room the lyrics leave under the last line scrolls inside the panel. A large stage's tabs are at most 560px and only as tall as what they hold, so a short tab does not leave an empty scroll under the controls.

**More like this** sets the playing track as Octive's reference (the same reference a chat result row sets) and opens `/music-bot`. It does not send anything: asking runs the model, so that is left to the person.

**Format chips** come from `GET /api/player/song/{id}` (the same read as the About tab): format, sample rate, bitrate and year, each only where the file has one (`formatChips` in `track-info.ts`). The list is named with the one-line summary ("FLAC, 44.1 kHz, 1,012 kbps"), so a screen reader reads it as one line.

**The footer.** Both layouts run inside the shell the layout card draws. The footer player's own check (`onStage` in `player.tsx`) hides it on this page whichever layout is on; the Listening room shell's dock is that card's to hide.

## Layout

This is Classic at the Small size, the default; see [Stage size](#stage-size) for Large and [Two layouts](#two-layouts) for the Listening room. Two columns under the top bar that together fit the window's height, so nothing on the page starts below the fold. The artwork and the controls are on the left, one tabbed panel on the right.

```
desktop                                    phone (under 768px)

+--------------------+-----------------+   +------------------+
|                    | Up next | Lyrics|   |     artwork      |
|      artwork       |-----------------|   +------------------+
|      (square)      | Playing from .. |   | title, artist    |
|                    | next track      |   | like, add        |
+--------------------+ next track      |   | seek             |
| title, artist      | next track      |   | transport, vol.  |
| like, add          |  ... scrolls    |   +------------------+
| seek               |  inside itself  |   | Up next | Lyrics |
| transport, volume  |                 |   |  list            |
+--------------------+-----------------+   +------------------+
```

**Left column.** The square stage takes the height the column has left above its controls: as wide as the column, or as tall as that room, whichever is smaller, so a short window shrinks the square instead of pushing the controls down. Under it, in this order: the title (drawn here and nowhere else while the stage is docked; two lines, then an ellipsis), the artist and album as links, the format chips, the like button and Add to playlist, the seek bar, the transport row (shuffle, previous, play or pause, next, repeat), and a row with the sleep timer, More like this, mute, volume and the close button. Close empties the player, as the footer's does, and the page then says "Nothing playing yet." These are `ClassicControls` in `now-playing-controls.tsx`. The docked stage keeps only its buttons and the preset bar; the same transport is drawn over the picture only in full screen and in the popout window, which have nothing else to hold it.

**Right column.** One panel with two tabs, Up next and Lyrics, that fills the column's height. Each tab scrolls inside itself with `overscroll-contain`, so a long queue never moves the page; on Lyrics it is the lines that scroll, under the timing controls. Up next lists what comes after the playing track, so the playing track is not its first row, and a row still plays from its own place in the whole queue. Above the rows it says how many tracks the queue holds and, when the player knows where the queue came from, "Playing from" and its name: an album, an artist, a playlist or a tracks search. A queue restored after a refresh has no known source, so it says nothing. The player keeps only an id for the source, so the name comes from the same cached reads the library pages make. The chosen tab is remembered in the browser as `musimo.now-playing-tab` (`up-next`, `lyrics`, `about` or `history`), shared by both layouts; with nothing stored, Classic opens on Up next and the Listening room on Lyrics. Each row of Up next and History shows the cover beside the title. In Up next the move up and move down buttons stay in the tab order but only show while the row is hovered or focused with a fine pointer (always on a touch screen), since a mouse drags the grip.

The tabs follow the ARIA tabs pattern (`TabList` in `ui/tabs.tsx`): `role="tablist"`, `role="tab"` with `aria-selected`, only the chosen tab in the tab order, and the left and right arrows (and Home and End) move between tabs and choose as they go. Both panels stay in the document, so each tab's `aria-controls` names something that exists, and the one not chosen is `hidden`.

## Stage size

The docked stage has two sizes, Small and Large. Small is the layout above and the default. Large is a theater layout: the stage takes the full content width and as much height as the window gives, the title and the control row sit under it, and the tab panel moves below that, so the page scrolls to reach the tabs.

```
Small (default)                            Large

+--------------------+-----------------+   +------------------------------------+
|      artwork       | Up next | Lyrics|   |                                    |
|      (square)      |-----------------|   |   artwork, letterboxed             |
+--------------------+ scrolls inside  |   |   (visualizer fills it)            |
| title, controls    |                 |   |                                    |
+--------------------+-----------------+   +------------------------------------+
                                           | title, controls, seek, transport   |
                                           +------------------------------------+
                                             page scrolls
                                           +------------------------------------+
                                           | Up next | Lyrics                   |
                                           |  list, scrolls inside itself       |
                                           +------------------------------------+
```

**Large.** The stage and the controls share one window's height (`100dvh` less the top bar and `--page-pad`, and at least 520px), so the stage is the container less the controls: its width and the height they leave, not a square. Artwork is letterboxed by the same layers as ever, a sharp copy over a blurred fill, so nothing is cropped; the visualizer canvas fills the box, as it already does in full screen. The panel gets a window's height of its own (at least 420px), and each tab still scrolls inside itself. Only classes change between the two, so the stage is not remounted: the visualizer keeps running through the switch, and focus stays where it was.

**In the Listening room** Large takes the card's width and `clamp(320px, 62dvh, 760px)` of height, letterboxed the same way, with the controls under it and the tabs under those. The tabs are at most 560px, and shorter when the tab has less to show.

**Switching.** A button beside full screen (the top right in Classic, the pill in the Listening room), named for where it goes ("Large stage" from Small, "Small stage" from Large), or `S` while the page has focus and no field does (`usePageShortcuts`; it works with the stage focused too, since the stage has no `S` of its own). The choice is remembered in the browser as `musimo.now-playing-size` (`small` or `large`), and Your settings has the same choice under Visualizer, reading and writing the provider's state (see [settings](settings.md#visualizer)).

**What it does not touch.** Full screen and the popout are one size, so the button is not drawn in either, and `S` does nothing in full screen. A phone (under 768px) has one size too: the button is not drawn, `S` does nothing, and the layout is the phone layout below whatever was chosen. The choice is kept there, not applied, so it is still Large on the desktop the same browser opens next.

## Lyrics

The Lyrics tab is `LyricsPanel` in `frontend/src/features/now-playing/lyrics.tsx`, keyed by track so each track starts fresh. The lines come from `GET /api/player/lyrics/{id}`; each line's `start` is in milliseconds and the item's `synced` flag says whether they are timed.

```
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

**Synced.** The current line is the last one whose start has passed, taken from the player's position. It is bright with `aria-current="true"`; the rest are dim. The list keeps that line about a third of the way down its box. A wheel, touch drag, scrollbar drag or scrolling key stops the following for four seconds, then it moves back to the current line. Choosing a line ends the pause at once. Under `prefers-reduced-motion` the list jumps instead of scrolling smoothly, and the first placement when the tab opens is always a jump. Every line is a button, so it can be reached with the keyboard, and its accessible name is its text (an empty line is announced as an instrumental break and its time). Choosing it calls the player's `seek` with the line's start.

**Timing.** Earlier and Later move every line by 0.5 s a press, and the current offset is shown between them (`+1.5 s`; a positive offset shows lines later). It is kept per track in the browser as one JSON map, track id to seconds, under `musimo.lyrics-offset`. The map holds at most 200 tracks: the newest write goes last and the oldest entries are dropped first, and an offset of zero is not stored. Seeking by a line uses the offset too, so the line you pick is the line that lights up.

**Large type, the lyrics view.** The Large type button at the top right of the panel, or `L`, opens a view that takes over the page's content area (under the top bar, beside the sidebar; above the bottom bar on a phone). The panel's own text is never enlarged any more, since the panel is half the window.

```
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

The lines are centred in a column up to 1200px wide, at `clamp(1.75rem, 3.2vw, 3rem)`. A strip along the bottom holds the cover thumbnail, title and artist, previous, play or pause and next, the seek bar with both times, and a close button. The timing nudge (or "Not timed") sits above the lines. The cover-tinted wash of the page stays behind it, and the page's two columns are kept laid out but `invisible`, so the scroll position is as it was on return and nothing under the view takes focus or a click. The view is `role="dialog"` with the name "Lyrics view", drawn in the body and fixed over the content area (`LyricsView` in `lyrics.tsx`, opened by `LyricsPanel` when `large` is on).

Everything the panel does still works: the current line follows and scrolls, a click on a line seeks, a wheel, touch, scrollbar or key scroll holds the list for four seconds, the nudge is reachable and reduced motion jumps. Untimed lyrics get the same view without following. The lines box takes focus when the view opens, so the arrow keys scroll it.

`L` opens it, from any tab (from Up next it also switches to Lyrics), and closes it again. Escape and the close button close it too, and focus goes back to the Large type button. Escape does not close it while a dialog is open (the cheat sheet) or a text field has focus. `Q` closes it and goes to Up next. `L` does nothing while the stage is full screen, which already has the whole screen. The rest of the page's keys still work with the view open: Space, the arrows, M, `?`. The state (`lyricsView`) belongs to `NowPlayingPage`, which hides its columns under the view; it is not remembered, and it ends with the track. Where the view is open, the tab draws no lines of its own, so only one list follows the clock.

**Not timed.** Lyrics with no times, or a synced flag with no times in it, are plain text under a small "Not timed" note, with no highlight, no timing controls and no seeking.

**No lyrics.** The panel says "No lyrics found for this track." with a **Search again** button that asks the server again. A failed request says "Lyrics could not be loaded." with the same button.

**Ticking.** The player's position changes several times a second. The lyrics panel is memoised on its own props and only the list of lines reads the position, and each line is memoised on its own highlight, so a tick redraws no more than the two lines that change. The lyrics view keeps to that: the view itself, the timing controls and the cover and title do not call `usePlayer`, so a tick redraws only the list (`SyncedLines`) and the two small pieces of the strip that read the player, the seek bar with its times (`StripSeek`) and the three transport buttons (`StripTransport`, which needs `playing` and so cannot be cut off from the clock). The player context itself still carries the position, so every consumer redraws with it; moving the position out of that context is left for later.

**Phone.** In the tab the lines sit in a box of their own (up to 60% of the screen height) so the list has something to scroll and follow, even though the page scrolls for the rest. The view is the same view: the strip's seek bar drops to a second row, and the view stops above the bottom bar.

**Fitting the window.** The page is `100dvh` less the top bar and `--page-pad` tall (`main`'s top padding of 36px, or 48px from 1500px, plus 24px at the bottom). `main` also pads its bottom by 130px to clear the footer player, which this page hides, so the page takes back all but 24px of that with a negative margin. If that padding ever changes, the two must change together.

**Phone.** Under 768px Now Playing is a screen of its own: the top bar, the tab bar and the mini player all stand down (`app/shell/phone-stage.ts`), and the page opens with a chevron that closes it and a centred "Playing from" line naming the album, which links to it. There is one column and the page scrolls. The stage takes the full content width, the title and controls follow, and the same two tabs sit directly beneath them, so Lyrics is one tap from the controls however long the queue is. The panel grows with its content and the page does the scrolling; there is no scroll box inside Up next. The lyrics are the exception (see [Lyrics](#lyrics)). The volume slider is left to the device's own buttons, as on the footer's mini player.

**While popped out.** The stage slot shows the dimmed artwork with Bring back, and the left column still shows the title and the whole control row, so the tab is never left without transport.

**The footer player** is hidden while a library track is on this page, at every width, because the page has every control the footer has: like, Add to playlist, seek, previous, play or pause, next, shuffle, repeat, mute, volume and close. If a control is ever added to the footer, it has to be added here in the same change, or the footer has to stay. On a phone the mini player steps aside too. Where a catalog preview is playing the page says so, and that Now Playing and its visuals play with library tracks, and the footer stays, because its controls are the only ones the preview has. Leaving the page brings the footer back. See [the player note](player.md) for how `--player-height` follows it.

**Status lines.** The footer's status line is repeated on the page, under the control row, only for errors and confirmations: a track that will not play, a playlist just created. "Your music library" and "Queue restored. Press play to continue." say what the title, the Playing from line and the play button already say, so the page leaves them in the footer (`isPassiveNotice` in `player.tsx`). The WebGL 2 notice keeps its once-per-browser rule (see below), so a returning visitor sees no line under the stage.

## Now Playing

The stage shows the visualizer, or the current track's artwork: a sharp, letterboxed copy of the cover over a blurred, cropped fill of the same image. Artwork is the default, even where the visualizer could draw; a browser that already stored a choice keeps it. The docked stage stops drawing the visualizer while the tab is hidden or the stage is scrolled out of view, showing the artwork instead, and mounts it again when it is visible (the popout counts as visible while open); audio is unaffected. It rests the same way once playback has been paused for more than 10 seconds, in the docked stage and the popout alike, and comes back on play; a shorter pause keeps the picture. See [the visualizer note](visualizer.md#when-it-draws). Where WebGL 2 is available the **Visualizer** button (Classic, top right, `aria-pressed`) or the Art | MilkDrop switch (Listening room, in the pill), or V itself, switches between the two; the choice is remembered in the browser as `musimo.now-playing-view`. While the visualizer shows, the preset bar (Classic) or the pill (Listening room) holds the current preset's name, which is the preset select itself, so clicking it opens the list of MilkDrop presets; previous and next preset buttons, which are the same walk as `[` and `]`; and Auto / Hold, which is `musimo.visualizer-auto` (the same choice as Change with the music in Your settings: Auto lets the music change the preset, Hold keeps it). Classic also says `changes with the music` or `held` after the name. `[` and `]` walk the presets either way and wrap, and the choice is remembered as `musimo.visualizer-preset`. All of it, the buttons included, fades when the stage goes idle, docked, in full screen and in the popout, so the visuals are clean once the pointer leaves; hovering the stage brings it back. The Playing or Paused status shows along the top only in full screen and the popout; docked it is only announced, since the page's play button already says it. Without WebGL 2, or if a context cannot be had, the stage shows the artwork and says so in a short notice under it, once per browser. Hovering the stage reveals the popout, size (docked only; see [Stage size](#stage-size)) and full-screen buttons, at the top right in Classic and in the pill in the Listening room. Only in full screen and in the popout window does it also reveal the player's controls along the bottom (artwork, byline showing artist and album, like, previous, play, next, position, shuffle, repeat, mute and volume); docked, the page's control row under the stage holds them. The bars fade after two and a half seconds without movement while music plays and the pointer leaves the stage, and the cursor hides with them. They stay while paused or while the pointer rests on a control.

## Backdrop and track changes

**The wash.** A soft wash sits behind the page, taken from the cover. `NowPlayingWash` (`now-playing-wash.tsx`) reads the cover on a 24 by 24 canvas that is never attached (`sampleCover` in `cover-color.ts`; covers are same-origin through `/api/player/art/`, so the canvas is never tainted) and `dominantColor` picks the most represented colour: pixels are grouped into coarse buckets, a saturated pixel counts for up to three times a grey one, and near-black, near-white and see-through pixels are skipped. The colour is then mixed into the theme's canvas by `washFor` (`wash.ts`) rather than used as it is: it starts at a 30% mix and backs off in 3% steps until every text colour the theme reads on `--color-canvas` (the pairs in `CONTRAST_PAIRS` in `theme/contrast.ts`) is still at WCAG AA, 4.5:1. A pair the theme already has under 4.5 on the plain canvas may not get worse. This holds in light and dark themes alike, and it is worked out again when the theme changes. If no mix passes, there is no wash.

The wash is a vertical gradient from that colour at the top to nothing at the bottom, over the content area only (under the top bar, beside the sidebar; the whole width on a phone). It is `fixed`, behind the page (`-z-10`), has no pointer events and is `aria-hidden`. The colour is a runtime value, so it is handed to the element as the custom property `--now-wash` and not written in source; `no-raw-colors.test.ts` still passes. Any failure (the cover does not load, no canvas, a grey cover) is no wash and never an error. Finished reads are kept for the session, per cover: the key is the art URL, `/api/player/art/` plus the cover id, so a track that comes round again, or another track that carries the same cover id, is not read twice. A read that is still under way is shared too, so the wash and the glow asking for the same cover at the same moment make one decode between them. A cover that failed to load is not kept, since it may load next time.

**The glow.** The wash has to keep every text colour on the canvas at AA, and in the default dark theme the faint text is already close to that, so it backs off until almost no colour is left. The glow is a second, stronger layer that is only drawn where no canvas text sits, so it has no contrast to keep. It is `NowPlayingGlow` in `now-playing-wash.tsx` and its colour is `glowFor` in `wash.ts`: the cover mixed `GLOW_MIX` (60%) of the way into the theme's canvas, a fixed share rather than one backed off. The share is chosen to be clearly visible on the default theme's dark canvas and on the light fixture theme in `e2e/theme-fixtures.ts`, and `wash.test.ts` holds both to it.

```
+------------------------------+     the glow is the stage's own square with a shadow of the same
|  ..  ..  ..  ..  ..  ..  ..  |     colour spreading 16px past it (14px on a phone)
|  ..  +------------------+ .. |
|  ..  |      stage       | .. |     the stage covers the fill, so only the ring shows
|  ..  |    (opaque)      | .. |
|  ..  +------------------+ .. |
|  ..  ..  ..  ..  ..  ..  ..  |  <- gone by here: 26px of room above the title
|      title, artist, controls |
+------------------------------+
```

It is drawn in the stage's slot, before the stage, so it sits above the wash and under the stage. The slot's `container-type: size` gives it its own stacking context, and on a phone the glow simply precedes the stage in the tree. The layer is the stage's size (`dockedStageClassName`), and its shadow reaches 16px (a 12px blur and a 4px spread): the page leaves 16px between the stage and the title, so nothing is ever drawn under text. The shadow is written as an arbitrary `box-shadow` property, because Tailwind takes a `shadow-[…]` utility apart to swap its color and a variable color comes out as no shadow at all. The controls and the tab panel keep their own surfaces. If the shadow is made larger, or that gap smaller, the two have to change together; the browser check reads the shadow's reach from the computed style and compares it with the title and the panel. The stage's own dark drop shadow is painted over the glow and dims it a little below and at the sides.

The colour is again a runtime value, handed over as the custom property `--now-glow`, so `no-raw-colors.test.ts` still passes. The element is `aria-hidden`, has no pointer events, and carries the value as `data-now-playing-glow`. There is no glow when the cover's colour cannot be read: no layer is drawn and the attribute is empty. While the popout is open the glow stays behind the dimmed stand-in, which is the same size.

**Cross-fade.** When the track changes, the artwork, the wash and the glow each cross-fade over about 300 ms (`FADE_MS` in `use-leaving.ts`). The new one is drawn at once and the old one stays on top with the `.leaving` class and fades out (`@keyframes leave` in `style.css`), then is removed. Under `prefers-reduced-motion` the old layer is never drawn, so the change is a cut. The visualizer is not cross-faded.

**Right-click menu.** Right-clicking the docked stage (not the popout, which has no page to go to, and not the stage's own buttons and selects) opens a small menu at the pointer: Go to album, Go to artist, Add to playlist and Full screen (Exit full screen while it is on). Go to album and Go to artist are disabled for a track the library sent no id for. Add to playlist leaves full screen first, since the playlist sheet is a dialog of the page and would not be on screen. The menu is `role="menu"`, closes on Escape, a click elsewhere, a resize or choosing an item, moves with the arrow keys, Home and End, and keeps those keys from the stage's own shortcuts. The Menu key and Shift+F10 open it in the middle of the stage. It is drawn in the body, and inside the stage in full screen, where nothing else is on screen (`artwork-menu.tsx`).

## Full screen

The ⤢ button, double-clicking the stage, or F while the stage has focus puts the stage into full screen inside the tab. Esc leaves it.

## Popout

The ⧉ button opens the stage in a Document Picture-in-Picture window: 420 by 420 to start, resizable, always on top, with Chrome's own **Back to tab** and **Close** in its title bar. Music keeps playing in the tab whichever way the window closes. While it is open, Now Playing shows the dimmed artwork with **Bring back**. Moving around the app does not close it; closing or reloading the tab does.

Chrome reuses the window's last size and position on the next open, so nothing is stored for that.

The visualizer follows the stage into the popout. butterchurn's visualizer, with its WebGL context and the preset drawing, outlives the stage, so only the canvas is remade on each move and the preset keeps running. The preset, like the view, lives above the stage, so it survives the round trip. The drawing buffer is sized from the canvas, so it is resized for the popout and again on the way back; see [the visualizer note](visualizer.md#when-it-draws).

A popout window cannot enter full screen; the Picture-in-Picture specification forbids it. The ⤢ button in the popout therefore closes the window, brings the tab forward, opens Now Playing and puts the docked stage into full screen. If the browser refuses that request, a short notice under the stage says to press F on the player.

The button only appears where the API exists: Chrome and Edge on desktop. Firefox and Safari keep the docked stage and full screen.

## Keyboard

Two sets. The page's own keys work anywhere on Now Playing; the stage's keys bind to the window the stage is in, and in the tab apply only while the stage is full screen or holds focus.

**The page** (`usePageShortcuts` in `now-playing-shortcuts.tsx`, and the tabs). `?` opens a small cheat sheet dialog that lists these and the stage's keys; Escape or its close button shuts it.

| Key       | Action                                               |
| --------- | ---------------------------------------------------- |
| Space     | play or pause (the player's own key; see below)      |
| ← →       | seek back or forward five seconds                    |
| Shift+← → | previous, next track                                 |
| ↑ ↓       | volume up or down                                    |
| M         | mute                                                 |
| L         | Lyrics tab; on it, large view. See [Lyrics](#lyrics) |
| Q         | Up next tab                                          |
| S         | small or large stage. See [Stage size](#stage-size)  |
| ?         | the cheat sheet                                      |

The page's keys are not taken from anything that uses them itself. Nothing fires while a text field, select or slider has focus (any `input`, so a range too), while a modifier key is held, while a dialog is open (the command palette, the playlist sheet, the cheat sheet), or when something else has already used the key. A focused tab list, menu or list box keeps the arrow keys, and a focused box that scrolls (the queue, the history, the lyrics) keeps Up and Down while it has something to scroll. Holding M, Q, L, S or Shift+arrow does not repeat. `?` and S work from anywhere but a text field, including with the stage focused; S, unlike `?`, also stays out of full screen and does nothing on a phone.

Space is not handled a second time here. The player already toggles playback on Space everywhere except on a text field, select, button or link, which use it themselves, so a focused button still presses. The page handler steps aside the same way for the stage: while the stage is full screen or holds focus, its own keys below handle the arrows and M, so a press is never applied twice (and Shift+← → there seeks, as the stage's arrows do).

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

L, Q and S are bound to the page, not the stage, so they work without the stage focused.

## Code

- `frontend/src/features/now-playing/artwork-menu.tsx`: the right-click menu on the stage.
- `frontend/src/features/now-playing/lyrics.tsx`: `LyricsPanel`, the synced list that follows the player, the lyrics view (`LyricsView` and the strip's `StripTransport` and `StripSeek`), the timing offset and its storage. `frontend/src/features/now-playing/lyrics.test.ts` covers the current-line lookup and the offset map.
- `frontend/src/features/now-playing/now-playing-controls.tsx`: the title, byline, chips and controls under the stage, as `ClassicControls` and `RoomControls`, which share their pieces (the transport, the seek bar with its times, volume and close, More like this).
- `frontend/src/features/now-playing/now-playing-page.tsx`: the page, `ClassicNowPlaying` or `RoomNowPlaying` by `useLayout()`, and the tabs (underline in Classic, a pill group in the Listening room, through `TabList`'s `variant`).
- `frontend/src/ui/tabs.tsx`: `TabList`, the tab row and its arrow keys.
- `frontend/src/features/now-playing/now-playing-popout.tsx`: the provider at the app root (the popout window, the request that carries full screen back to the tab) and the stage itself. The docked stage's size is a container query: its slot is a size container, and the stage is `min(100cqw, 100cqh)` wide and square in Small, or `100cqw` by `100cqh` in Large (`dockedStageClassName`). The choice (`size`, `setSize`, `toggleSize`, kept as `musimo.now-playing-size`) and `phone`, whether the window is under the breakpoint, live in the provider beside the view and the preset. `useStageVisible` also carries the 10 second pause rest.
- `frontend/src/features/now-playing/now-playing-overlay.tsx`: the stage's buttons for each layout (`layout` prop), the transport drawn over the picture in full screen and the popout (`StageControls`, switched by the `controls` prop), the art hint, the preset bar or pill (`.stage-view-control`: preset select, previous and next, Auto / Hold), the small or large stage button (docked only, and not on a phone), the idle fade and the shortcuts. The idle fade is on each bar, not on `.stage-overlay`.
- `frontend/src/features/visualizer/milkdrop-stage.tsx`: the butterchurn (MilkDrop) stage, loaded on demand; see [the visualizer note](visualizer.md).
- `frontend/src/features/player/player.tsx` exposes the transport (`seek`, `cycleRepeat`, `toggleShuffle`, `toggleMute`, `setVolume`, `audio()`, `liked`, `stop`) the page's control row and the overlay need to duplicate the footer's controls, the overlay in a separate document.

## Checks

## Later

- A ⧉ shortcut in the footer player.

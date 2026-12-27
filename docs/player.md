# Library player

Musimo plays the music in the folders it indexes. You browse the Library, build a queue, and play it in the browser.

```text
Library (Home, Artists, Albums, Tracks, Playlists)
   |  Play, Shuffle, Play next, Add to queue, or the music bot
   v
queue (up to 500 songs, saved on the server)
   |
   v
player bar ---------------------> Now Playing
  Classic: footer                   stage, controls,
  Listening room: dock              Up next, Lyrics, About, History
  phone: mini player
```

## Configuration

Point `MUSIMO_LIBRARY_ROOTS` at the folders that hold the music. When none of them is mounted and readable, the player says it is unavailable instead of failing. Install steps are in [install](install.md#music-folders-and-permissions).

### Import listening state from Navidrome

Bring playlists, likes, favourite artists, play counts and the saved queue over from Navidrome 0.63.2. The importer reads both SQLite files and changes nothing until you add `--write`.

1. Scan the target folders in Musimo first. Take consistent backups of both databases.
2. Dry run:

   ```sh
   python -m backend.library.import_navidrome SOURCE TARGET --user USER --root "SOURCE_ROOT=TARGET_ROOT" --report report.json
   ```

   `SOURCE_ROOT` is Navidrome's library path and `TARGET_ROOT` the same folder in Musimo. Repeat `--root` for more libraries. Windows source paths can map to Linux container paths. With more than one name in Musimo, add `--listener` with the name or its id.

3. Read the report. Keep it out of Git: it lists unmatched paths from your library.
4. Back up Musimo, stop it, run the same command with `--write` where the target database is reachable, then start Musimo.

What it does:

- Matches tracks by path, then by artist, album, title and duration within one second, only when exactly one target fits.
- Imports the user's manual playlists (order and repeats kept), song likes into Musimo's Liked playlist, artist favourites, the larger play count and the later last-played date. Other users and smart playlists stay out.
- Skips and reports a playlist name that already exists, a playlist or queue over 500 matched songs, and missing artist names. An existing Musimo queue is kept.
- Writes in one transaction and rolls back on failure. Running it again does not duplicate anything. It never copies audio or changes song ids.

The queue decoder follows Navidrome's [stored ids and index](https://github.com/navidrome/navidrome/blob/v0.63.2/persistence/playqueue_repository.go), and playlist order follows its [playlist_tracks.id](https://github.com/navidrome/navidrome/blob/v0.63.2/persistence/playlist_repository.go).

## Library

Library has Home, Artists, Albums, Tracks and Playlists. `/library` opens the view you were last on in this visit (Artists on a first visit). Each view and page has its own address, so refresh and Back work, and search, sort, genre, year and Show filters live in the address too.

- One search field searches the view. Albums, Artists and Tracks filter, sort and count on the server, so they describe the whole library.
- More results load as you scroll. Artists sorted by name jump by letter: a row on a wide window, a strip down the right edge on a phone, or type the letter.
- Grid or list is remembered in the browser.
- On a phone the toolbar is the search field and one Filter button. Filter opens a sheet with Sort, Show, Genres, Years and the layout, and reads "Filter (2)" while two filters are on.

Album, artist and playlist pages share one header:

```text
desktop                                   phone
+-------+  ALBUM · 2018                   +------+  ALBUM · 2018
| cover |  Title                          |cover |  Title
|       |  Artist                         +------+  Artist · 2 songs · 7 min
+-------+  2 songs · 7 min · Ambient      [Play all] [Shuffle] [...]
           [Play all] [Shuffle] [...]     1  First song
                                          2  Second song
```

- **Album:** Play all, Shuffle and the queue menu. Rows show the song's number on the album.
- **Artist:** Top songs (the five most played, with a bar per play count), then the albums, sorted by release date, title or play count. All songs (`/library/artists/{id}/songs`) sorts by album order, title, play count, length or release date.
- **Playlist:** a mosaic of four covers when it can, Play all, Shuffle, Rename and Delete. Rows show their place in the playlist.

Editions of one album share a card on the artist page: "Circles", "Circles (Deluxe Edition)" and "Circles - 2020 Remaster" are one card with an "n editions" chip. "(Live)" stays apart. The rule is in `frontend/src/features/library/album-editions.ts`.

### Playlists and Liked

Each name has its own Liked playlist. The thumbs up on the player adds or removes the playing song. Liked is always listed first, can be renamed, and cannot be deleted (the server refuses it too). Other playlists can be created, renamed, emptied and deleted.

The plus button on the player, or Add to playlist on Now Playing, opens a picker. Each row says whether the song is already there and toggles Add or Remove, and expands to show that playlist's songs. A playlist page also has an Add songs search.

### Deleting songs

Delete from library is in the ⋯ menu on songs, albums, album cards (all editions) and artists, after a confirm. The files move to a `.musimo-trash` folder in their library folder; nothing is erased yet. Settings shows the trash and empties it, by hand or after 30 days: see [Trash](settings.md#trash). The routes are in `backend/api/trash_api.py`.

A deleted, moved or renamed file is a new song to Musimo. Its playlist entries, play counts and queue rows go with the old one. A retag that changes the album or artist name gives a new album or artist, and an artist favourite on the old name is lost.

## Playback

Any play button turns into Pause while the thing it started is playing. For an album, artist or playlist that means the collection still owns the queue.

- **Play all** plays the first 500 songs in the list's order and turns shuffle off.
- **Shuffle** on an album, artist or playlist mixes the whole list. On Tracks it plays every matching song once. When that is more than 500, the server hands out the next 500 as you play and keeps the order for a day. Past a million songs it refuses.
- **Shuffle button on the player** mixes the queue once and plays it straight down, so every song plays once and Up next shows the real order. Turning it on mid-queue mixes only what comes next. Turning it off puts the old order back.
- **Previous** restarts the song after 4 seconds, and goes back a song before that.
- **Space** plays or pauses anywhere but a text field, select, button or link.

Browser and phone media controls get the title, artist, album and cover. The queue and position come back after a refresh.

### The player bar

| Layout               | Where the controls are                                                                                                                       |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Classic, wide window | Footer: cover, title and Like on the left; transport and seek bar in the middle; Add to playlist, Queue, mute, volume and Close on the right |
| Listening room, wide | Dock: a column right of the page with the cover, a mini waveform, transport, volume, sleep timer and Up next. Under 1100px it is a 76px bar  |
| Phone (under 768px)  | Mini player above the tab bar: cover, title, play or pause, next, close and a thin seek line. The rest is on Now Playing                     |

The cover opens Now Playing. The bar steps aside while Now Playing shows a library track, since the page has every control it has. Messages (a song skipped, "Added to the queue") are toasts.

When a queue save fails, Up next shows a strip with Retry, and one toast says "Couldn't save the queue to the server." It is raised once until a save goes through, so a server that is down does not repeat it. Any save that lands clears both. When another browser takes the queue over, the strip offers Reload instead.

Now Playing itself (stage, layouts, tabs, keys) is in [Now Playing](now-playing-popout.md).

## Editing the queue

```text
playing  ->  [Play next songs]  ->  [rest of the queue]  ->  [Add to queue songs]
```

- **Play next** puts songs after the playing one, behind songs already put there, so two Play nexts play in the order chosen. **Add to queue** puts them at the end. With nothing loaded, either one starts playing.
- Both are in the "More actions" menu on song rows, album and playlist headers, rows and cards.
- **Up next** (on Now Playing and the Room dock) moves a row by drag, by its buttons, or with Alt and an arrow key. Rows can be removed. Clear queue keeps the playing song. Save as playlist saves the whole queue.
- Moves, removals and saves are announced to screen readers.

The queue holds 500 songs. An addition that would pass that is refused whole ("The queue is full. It holds 500 songs and this would make 502. Nothing was added."). The server refuses more than 500 too.

Up next says where the queue came from: "Playing from album Clear Water", with ", edited" once you change it by hand. While a song you added plays it says "Playing from your queue". A queue restored after a reload has no source line. Songs you queued by hand keep their place after a reload when the saved queue still matches.

### Music bot

Moved to [the music bot page](music-bot.md). It proposes songs from your library and you confirm before the queue changes.

### On a phone

The music bot on a phone is now [music bot: on a phone](music-bot.md#on-a-phone).

### The pet

Now [music bot: the pet](music-bot.md#the-pet).

## Deezer account

With a Deezer cookie saved, Deezer account on and a working sign-in, a catalog song can play in full without saving it to the library. Now Playing names the source: Deezer account, Library or Preview. A Spotify row stays a preview.

- Play fetches the whole song on the server, then the browser plays it from Musimo. The cookie never reaches the browser. Until the file is ready the row and the player show a spinner and the player says "Loading from Deezer…". Pressing it cancels. Cancelling or going to another song stops the download.
- The file is cached for the session under the data folder and removed when the cookie is removed or replaced. Changing the cookie stops a song that is playing.
- One cookie is shared by downloads and Play, and by every name. Each needs it for about a second per song, to sign in and ask for the audio, so Play works while a long download queue runs. Library downloads still run one at a time. If Play cannot get its turn in 20 seconds it says "Deezer is busy. Press play to try again."
- Account songs join the Musimo queue and playlists, mixed with library songs. History may say Played from Deezer. The library play count does not move.

## Gapless playback

Songs follow each other with no gap, including a looped song under repeat one.

```text
element A: playing song ...............|
element B:     loads next song (15 s left) starts 40 ms before A ends
                                       |-> B plays, A becomes the standby
```

- Musimo keeps two library audio elements. One plays, the other loads the next song when 15 seconds are left.
- A few seconds into each song, the start of the next two songs (4 MB each) is fetched into the browser cache, so a slow or busy server does not hold them up. If the next song is a Deezer song, the server fetches it at the same point, so it is usually ready by its turn.
- A queue edit, a shuffle or repeat change, or a preview drops what was loaded and loads the right song.
- With data saver on, nothing is loaded or fetched ahead.
- On iOS the tab tells Safari it is playing music, so the song keeps going when the phone locks.

The tests check what loads and takes over but cannot hear the join. Listen to a live album or a mix in your browsers when this code changes. How the handover is timed is in [architecture](architecture.md#gapless-playback).

## Crossfade

Off by default. Set 1 to 12 seconds under [Your settings, Playback](settings.md#playback) (`musimo.crossfade`). The end of one library song overlaps the start of the next on equal-power curves, so the join keeps one loudness.

- It never crossfades songs of one album that follow in order, or repeat one. Those stay gapless.
- The next song must have loaded in time. On data saver it never has, so songs just follow.
- The overlap is at most half of either song.
- No crossfade starts out of a song the sleep timer ends after.
- Next, Previous, a queue row, a preview or Close ends the overlap. Pause during it stops the old song and pauses the new one.

The rules are in `frontend/src/features/player/crossfade.ts`. Listen to it when that code changes.

## Sleep timer

The moon button on Now Playing and the Room dock: Off, End of track, End of album or queue, or 15, 30, 45 or 60 minutes. While one runs, the time left shows beside the moon.

- **End of track** stops after the playing song. Skipping moves it to the new song.
- **End of album or queue** stops after the last queued song. It is off while shuffle or repeat is on, since neither reaches an end, and turning one on cancels it.
- **Minutes** counts real time, so pausing does not stop it.

The last five seconds fade to silence, then playback pauses and the next song is loaded without playing, so Play carries on from there. A reload or Close clears the timer.

## Tracks that cannot be played

- A song that fails to play is skipped: "Skipped Delta, it could not be played".
- After 3 failures in a row the player stops: "Stopped after 3 tracks in a row could not be played. Check that the music folder is mounted."
- A dropped connection is not a broken song. The player reloads the same song from where it stopped, after 1, 2 and then 3 seconds. Meanwhile every play button shows a spinner and reads "Pause, reconnecting".
- When those tries run out it pauses on that song with a toast: "Lost the connection to the server. Press play to try again."
- A song that was paused stays paused through the reloads. Repeat one does not retry a broken song.

## Play history

Every library song that plays past 10 seconds (or to its end, if shorter) is added to the History tab on Now Playing. Previews are not. It is kept in this browser, per name (`musimo.play-history.<id>`), newest first, up to 200.

A row plays that song at once, slotted in after the playing song, so the queue is kept. With nothing loaded it plays from your history. Clear history asks in the tab first ("Clear 23 tracks?").

## About this track

The About tab on Now Playing shows what the library holds for the playing song. Rows with no value are left out.

- **File:** format, bitrate, sample rate, bit depth, channels, size and path.
- **Release:** album, year, label, genre, track and disc, and contributors by role.
- **Listening:** play count and last played.
- **More you own:** up to 8 other albums by the artist, and the rest of the playing album. Open album marks the song there.
- **Look for a better version:** a link to Search for a lossy file under 192 kbps.

The format chips under the title on Now Playing come from the same read.

## Waveform seek bar

The seek bar on Now Playing draws the song's loudness as bars. Each bar is coloured by which band is above its usual level for that song: bass red, mids green, highs blue, so a drop goes red and a hats-only breakdown goes blue. What is still to play is faded. The colours are theme tokens (`--color-wave-bass`, `--color-wave-mids`, `--color-wave-highs`).

It is still the browser's own slider underneath, so keys, pointer and screen readers work as on any range. While the bars load, or when there are none, it is a plain bar and says nothing is wrong. The footer and mini player keep the plain bar.

The server works the bars out once per file with ffmpeg and caches them: see [architecture](architecture.md#waveform-peaks).

## Volume levelling

Library songs are levelled with ReplayGain when the file has the tags. Set it under [Your settings, Playback](settings.md#playback): Off, Track (default) or Album, plus a pre-amp.

- **Album** uses the album gain while the album plays in order, and the track gain otherwise.
- A gain is never allowed past the song's tagged peak. A song with no peak tag is never raised above full volume.
- The volume slider shows what you set. Levelling works on top of it.
- A boost above full volume goes through the audio graph, so a quiet song is lifted even at 100%: see [the visualizer note](visualizer.md#the-audio-graph).
- Previews are never levelled. Files with no tags play as they are.

Musimo does not write ReplayGain tags when it downloads, so only files tagged elsewhere are levelled. The maths is in `frontend/src/features/player/replay-gain.ts`.

## Lyrics

Lyrics come from the library, then LRCLIB when the file has none. Timed lyrics follow the song. See [Lyrics](now-playing-popout.md#lyrics).

## Keyboard

Space plays or pauses everywhere. Now Playing adds its own keys: see [Keyboard](now-playing-popout.md#keyboard).

## API

The player routes are under `/api/player` and `/api/library`; the full list is at `/openapi.json` on a running server. Notes on the routes are in [architecture](architecture.md).

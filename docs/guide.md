# Using Musimo

A short tour of each screen, with a link to the page that has the detail. To install Musimo, see [Install and run](install.md).

```
 +------------+--------------------------------------------+
 | Home       |  Search bar (every page)                   |
 | Search     |                                            |
 | Library    |   the screen you picked                    |
 | Now Playing|                                            |
 | Music bot  |                                            |
 | Downloads  |                                            |
 | Settings   |                                            |
 | Diagnostics|                                            |
 +------------+--------------------------------------------+
 |  player: one across every screen, with the pet          |
 +---------------------------------------------------------+

   Search --download--> Downloads --file lands--> Library --play--> Now Playing
```

On a phone the sidebar becomes a bottom bar. Settings, Yours, picks one of two layouts, Classic or the Listening room.

## Home

Six sections: Continue listening, This week, Jump back in, Recently added, On repeat and Ask Octive. Turn each on or off under [Your settings](settings.md#your-settings).

## Search

Type at least two characters in the search bar. Results come from the Deezer catalog (track search can use Spotify instead), with Top, Tracks, Albums and Artists views. Badges say what you already have: In library, Another edition in library, Queued, Downloaded earlier. Album and artist cards download the missing tracks. Podcasts are searched here too.

Paste a link from YouTube, the Internet Archive, Bandcamp, SoundCloud, Audius, Jamendo, Mixcloud, NTS, HearThisAt or BBC Sounds to review and download it.

See [search](search.md), [pasted links](search.md#pasted-links) and [artist downloads](search.md#artist-downloads).

## Library and playback

Library has Artists, Albums, Tracks and Playlists. Search, genre, year and sort run over the whole library, and each view keeps them in its address. Each name has its own liked playlist, which the thumbs up adds to.

Musimo plays the files in its music folders, with no separate server. Library tracks hand over without a gap. Crossfade, volume levelling, lyrics, scrobbling, shuffle, repeat and a sleep timer are part of that player. Catalog results play a short preview instead.

Delete is in the more-actions (⋯) menu. Deleted files go to a trash folder you can empty under [Trash](settings.md#trash). Getting a file back is by hand.

A Navidrome database can hand over its playlists, likes and play counts: see [the importer](player.md#import-listening-state-from-navidrome).

See [the library player](player.md).

## Now Playing

In the sidebar while a library track is loaded. A stage shows the artwork or a MilkDrop visualizer, and can go full screen or pop out into its own window. The seek bar draws the track's waveform. Up next, Lyrics, About and History sit beside it.

See [Now Playing](now-playing-popout.md), [the visualizer](visualizer.md) and [the keys](now-playing-popout.md#keyboard). Everywhere, `/` focuses search and Ctrl/Cmd+K opens the command palette.

## Music bot

A chat that builds a queue from songs you already have. A pet on the player opens it, and `/music-bot` is the same chat as a page. It needs a local Ollama model, which you pick in the chat. A result stays a preview until you play it, queue it or save it as a playlist. Genre words use [genre mapping](genre-mapping.md).

See [the music bot](music-bot.md).

## Downloads

The queue and history. Each job shows its stage, destination and format. A failure keeps its stage and a plain reason, and links to the setting that fixes it. Failures sit on the Errors tab, songs with no recording found on the No match tab.

See [downloads](downloads.md) and [download sources](download-sources.md).

## Settings

Two pages. Server is shared by everyone who opens Musimo: library folders, audio format, queue, sources and the music bot. Yours stays in this browser: layout, Home sections, theme, playback, visualizer and the pet.

See [settings](settings.md).

## Diagnostics

Says whether Musimo is ready to download, checks each part (library folders, destination, scan, player, YouTube helper, last download) and exports a report. Settings and Diagnostics share the [recent activity](settings.md#recent-activity) feed.

## Not built

A name on this browser picks whose queue, likes and counts you see. It is not a login, and there are no accounts. Still to come is in [the roadmap](roadmap.md) and the [known limitations](../CHANGELOG.md#known-limitations).

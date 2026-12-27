# Search

Find songs, albums, artists and podcasts, see what you already own, and download what is missing. Search reads your music folders but never changes them.

```text
top bar: type 2+ characters            or paste one link
        |                                      |
        v                                      v
Top | Tracks | Albums | Artists | Podcasts    review sheet (see Pasted links)
        |
        v
track row: badge · Preview · download · options
album card: cover · coverage · download missing
        |
        v
album, artist or podcast page ---> Downloads queue
```

## Using search

- Type two or more characters in the top bar. Search waits a moment after typing and drops older requests.
- Top asks for tracks, albums and artists at once and shows each section as it arrives. A failed section has its own Retry.
- `/` focuses the box. Ctrl/Cmd+K opens the command palette.
- Results show "Results for" and the query, then the tabs (Top, Tracks, Albums, Artists, Podcasts), then Filters and Sort.
- Query, tab, filters and sort live in the address, so Refresh and Back work. More results load as you scroll.
- With no results anywhere, one message says "No results for “query”".
- On a phone the header is compact, so the first result starts in the top half of the screen.

### Filters and sort

- They apply to the results loaded so far, not to all of Deezer.
- Deezer search has no release years, so years fill in as album details arrive. Year filters leave out unknown years.
- Duration and preview filters apply to tracks only. Has preview counts a track only when a clip is already known (a Deezer clip or a Spotify preview).
- Text sorts go A to Z. Year, length and popularity go high to low. An exact artist name stays first.
- Music filters and sort do not apply on the Podcasts tab.

### Home

- **Recent searches.** The last eight searches as chips, with Clear. A search is kept once it has stood for a moment. Single characters and pasted links are not kept. They live in this browser only (`musimo.recent-searches`). A new install shows four starter artists instead.
- **Fresh in your library.** The six newest albums, when the library has any.

### Spotify track search

- Search catalog (Settings › Sources) is Deezer, the default, or Spotify.
- Spotify searches tracks only, a page at a time (`PAGE_LIMIT` in `backend/integrations/spotify.py`). Albums, artists and downloads stay on Deezer.
- It needs a Spotify developer app, saved under Spotify app in [Settings](settings.md). The app owner needs Spotify Premium. Without one, track search says "Add a Spotify app in Settings to search Spotify."
- A Spotify row's title, artist and album are plain text, not links.
- Preview plays Spotify's own clip when it sends one ("Spotify preview"). Otherwise Find preview asks iTunes, matching artist, title and a length within three seconds.
- Download finds the Deezer track by ISRC, or else artist, title and length, and queues that. With no match it says "No Deezer match for “Title” by Artist." Musimo never asks Spotify for audio.
- A pasted Spotify link is refused: "Catalog imports are not built yet."

## Rows, cards and pages

- **Track row.** Badge, Preview, one download button and the options kebab. Badges and the download button work as in [downloads](downloads.md#user-flow).
- **Deezer account.** A Deezer row says Play instead of Preview when the account is signed in: a cookie is saved, Deezer account is on, and a sign-in worked. Otherwise it stays on Preview, with a reason such as "The account file command is required." or "This Deezer account cannot play a full song." Spotify rows always stay on Preview. More in [player](player.md#deezer-account).
- **Cards.** A whole album or artist card is a link. Its download button sits on the top-right of the art (on hover or focus, always on touch) and queues the missing tracks with your saved settings. The page says once, above the grid, where downloads go and in what format, with a warning when that folder is not writable.
- **Coverage.** A card first estimates ownership from tags and never says complete on that alone. It then checks each track. Retry coverage appears after a failed check.
- **Size estimates.** Original, M4A and Opus assume 160 kbps, MP3 320 kbps. They are estimates, not promises.
- **Song links** open the album at that song, highlighted and focused. Arrow keys, Home and End move through the tracks. Back to results brings back the last search. Player controls are in [player](player.md).

### Two layouts

Search and the catalog pages draw in both layouts (Settings › Yours). The data is the same.

- **Classic**: outlined pill tabs, no search field in the page (the top bar's is the one), and on Top a "Top result" card for the best artist beside the first tracks, then the albums as covers.
- **Listening room**: an in-page search field, filled pill tabs, a top-result banner with a stacked ownership bar and "Get the N missing", then tracks and albums side by side.

The top result's counts are songs from the artist's loaded releases, checked against the library and the queue. They are estimates until each album is checked. "Get missing albums" opens the artist download sheet with albums only.

### Catalog pages

An album, artist or podcast page opens with the same header: Back to results, the cover, a source chip (Deezer or Apple Podcasts), a coverage bar, two actions and the destination folder.

- **Album.** Download missing (or Download album) and Play, or Preview when the Deezer account is not signed in. Play starts the album on the Musimo queue: the library file when there is one, else the account, else a preview. A heart adds to Musimo's liked playlist, not Deezer's.
- **Artist.** Five popular songs, then Albums and Singles & EPs grids that load more as you scroll. Show narrows the release types and Sort orders by year or title. "Download all albums…" and "Download all music…" open the [artist download sheet](#artist-downloads).
- **Podcast.** Newest episode first, a title filter, and "Download latest N" (up to the five newest not yet downloaded).

## Pasted links

A single `http` or `https` address in the search box is not a search. Musimo reads the link once it is whole and you paste it or press Enter. Typing half of one looks nothing up. Text with anything besides one address still searches. Enter on `https://` alone shows "That is not a whole link".

```text
paste or Enter on a whole link
   |
   v
"Checking link" sheet: status line, Cancel  ----- Cancel, Escape or the close button: request abandoned, sheet gone
   |
   +-- refusal ---> the server's own sentence in the sheet, Close. Nothing is queued.
   |
   v
review sheet
   one recording: artwork, title, artist and album, length, date, "In library" badge if owned,
                  where it lands and the format, a note on the audio quality if the site has one,
                  Format and Download to choices, Download
   playlist:      "N of M songs selected", Select all, Select none, a tick list, Download N songs
   profile:       the same list with nothing ticked
   |
   v
Download ---> POST /api/links ---> "N songs queued from <site>. Open downloads"
```

- One lookup runs at a time per browser. Pasting another link, cancelling or closing drops the one still running.
- A list starts with the songs you do not own ticked, and owned ones unticked with an "In library" badge. A profile link starts with nothing ticked. A single recording starts ticked even when owned. A very long list says "Only the first 500 are listed."
- A mix or radio show says where it will be filed ("Saved as Mixes/<uploader>/<date> - <title>"). A missing date shows today's.
- The site's quality note sits under the destination line. When part of a page could not be read in time, the list says so.
- Download is off, with "That folder is missing or read-only. Choose another destination, or fix it in Settings.", when the chosen folder is missing or read-only.
- After Download, the job cards say "from <site>" and never show a matching stage.
- Escape closes the sheet, and closing returns focus to the search box. On a phone it is a bottom sheet.
- Which sites work and how their files land: [download sources](download-sources.md#pasted-links).

## Podcasts

- The Podcasts tab searches Apple's public podcast directory, not Deezer. It is not part of Top, so typing does not spend the directory's small request budget.
- A show page lists the latest episodes Apple returns, newest first, with date, length and a short description. Video episodes are left out.
- Each episode has one download button and a badge: queued or another stage, Downloaded, or Download failed with Retry.
- How episodes are saved: [download sources](download-sources.md#podcast-episodes).

## Artist downloads

- **Download all albums** opens a review sheet with albums and their other editions. Singles and EPs are left out.
- **Download all music** opens the same sheet with every release type: singles, EPs and compilations too.
- The sheet shows the releases and songs to add, songs skipped as owned or already queued, and an estimated size. A song on several releases with one ISRC is counted and queued once.
- Skip owned is on by default. Release ticks, Select all and none, format and destination change the plan.
- An incomplete release is left out with an error and a retry. Closing without Download queues nothing.
- Download checks everything again and makes one group, or nothing if a track list fails. The success message gives the real count, which can be lower if a song was queued meanwhile.
- The group has the usual pause, resume and cancel.

## What counts as owned

- Musimo indexes your music folders: tags, length, ISRC and MusicBrainz id. It only reads them. Hidden folders, including `.musimo` staging, are skipped.
- Match order, strongest first: a holding or a finished download, then ISRC, then MusicBrainz recording id, then artist and title with a length within three seconds.
- The last kind on a different album shows "Another edition in library (album name)". The download button stays and asks first.
- The index updates at startup, every 30 minutes (in poll mode, on the poll interval), from the scan button in Settings, and from file watching. A finished download is indexed at once.
- Docker Desktop on Windows and some network shares need poll mode: see [install](install.md#windows-and-network-mounts).
- Removing a music folder hides its matches but keeps its records, for when it comes back.

Internals (index, cache, catalog budgets, API) are in [architecture](architecture.md). Timings are in [measurements](measurements.md).

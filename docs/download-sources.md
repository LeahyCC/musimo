# Download sources

Where a download's audio comes from. A catalog song walks a list of sources, a podcast episode comes from its publisher, and a pasted link comes from that site. What you see on the queue is in [downloads](downloads.md).

```text
catalog song (a Deezer track) ---> source list in Settings: Deezer account, YouTube, SoundCloud
podcast episode               ---> the show's own file
pasted link                   ---> that site only
```

## Catalog source order

A catalog song asks the sources in Settings, from the top of the list.

```text
Settings order, top to bottom. Default is Deezer account, then YouTube.
SoundCloud is in the list only after it is added (or was already the backup switch).

Deezer account x tries
        |
        +-- file saved, or no cookie, or the file is only a short clip
        v
YouTube search
        |
        +-- no song ---> next source, and do not ask YouTube again
        +-- this recording fails (country, age check, removed) ---> next match
        +-- download failed ---> same recording, up to the tries count, then the next source
        +-- block, rate limit, timeout or name lookup miss ---> stop asking YouTube this run
        v
next source in the list, then back to the top
        |
        v
stop after Times around the list (max_attempts)
```

- The order and the tries count are `source_order` and `tries_per_source` in [Settings](settings.md#download-settings). `max_attempts` is how many laps of the list a catalog song gets. For a pasted link or a podcast it is how many times that one download is retried.
- A later lap only asks a source again if its download failed.
- A recording that failed for itself, or had the wrong length, is never fetched again. A wrong length tries the other matches, then every source not yet asked, then fails with `DURATION_MISMATCH`.
- If the walk ends on a rate limit, a timeout or a name lookup miss, the job retries later by itself. Any other walk failure needs you.
- A song no source has lands on the No match tab, not Errors, even if a source failed first.
- When every source finds nothing, up to three rejected matches of the right length per site are kept for you to pick. Each row names its site.

### Turned off, paused and retried

- A source that is off or paused is skipped. If every row is off (or Deezer has no cookie and nothing else is on), the job fails and the card links to Settings. If the rows left are only paused, the job waits and the card names the row.
- The card names the first row that can run as soon as the song is queued, then follows the source being asked. A block there pauses that source alone.
- A recording you picked by hand, a pasted link and a podcast stay on their own source. While that source is off they are refused, with a link to Settings.
- Retry walks the list from the top again and drops an automatic pick. A hand pick stays. A job that failed after its download (converting, tagging, a full disk) reuses the saved file.

### SoundCloud

- It stays off the list until you add it. It holds many remixes, reuploads and sped-up edits, and has no Topic channels to trust. A library that had the old SoundCloud backup switch on gets it at the end of the list.
- It needs a higher match score than YouTube, and flags more matches with "check match". Both bars are `MIN_SCORE` and `CHECK_BELOW` in `backend/jobs/matching.py`. The SoundCloud bars are chosen, not yet measured (see [measurements](measurements.md)).
- Free streams are about 128 kbps MP3 or 160 kbps AAC. The job card shows the measured bitrate.

## Deezer account audio

The Deezer account row saves the account's own file for the track, so there is no search.

- **Cookie.** Paste the `arl` cookie (192 hex characters) in Settings, or set `MUSIMO_DEEZER_ARL` for the first start. It is kept in `deezer-arl.txt` on the data volume, not in the settings table (see [settings](settings.md#download-settings)). It never goes into job records, diagnostics or a settings reply, and is sent to deezer.com only.
- **Quality.** A HiFi plan can give FLAC. Otherwise 320 kbps MP3 when the account allows it, else 128 kbps. A refused file tries the next lower quality, then the next source.
- **One at a time.** Library downloads take turns (`hold_download` in `backend/jobs/account_lock.py`). The account itself is held only for the requests that carry the cookie, not while the audio downloads, so Play can get in between.
- **Account-file command.** The file is saved as it arrived. When the command is set, it runs on that file, and the file is kept only when it plays. When it is empty, a file that does not play fails this source.
- **Length.** The account file is that track, so a length a bit off the catalog is kept. Only a short clip is refused (`account_preview` in `backend/jobs/worker.py`). A Deezer FALLBACK with the same `SNG_ID` gets that same loose check. One with another `SNG_ID` is a different recording and gets the search match's length check (`backend/jobs/matching.py`).
- **Failures.** Any failure (network, an unreadable file, a rejected cookie) is logged, the partial file is removed and the next row runs. A track with no stream for the account counts as no song on Deezer. If nothing else saves the song, the card still names the cookie failure.
- Naming, tags, lyrics and the output format still run, so the file lands like any other.
- **To skip it:** leave the cookie empty, turn Deezer account audio off, or remove the row. Every other source has its own switch too.

## Podcast episodes

An episode downloads the publisher's own file. There is no search, match review or length check, because feed lengths are rough and stitched-in ads change them.

- It keeps the show's format (usually MP3 or AAC) and lands at `Podcasts/<show>/<YYYY-MM-DD> - <title>.<ext>` in the chosen folder. The naming template is not used.
- Tags: the host as artist, the show as album, the release date, genre Podcast and the show's artwork. The library shows each show as an album.
- An episode gets the long worker time limit (`Downloads.budget` in `backend/jobs/downloads.py`).
- Host errors are `DOWNLOAD_FAILED` and never pause anything. A YouTube pause does not hold back episodes.

## Pasted links

A link to an allowed site downloads that recording directly. There is no search, no match review and no catalog length check. The allowed sites are one table in `backend/core/sources.py`.

| Kind    | Sites                                                            | Lands                                                                |
| ------- | ---------------------------------------------------------------- | -------------------------------------------------------------------- |
| `music` | YouTube, Internet Archive, Bandcamp, SoundCloud, Audius, Jamendo | through the normal naming template                                   |
| `mix`   | Mixcloud, HearThisAt                                             | under `Mixes/` (see [Mixes and radio shows](#mixes-and-radio-shows)) |
| `radio` | NTS, BBC Sounds                                                  | under `Mixes/`                                                       |

```text
POST /api/links/resolve {url}
   |
   +-- not https, IP host, user or password, odd port, host not listed ---> 422, names the allowed sites
   +-- a page of a listed host the row does not take (BBC video, news) ---> 422, says what is taken
   +-- a live page (Mixcloud live, NTS live channel) ---> 422 "Live streams never finish, ..."
   +-- Spotify or Apple Music ---> 422 "Catalog imports are not built yet."
   +-- a site whose row has `working` off ---> 422, says so plainly
   |
   v
child process, 20 s, no download ---> live stream? 422.  nothing downloadable? 422.
   |
   v
preview saved on the server for 10 minutes under a random token
   |
POST /api/links {token, entry_ids, format?, target?}
   |
   v
jobs with catalog "link" (more than one entry: one download group)
```

- The review sheet is described in [search](search.md#pasted-links).
- Bandcamp takes any artist subdomain (`band.bandcamp.com`). Look-alike hosts and custom domains are refused. Every other site's hosts are listed exactly.
- The lookup has a time limit and an entry cap, and a preview expires (`RESOLVE_SECONDS`, `MAX_ENTRIES` and `PREVIEW_SECONDS` in `backend/jobs/links.py`). An expired preview says "This link preview has expired. Paste the link again."
- Owned is judged by title, artist and length, since a site's own IDs carry no ISRC.
- The same recording from a link or a playlist reuses its existing job. A YouTube link obeys the YouTube pause.
- A redirect to an unlisted site fails with `SITE_NOT_ALLOWED`. A live stream fails with `LIVE_STREAM`.
- Covers come only from the site's own image hosts, so an Audius file has no cover. When no cover arrives, the job notes "Cover art unavailable" and carries on.
- No site is switched off today. One that was would say "<site> links don't work right now. The tool Musimo uses can't read that site."

### Tags for a loose track

A loose `music` recording gets one Deezer catalog lookup by artist, title and length before its first download. The rules are in `backend/jobs/link_tags.py`.

- The title is cleaned first: "Artist - Title" is split, and upload words like "(Official Video)" or a trailing "VEVO" go. Version words (live, remix, acoustic and the rest) stay.
- Only a confident hit counts: close title and artist, the right length, and the same version words on both sides. A remix is never tidied to the original.
- On a hit the file takes the catalog's full tags and the normal library layout, so ownership badges match it by ISRC. Lyrics and MusicBrainz IDs are never fetched for links.
- On a miss the site's tags stay. A track with no album is filed as its own one-track album, named after the track.
- The lookup is skipped for the Internet Archive, for any track from an album list (an Archive item, a Bandcamp album, a SoundCloud album set, a Jamendo album), and for mixes and radio. The album is already known, and a live recording must not be filed under the studio album.
- Each music link job gets one note on where its tags came from, such as "Tagged from the Deezer catalog" or "Tagged from YouTube, no catalog match". Notes are muted text, not warnings.
- The lookup has a time limit (`BUDGET_SECONDS` in `backend/integrations/enrichment.py`). A failed lookup never fails the download.

### Internet Archive

A link to an item on `archive.org` or `www.archive.org` opens the same tick list as a playlist. `web.archive.org` (the Wayback Machine), look-alike hosts and the Archive's download servers are refused.

```text
item link ---> tick list, one row per track ---> one job per ticked track
                     |                                   |
   FLAC and MP3 of the same track: one row     FLAC if the track has it, else its original
```

- Each track is listed once. When an uploader left an MP3 and a FLAC of one track, the FLAC row is kept.
- A track with only other types (WAV, SHN) fails with `DOWNLOAD_FAILED`.
- Tags and cover come from the item: the creator is the artist (never the uploader's account name), the item title is the album, and its date or year is the date. The Deezer lookup does not run, since the Archive holds live shows and old transfers.

### Indie sites

Bandcamp, SoundCloud, Audius and Jamendo. Each site's quality note shows on the review sheet before anything is queued.

| Site       | Links                         | What lands                                                                                         | Quality note on the sheet                                                                                                                                                   |
| ---------- | ----------------------------- | -------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Bandcamp   | track, album, artist page     | An album lands like a catalog album: album title, track numbers, artist, album artist, date, cover | "Bandcamp streams are 128 kbps MP3. When the artist offers a free download you get that file instead, often lossless. Otherwise, buying the album there gets you lossless." |
| SoundCloud | track, set, playlist, profile | A set that is an album lands as an album. A playlist does not, see below                           | "SoundCloud free streams are 160 kbps AAC or 128 kbps MP3. A download button on the track gives you the artist's own file."                                                 |
| Audius     | track, playlist, artist page  | Each track keeps its own artist. No album, and no cover                                            | "Audius streams are 320 kbps MP3."                                                                                                                                          |
| Jamendo    | track, album                  | An album lands as an album                                                                         | "Jamendo serves MP3, Ogg and FLAC, and Musimo takes the best one it is given."                                                                                              |

- **Profile links** (a Bandcamp artist page, a SoundCloud or Audius profile) start with nothing ticked. A profile's albums and sets are opened so their tracks show, up to a cap (`OPEN_LIMIT` in `backend/jobs/resolver.py`). More than that marks the preview partial.
- **Partial pages.** Rows that could not be read in time are left out, and the sheet says "Some of this page could not be read in time."
- **SoundCloud sets.** An album, EP, single or compilation set lands as an album. A playlist lands as loose tracks, each with its own artist.
- **Formats.** A Bandcamp free download in ALAC, WAV or AIFF is skipped for the FLAC.
- `on.soundcloud.com` short links are not accepted.

### Mixes and radio shows

Mixcloud and HearThisAt (kind `mix`), NTS and BBC Sounds (kind `radio`), and any SoundCloud track longer than 20 minutes are one long file, not a song.

```text
Mixcloud, HearThisAt, NTS, BBC Sounds, a SoundCloud track over 20 minutes
        |
        v   kind mix or radio: no Deezer tidy-up, no lyrics, no MusicBrainz
<music root>/Mixes/<uploader>/<YYYY-MM-DD> - <title>.<ext>
```

- **Kind is per recording.** A SoundCloud profile can list songs and mixes side by side. The cut-off is the row's `mix_after` in `backend/core/sources.py`.
- **Layout.** `Mixes/` sits beside `Podcasts/` in the chosen music root.
- **Date.** The site's upload or broadcast day, else the day the download finished.
- **Tags.** The uploader is the artist and album artist. The album is the show when the site names one, else the uploader. Genre is `DJ Mix` or `Radio`. HearThisAt and BBC Sounds name no uploader, so the name comes from the address or is "BBC Sounds".
- **Time limit.** The same long limit as an episode.

| Site       | Pages taken                                                                                            | Notes                                                                                                                       |
| ---------- | ------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------- |
| Mixcloud   | a show, `/<user>/playlists/<name>/`, a user's page and `/uploads`, `/favorites`, `/listens`, `/stream` | `/live/...` is refused. A large account does not list inside the time limit; a small one does.                              |
| NTS        | `/shows/<show>/episodes/<episode>`                                                                     | Plays the Mixcloud or SoundCloud copy the page points to. `/1` and `/2` are the live channels and are refused.              |
| HearThisAt | `/<user>/<track>/`                                                                                     | Plays the file the DJ uploaded.                                                                                             |
| BBC Sounds | `/programmes/<id>` and `/sounds/play/<id>` on `bbc.co.uk`                                              | `bbc.com`, `/iplayer/`, `/news/` and `/sport/` are refused. Audio only, so a video programme fails instead of saving video. |

- **A large list page** always runs out of time, and a retry cannot help. The sheet says "<site> took too long to list this page. Paste one show or track instead." One recording that runs out says "<site> took too long to answer. Try again."
- **Outside the country.** BBC Sounds outside the UK fails with `GEO_RESTRICTED`, and the sheet says so before anything is queued. It is not retried and never pauses a source.
- The source probe has no rows for these four sites. They carry other people's copyrighted work with no licence to point to.

How these work inside is in [architecture](architecture.md).

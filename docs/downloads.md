# Downloads

Musimo saves songs, albums, whole artists, podcast episodes and pasted links into your music folder. Each download is a job on a queue that survives a restart. Where the audio comes from is in [download sources](download-sources.md).

```text
track row · album · artist sheet · pasted link · podcast episode
        |
        v
queue ---> Match ---> Download ---> Convert ---> Tag ---> Move into the library
        |
        v
In library: playable at once, no scan needed
```

## User flow

1. Open a track's options (the kebab) and choose its format and destination.
2. Press its download arrow. The tooltip names the destination and format first.
3. Follow it on the floating queue button (shown while a download is active) or the Downloads page.

- **Badges.** "In library" (exact match), "Another edition in library (album name)", "Queued" or another job stage, and "Downloaded earlier".
- A finished download or a holding shows In library and no arrow.
- **A softer match** (ISRC, MusicBrainz id, or artist, title and length, also on another album) keeps the arrow. The arrow asks first, in a dialog titled Already in the house:
  - Use the house copy: keeps the existing file, adds no job.
  - Save another copy: queues a download and leaves the existing file alone.
  - Cancel or Escape: nothing is queued.
- **Album and artist downloads** do not ask per track. They skip certain matches and holdings as owned, and say how many softer matches to download one at a time.
- **Album page.** One button: Download album, Download missing (n), or a disabled Download album when you own it all. Edition matches get their own line: "N tracks have another edition in your library". The page says once where files land and in what format.
- **After a failure** the arrow becomes Retry, with the reason in its tooltip.
- Album and artist downloads: see [search](search.md#artist-downloads).

### Formats

- Original is the default. AAC stays M4A. Opus is remuxed into an Opus container without re-encoding.
- Other formats convert only when needed: AAC and Opus at 160 kbps, MP3 at 320 kbps.
- Conversion cannot improve a lossy source. Choosing FLAC or 320 kbps does not make a lossy file better.
- A finished job shows the codec and bitrate measured from the downloaded file. Missing 256 kbps AAC on an anonymous YouTube account is not a converter fault.
- Custom quality presets do not exist yet.

### Check match

- A lower-confidence match gets a "check match" flag. Its top three candidates link to their own pages, and each row names its site.
- When every candidate is rejected, the job keeps up to three of the right length. Nothing downloads until you pick one.
- Pause before picking another match. A correction after the download writes a new file and keeps the old one.
- Copy path works. Opening a folder on a remote Docker host does not.

## Downloads page

The page draws both layouts from the same queue. The finished tabs (Done, No match, Errors, History) are the same in both. The header and the queue differ.

```text
Classic                                      Listening room
Downloads                                    Downloads
3 downloading · 2 queued · saving to /music  [ACTIVE 5][NO MATCH 2][DONE TODAY 2][NEEDS YOU 2]
[Parallel downloads 2][Pause all][Cancel queued][⚙]   Saving to /music as M4A · 2 at a time
Queue 5 | Done 2 | No match 2 | Errors 2 | History    [Pause all][Cancel queued][History]
┌ Mordechai  1 of 5 done ▮▮▯▯▯  [pause][x] ┐   ┌ Mordechai  1 of 5 done ▮▮▯▯▯ [pause][x] ┐
┌ Pelota  Converting ━━━━──── from YouTube ┐   │ 02 Pelota      Converting  ▬▬▬▭▭  [⏸][x] │
┌ Time    Downloading · 62% ━━━──          ┐   │ 04 Dearest A.  Failed at download ▬▬▭▭▭ │
```

- **Header.** Where files go and in what format, the Parallel downloads chip (Classic only, saved to Settings), Pause all and Cancel queued. The Listening room's four tiles are tabs: Active, No match, Done today and Needs you (errors).
- **Queue.** Classic shows one card per job with the stage, a bar, the source, attempts and speed. The Listening room groups jobs by album or artist download, with a segment per track and "N of M done". Both have pause or resume and cancel per job and per group.
- **The five steps** are Match, Download, Convert, Tag and Move. A paused or waiting job shows no step, and the words carry the state ("Paused", "Retrying at 14:02").
- **Done.** Path, match badge, source, codec and bitrate, Play and Clear. Clear all finished asks first, then hides every done, failed and cancelled card. They stay in History.
- **No match.** These are not errors. Each card says why, shows a chip per source that sent near matches ("YouTube · 2 near"), and has Pick a match, Retry and Dismiss.
- **Errors.** Grouped by cause, biggest first. Each group has the hint and a fix link. Retry all restarts every real failure and leaves no-match tracks alone.
- **History.** Search, From and To dates, 100 rows a page, a heading per day. Each row opens to the path, matches and tool output. There is no filter by outcome.
- Each tab says "Showing the latest N below" when there are more than it loaded. Clearing only hides a job, so History keeps it.
- A queue command that fails shows as a toast.

## Catalog source order

Moved to [download sources](download-sources.md#catalog-source-order).

## Pasted links

Moved to [download sources](download-sources.md#pasted-links). The review sheet is in [search](search.md#pasted-links).

## Files and tags

- Choose a writable music root in [Settings](settings.md#download-settings).
- Work happens in `<root>/.musimo/<job id>` on the same drive. Only a checked, tagged audio file moves into the library.
- **Existing audio, artwork and lyrics files are never overwritten.**
- A failed job's folder stays, so Retry can resume. Cancel removes it.
- A song you already downloaded, or an identical file, is reused and recorded as a holding. Nothing is copied.
- Tags come from Deezer: title, artist, album, numbers, date, genre, label, ISRC, barcode and contributors. MusicBrainz IDs are added when the match is unambiguous. Cover and lyrics are embedded, and synced lyrics also write an LRC file. Existing folder artwork is kept.
- A slow catalog lookup delays the tags, not the download. Past its time limit the card says "Catalog details unavailable", the file is still saved and the album-artist folder is Unknown.
- A finished file is indexed as soon as it lands, so you can play it at once.

## Controls and failures

- **Options popup.** Each song's three-dot button opens download options. Click outside, press Escape or scroll to close it.
- **Parallel downloads.** `concurrency` in Settings (range and default in `backend/core/models.py`).
- **Pause between groups.** Off until `pace_tracks` and `pace_minutes` are both above 0. Then that many tracks finish (failed and cancelled ones do not count), and the queue waits that many minutes. The wait survives a restart, and the Downloads page says when the next ones start.
- **Pause** stops the worker, and resume keeps usable partial files. Paused state survives a restart. A job stopped by a crash goes back on the queue.
- **Cancel** removes the job's staging folder. Cancel after the file has landed keeps the file.
- **Retry** restarts a failed or cancelled job and resets its attempt count.
- **Automatic retries.** Network, rate-limit, timeout and name lookup failures retry by themselves with a growing wait, up to `max_attempts`. Disk, permission, tagging, conversion and match failures need you.
- **Paused sources.** Three blocking errors in a row (`SOURCE_BLOCKED`, `POT_MISSING`, `JS_RUNTIME_MISSING`, `COOKIES_EXPIRED`) pause that source only. The Downloads page shows a line per paused source with "Try <site> again". A finished download from the source resets its count. `RATE_LIMITED`, `CONNECTION_FAILED`, `LOOKUP_FAILED`, `GEO_RESTRICTED` and `AGE_RESTRICTED` never count. Podcast hosts never pause.
- An album whose catalog track list is incomplete fails before any job is made. Retry once the catalog recovers.

## Error codes and recovery

A failed download shows a plain hint and a link to the fix. The `SOURCE_BLOCKED`, `RATE_LIMITED`, `NO_MATCH` and `GEO_RESTRICTED` hints name the job's site. The table shows the YouTube wording, and BBC Sounds for `GEO_RESTRICTED`. The source of truth is `backend/core/errors.py`.

| Code                 | Hint                                                            | Fix link                       |
| -------------------- | --------------------------------------------------------------- | ------------------------------ |
| `DEST_UNWRITABLE`    | The destination folder is missing or not writable.              | Settings → Destination         |
| `DISK_FULL`          | Less than 128 MB is free on the destination drive.              | Diagnostics → Check disk space |
| `MOVE_FAILED`        | The file could not be moved to its final location.              | Settings → Naming template     |
| `SOURCE_BLOCKED`     | YouTube is blocking requests. Check credentials and tools.      | Diagnostics → Check sources    |
| `RATE_LIMITED`       | YouTube rate limit reached. Wait before retrying.               | Diagnostics → Check sources    |
| `POT_MISSING`        | The PO token is required for YouTube downloads.                 | Diagnostics → Check sources    |
| `JS_RUNTIME_MISSING` | Deno is required for extracting YouTube metadata.               | Diagnostics → Check sources    |
| `COOKIES_EXPIRED`    | YouTube cookies have expired or are invalid.                    | Settings → Sources             |
| `AGE_RESTRICTED`     | YouTube wants a sign-in to confirm this video's age.            | Settings → Sources             |
| `CATALOG_FAILED`     | The music catalog could not be reached.                         | Diagnostics → Check sources    |
| `CONNECTION_FAILED`  | The connection dropped before the site answered.                | Diagnostics → Check sources    |
| `LOOKUP_FAILED`      | The site's name could not be looked up. It will be tried again. | Retry button                   |
| `TRANSCODE_FAILED`   | FFmpeg could not convert the audio to the target format.        | Settings → Output format       |
| `TAG_FAILED`         | The audio file could not be tagged with metadata.               | Settings → Output format       |
| `NO_MATCH`           | No matching recording was found on YouTube.                     | Job card → Pick a match        |
| `DURATION_MISMATCH`  | The downloaded audio length differs from the catalog.           | Job card → Pick a match        |
| `LIVE_STREAM`        | Live streams never finish, so they can't be saved.              | None, clear the card           |
| `GEO_RESTRICTED`     | BBC Sounds only plays in the UK, and this server is not there.  | None, clear the card           |
| `SITE_NOT_ALLOWED`   | The link led to a site Musimo does not download from.           | None, clear the card           |
| `TIMEOUT`            | The download stage timed out before completing.                 | Retry button                   |
| `DOWNLOAD_FAILED`    | The download stopped without a specific cause.                  | Retry button                   |
| `INTERNAL_ERROR`     | An unexpected error occurred during processing.                 | Report with tool output        |

- `POT_MISSING`, `JS_RUNTIME_MISSING`, `COOKIES_EXPIRED` and `AGE_RESTRICTED` name YouTube's own tools. Any other site gets `DOWNLOAD_FAILED` instead. So does a podcast host's block or rate limit.
- A download that finished with library or artwork warnings shows the count in its heading ("opus · 161 kbps · 2 warnings"). It is not marked as failed. A job's notes, such as where a pasted link's tags came from, are not counted.

Tests and timings for downloads are in [measurements](measurements.md) and [testing](testing.md#reliability-and-indexing-checks). Internals are in [architecture](architecture.md).

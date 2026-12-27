# Troubleshooting

Start at the Diagnostics page: it checks library roots, the destination (with a write test), the last scan, the player, the YouTube helper and the last download. A failed write test says whether Musimo is not allowed to write, the folder is read-only or the disk is full. Any other cause is in the server log.

## The page does not open

Check Docker, `docker compose ps`, the bind address and port, and the service logs. A loopback bind cannot be reached from another device.

## Search works but downloads fail

Search and audio come from different places. Read the failed job's stage and error code. Each failed job shows a plain hint and links to its fix. Do not keep retrying a blocked source.

| Symptom (error codes)                                                                                                                             | Where to look                                           |
| ------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| No match, or the length is wrong (`NO_MATCH`, `DURATION_MISMATCH`)                                                                                | The job card: pick another candidate                    |
| YouTube refuses or a tool is missing (`SOURCE_BLOCKED`, `RATE_LIMITED`, `POT_MISSING`, `JS_RUNTIME_MISSING`, `COOKIES_EXPIRED`, `AGE_RESTRICTED`) | [YouTube downloads fail](#youtube-downloads-fail) below |
| Cannot write the file (`DEST_UNWRITABLE`, `DISK_FULL`, `MOVE_FAILED`)                                                                             | Diagnostics write test, Settings destination and naming |
| Convert or tag step fails (`TRANSCODE_FAILED`, `TAG_FAILED`)                                                                                      | Settings output format                                  |
| Network trouble (`CATALOG_FAILED`, `LOOKUP_FAILED`, `CONNECTION_FAILED`, `TIMEOUT`)                                                               | Diagnostics sources, then retry                         |
| Can never be saved (`LIVE_STREAM`, `GEO_RESTRICTED`, `SITE_NOT_ALLOWED`)                                                                          | Clear the card                                          |

Every code and its fix: [Downloads](downloads.md#error-codes-and-recovery).

## YouTube downloads fail

Start the helper with `docker compose --profile youtube up -d --wait`. Then read the failed job's stage and error beside Diagnostics.

- **Video unavailable:** try a second video you know plays. One removed video does not mean your setup is broken.
- **`POT_MISSING` or SABR warnings:** check the bgutil helper is running. Keep the warnings: they can explain missing audio formats even when nothing throws.
- **`JS_RUNTIME_MISSING`:** check Deno and yt-dlp-ejs in Diagnostics. Deno without the solver scripts is not enough.
- **`COOKIES_EXPIRED`:** replace the cookie file in Settings, Sources. Do not pull cookies from a browser automatically or print them in logs.
- **`AGE_RESTRICTED`:** YouTube wants a signed-in age check for that one video. Paste a Netscape cookies.txt from a signed-in youtube.com session under Settings, Sources, YouTube cookies. This does not pause YouTube.
- **`SOURCE_BLOCKED` or `RATE_LIMITED`:** pause that source, respect Retry-After and wait. Lower concurrency if it keeps happening.
- **`TIMEOUT`:** check which stage timed out (lookup, match or transfer). Retry only that stage.

Keep yt-dlp's default client choice. The image pins yt-dlp and bgutil, so update them through a new, tested image. The Python plugin `bgutil-ytdlp-pot-provider` and the helper image run the same version, 2.0.2 (`pyproject.toml`, `compose.yaml`). The Docker helper has no published port.

Upstream references: [EJS](https://github.com/yt-dlp/yt-dlp/wiki/EJS), [PO tokens](https://github.com/yt-dlp/yt-dlp/wiki/PO-Token-Guide), [bgutil provider](https://github.com/Brainicism/bgutil-ytdlp-pot-provider).

## Library badges are wrong or missing

Check the mounted roots, the scan status and the tags. Rescan after changing a mount. Matching tries, in order: completed downloads, ISRC, MusicBrainz ID, then artist, title and length. A different edition (same artist and title, other album) shows the album it matched. Unreadable files or incomplete catalog track lists give partial results.

## New files do not appear

Check the folder is mounted and listed in `MUSIMO_LIBRARY_ROOTS`. Switch to polling if file events do not cross the mount ([Windows and network mounts](install.md#windows-and-network-mounts)). Wait for the scan to finish. A finished download is indexed as soon as it is in place.

## Settings are locked

An environment value set them on the first start. Editing `.env` later does not unlock them. Settings shows where each value came from. See [Configuration](install.md#configuration).

## A preview is silent

Check Play, mute, the volume slider and the browser's sound settings for the site. An expired clip link needs the track picked again. Some results have no preview.

## Idle CPU is high

Check for running scans and jobs, and the polling interval. Frequent scans over Windows or network mounts cost CPU, on the host as well as in the container. Raise `MUSIMO_POLL_INTERVAL_SECONDS` for a large library ([Windows and network mounts](install.md#windows-and-network-mounts)). [Measurements](measurements.md) has the open targets.

## Live updates fail behind a proxy

Turn off buffering and caching for `/api/events`, allow long responses, keep the Host and scheme, and trust only the real proxy. See [Live updates behind a proxy](reverse-proxy.md).

## Report a problem

Include the version, OS, Docker and Compose versions, the screen, steps to repeat it, what you expected and what happened. Share a short error excerpt. Remove credentials, signed URLs, private hosts, usernames and local paths first.

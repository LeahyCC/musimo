# Measurements

Run date: 6 September 2026 HST. Host: Windows desktop, Docker Desktop Linux/amd64. Experimental raw data initially lives in `.research`; final summaries are copied to `docs/evidence`.

## Local player baseline, 13 October 2026

`scripts/player_benchmark.py` ran in a disposable Linux container on Docker Desktop/WSL2, Python 3.14.8, against the player at `38470ef`. Generated tagged WAV files form 50-track albums and ten albums per artist. Each operation gets a fresh Player instance for its cold read, followed by one warm read. These are single samples of service calls, not HTTP latency or percentiles. Cold means an empty player cache; the filesystem cache is already warm from scanning.

| Operation              | 2,000 files, cold / warm | 50,000 files, cold / warm |
| ---------------------- | ------------------------ | ------------------------- |
| Build view             | 57.21 / 0.28 ms          | 1,937.79 / 0.36 ms        |
| Restore 500-song queue | 144.49 / 0.91 ms         | 1,824.08 / 1.99 ms        |
| First 50 albums        | 72.58 / 0.27 ms          | 1,613.65 / 2.24 ms        |
| First 100 tracks       | 63.06 / 0.80 ms          | 1,842.29 / 47.31 ms       |

Process peak RSS was 65.30 MB and 371.39 MB respectively. This includes fixture creation, scan and successive player instances, not just one view's retained memory. Files have no artwork, so this does not measure large image transfers or a mixed personal library. The real library remains unmeasured.

The 50,000-file result justifies a bounded queue lookup before a wider browsing rewrite. Preserve these fixtures for the before/after comparison. Run `uv run python -m scripts.player_benchmark --files 2000 --output runtime/player-benchmark.json`; use `--files 50000` for the larger sample. Peak RSS is reported on Linux and macOS, and explicitly unavailable on Windows.

## Completed research checks

- the library ping: 0.63.2, 82 ms in an unauthenticated request. This confirms version/reachability only.
- the library database: 2,738 media files, one library, counted read-only.
- Watcher: live log entries showed scans triggered and completed on the same date.
- Direct Deezer search: one request, 583 ms. Track details: one request, 499 ms. Neither sample is a p95.
- First container Deezer run: 60/60 requests succeeded at roughly 9.5 starts/second. This is not a discovered hard limit.
- First worker microbenchmark: cold import 252 ms; ten fresh child imports median 240 ms; warm YoutubeDL construction mean 27 ms; idle-child SIGTERM 3.35 ms. Repeat: 312 ms / 216 ms / 28 ms / 3.28 ms respectively. These exclude network work and active downloader cancellation.
- Initial upstream fixture `BaW_jenozKc`: three unavailable responses, then stopped. An unavailable fixture is not a source outage.

## Transport experiments and remaining measurements

- Replacement fixture: official Blender Big Buck Bunny (`aqz-KE-bpKQ`), full audio download with pinned Deno/EJS/bgutil, no cookies: **50/50 succeeded**, median **3.978 s**, p95 **5.751 s**. One sequential worker, one-second waits, fresh output paths and process per trial, cache disabled, zero retries. This is a repeated-fixture transport result, not a 50-distinct-track music study.
- Internet Archive, 19 September 2026 (HST), yt-dlp 2026.8.19, native downloader, no cookies: `scripts/source_probe.py --site-list --only archive` made **1 attempt and it succeeded in 3.307 s**. The URL was one MP3 track (about 1.9 MB, 69 s) of the Open Goldberg Variations, a CC0 release of Bach's Goldberg Variations. One attempt gives no median or p95, and the YouTube entry of the site list was not run because it needs the PO token provider. The link case of `scripts/download_smoke.py` then took the same item through resolve, queue, the real worker, tagging and indexing in **5.047 s**, and the resolver listed 32 entries for the 32 tracks.
- Indie sites, 19 September 2026 (HST), yt-dlp 2026.8.19, native downloader, no cookies: `scripts/source_probe.py --site-list --only <site>`, **one attempt each**, so no median or p95. Bandcamp succeeded in **7.447 s** (a 60 s track the artist offers as a free download, taken as FLAC), SoundCloud in **6.300 s** (160 kbps AAC), Audius in **4.282 s** (a 274 s track, 320 kbps MP3, 320,089 bps measured) and Jamendo in **20.521 s** (a 210 s FLAC of 460,687 bps). Audiomack was tried the same day and failed in 1.598 s (yt-dlp stops with "Failed to parse JSON"); that site was later removed. The URLs and why each is safe to use are in `scripts/source_probe_sites.json`; the YouTube entry was not run. The `bandcamp` case of `scripts/download_smoke.py` then took one track of a 60 track album through resolve, queue, the real worker, tagging and indexing in **15.203 s**, one attempt, giving a 60 s FLAC of 1,266,301 bps tagged with album, artist, album artist, date, track 3 of 60 and an embedded cover. See [more sources](history/more-sources.md#indie-sites-checked-for-real).
- Requested 50 distinct music downloads and real format ceilings: not yet established. One repeated film is not that sample.
- Premium-format behaviour: no Premium cookies supplied.
- Live transfer cancellation: one throttled sample per method. Child SIGTERM 7.351 ms; running Future refused cancellation, cooperative hook stopped the thread in 42.849 ms. This does not measure a socket stall or an eventual scheduler's UI acknowledgement. [Raw results](evidence/cancel.json).
- aria2 A/B: five paired alternating-order trials per downloader, full 10.2 MB fixture, fresh process/extraction, no retries/cache, ten successes. Median native 4.201 s; aria2c 12.933 s. [Raw results](evidence/aria2.json).
- Resolver precision on 100 independently labelled tracks: not measured; no reference corpus yet.
- Full 50k tag scan, 12-track album timings and end-to-end public-domain tagging test: require later phases.
- arm64: image design targets it; native amd64 validation does not prove arm64 correctness.

Every unavailable metric must be printed as NOT IMPLEMENTED or NOT MEASURED by the release benchmark, never zero or PASS.

## Phase 2 container checks

The live scanner indexed **2,770 files with zero errors** from the verified Windows library mounted read-only. This filesystem count is separate from the earlier 2,738-row the library database snapshot. A subsequent unchanged-file scan took **23.8 seconds**. The initial scan was interrupted by an application rebuild, so no uninterrupted cold-scan duration is claimed.

Live track, album and artist search, year hydration, album detail, artist discography, Deezer preview HTTP range access, an iTunes fallback lookup and route reloads passed. A real library recording, 1991's “Chant”, returned an owned badge. Eight Python tests, strict typing and the React production build passed. A restart with an SSE stream held open took **2.97 seconds**; settings and event replay survived it. Browser rendering, keyboard interaction and audible playback were not exercised.

The first batched ownership query took too long because SQLite selected a broad join. Separate indexed identity joins reduced the final **50-track badge lookup p95 to 0.48 ms** and **cached search HTTP p95 to 2.81 ms** over 50 requests. Seven uncached searches after that change had median **399.43 ms**, p95 **559.34 ms**. Three additional searches were already cached and excluded from the cold sample. The cold 400 ms p95 target remains unmet. These HTTP timings exclude the 200 ms debounce and browser rendering. [Final search evidence](evidence/phase2-final-search.json).

Native filesystem events did not report a host-created fixture within 12 seconds on Docker Desktop. An initial five-second polling trial detected addition in **2.44 seconds** and deletion in **5.00 seconds**, one sample each. That setting used **7.67% of one CPU core** over a 15-second idle sample, so the shipped default was increased to 60 seconds. The default interval is now 300 seconds. The generated fixture was removed and the index returned to 2,770 files. [Watcher evidence](evidence/phase2-watcher.json).

With 60-second polling and a lighter HTTP health probe every 30 seconds, a final 60-second idle sample used **1.463% of one CPU core** and **53.51 MiB anonymous resident memory**. CPU improved but still misses the 1% target. This is one short sample, not a sustained resource qualification. [Resource evidence](evidence/phase2-final-resources.json).

Known remaining acceptance work: cold-search latency, sustained idle CPU, browser-level interaction and first-paint timings, album cold/prefetched latency distributions, and the 50k-file index test. Download transport and resolver precision remain gated separately in later phases.

## Phase 1 container checks

The main Docker container built and became healthy. React production compilation, Python strict typing, ruff and two focused test cases passed. The actual HTTP smoke test passed: all five application routes, validated writes, cross-origin rejection, snapshot cursor consistency, Last-Event-ID precedence, cursor reset and JSON export. A container restart preserved both the saved value and replayable event. The runtime application process runs as UID 1000; Docker's small init process retains root.

An open SSE stream initially held shutdown until Docker's stop timeout. After bounding uvicorn's graceful shutdown to two seconds, the controlled restart with a real stream held open completed in **2.99 s** and replay still passed. The smoke script now covers this regression. This timing includes Docker restart overhead and is not a browser-render/reconnect p95.

50 direct requests per HTTP endpoint: snapshot p50 **1.07 ms**, p95 **1.34 ms**; health p50 **1.09 ms**, p95 **1.58 ms**; settings p50 **1.04 ms**, p95 **1.24 ms**. These exclude browser rendering and proxy transport. Raw results: [phase1-benchmark.json](evidence/phase1-benchmark.json).

One Docker stats sample after startup reported **38.32 MiB**, **0.15% CPU**. This is container accounting, not a sustained RSS/CPU acceptance test. The live Diagnostics Deezer test succeeded in **518.3 ms**. The second research Deezer run succeeded 60/60, median **421.375 ms**, p95 **515.61 ms**.

Reproduce the source transport experiment using the main image with the helper profile enabled and `scripts/source_probe.py` mounted into an isolated `docker compose run --rm --no-deps` container. Pass `--output` to a separate evidence directory; the script uses temporary media paths and no browser credentials. The public fixture may become unavailable, as the original upstream test fixture did.

Known development-tool notices: this Windows user's npm config contains an unsupported `node-linker` key; it was not changed. The current Starlette TestClient warns that its httpx adapter is deprecated in favour of httpx2. Tests pass today; the actual-container smoke test also passes independently of TestClient. Native arm64 and visual browser interaction testing have not been performed. Prettier and `@trivago/prettier-plugin-sort-imports` are installed under `frontend`. The repo-root `.prettierrc.yaml` loads the plugin from that folder so format-on-save and `npm run format:check --prefix frontend` resolve it. `singleAttributePerLine` is off so JSX stays readable on GitHub. ESLint adds the blank lines Prettier will not insert, via `@stylistic/padding-line-between-statements`. It parses TypeScript with Babel because typescript-eslint does not support TypeScript 7 yet. Type checking stays with `tsc`.

## Phase 3 download checks

Public-domain music fixture: 2.852 seconds from HTTP transfer through the regular resumed worker, tagging, atomic publication and immediate local indexing. the library’s Windows watcher indexed the U.S. Navy Band recording with its written title and artist. Actual audio packet bitrate: 342,624 bps Vorbis, duration 78.263 seconds. This fixture uses Wikimedia transport; it does not measure YouTube music matching. See [fixture evidence](evidence/phase3-public-domain.json).

The real YouTube worker downloaded the verified open-film fixture as Opus at 125,785 bps. Pause acknowledgement took 10.44 ms and worker stop completed in 26.4 ms. Paused state survived a container restart. Killing the container after the first 1,024 bytes then restarting recovered the same job to completion. See [pause](evidence/phase3-pause.json) and [recovery](evidence/phase3-recovery.json).

The required 100 independently labelled music candidates, large music-batch throughput and native arm64 measurements remain open. Earlier search and idle-resource misses remain open too.

## Reliability and indexing, 7 September 2026

The focused fixes cover repeated stop commands interrupting cleanup, resume during pause leaving work stranded, incomplete albums being partially queued, staging files entering the library index, scan pruning racing with publication, and native WAV/AIFF tags being read as blank. Rescanning repairs previously cached blank WAV/AIFF tags. The scanner also skips an unnecessary full text-index search before inserting each new path.

On 28 September 2026 the live library (22,349 files on the Windows music mount, poll mode) took 163.5 seconds for one unchanged walk, and the walk held its lock the whole time. A new album folder started another full walk. A download that finished during the walk stayed on `scanning` until the lock was free: "Its Time (Re-Release)" entered scanning at 08:12:01Z and done at 08:14:49Z. The next walk started in that same second. Publication now indexes the one file on the in-progress generation, and a new folder does not start a walk.

The synthetic 50,000-file cold scan took **208.913 seconds before** and **44.668 seconds after** the fixes (an earlier fixed run took 45.363 seconds). Each file is a generated 0.1-second WAV with a distinct title, stored in folders of 50 on Linux container storage. The baseline counted the files but failed ownership validation because the tags were blank. Both fixed runs indexed all 50,000 files without errors and passed ownership checks. Final unchanged scans took 31.359 and 29.102 seconds. Fifty batched lookups of 50 owned tracks had median 0.28 ms and p95 0.35 ms. These are synthetic scans, not a mixed personal library or Windows bind-mount qualification.

A 12-track generated Opus batch, concurrency three, completed after resume in 4.333 seconds on Windows and 3.691 seconds on Linux. Both runs verified pause/worker exit, paused state after reopening the database, an injected transient failure followed by automatic retry, exact tags/hashes, immediate indexing and no duplicate downloads on resubmission. Linux pause acknowledgement was 21.35 ms; all workers had stopped by 27.31 ms. These are single runs of one-second generated tones through real worker processes, excluding provider transport.

A separate Docker SIGKILL interrupted three active workers in a twelve-track MP3 batch. The same twelve jobs finished and were indexed within 6.163 seconds of restarting, with no duplicate files and matching stored hashes. Its source was twelve generated 30-second tones. This checks process/container recovery, not interrupted network downloads; the earlier Phase 3 transport experiment covers that separately.

The existing [public-domain U.S. Navy Band fixture](https://commons.wikimedia.org/wiki/File:Star_Spangled_Banner_instrumental.ogg) took 3.349 seconds through HTTP transfer, worker preparation, tags, publication and local indexing. A separate Windows the library 0.63.2 instance watched the isolated output folder and imported the correct title and artist. The live library and its services were not changed.

The live catalog baseline still missed the cold-search target: ten distinct uncached queries had median 407.61 ms and p95 597.71 ms. Fifty cached requests had median 2.83 ms and p95 3.52 ms against an empty test library. These HTTP timings exclude the browser debounce and rendering, and the catalog code did not change. Final foundation snapshot HTTP p95 was 1.42 ms over fifty requests.

Validation passed: **41 Python tests on Windows 3.14 and Linux 3.12**, 74.47% branch-inclusive backend coverage, **60 browser checks** across Chromium, Firefox, WebKit and mobile Chromium, strict types, lint, formatting, frontend production build and dependency audits. The isolated HTTP/SSE smoke passed, including a 0.98-second restart with an open event stream. [Evidence](evidence/reliability-2026-09-07.json) contains the recorded results; [Testing and CI](testing.md#reliability-and-indexing-checks) has the commands.

Still open: independently labelled music-match accuracy, fifty distinct permitted music downloads, provider album throughput, a mixed-format 50k host library, sustained idle-resource acceptance and native arm64. The cold-search target remains unmet. Earlier phase notes above describe their original checks; the browser and synthetic-index work here supersedes those specific missing checks.

## Release continuation, 7 September 2026

The live database was inspected read-only. It held **58 NO_MATCH jobs across 45 distinct tracks**, and none retained review candidates. The worker now preserves up to three duration-valid rejected candidates when automatic matching fails, without selecting or downloading one. A focused regression test confirms the candidates remain available for manual listening and selection.

A reproducible corpus now contains **100 distinct MusicBrainz recordings** paired with public YouTube references through unique Wikidata recording and video identifiers. Live `ytsearch8` results supply the saved candidates. The corpus includes 63 ambiguous-title cases, 13 live decoys, 9 instrumental decoys, 6 cover decoys, 6 remix decoys, 3 karaoke decoys and 7 explicit version targets. The linked reference appeared in search for 69 cases, ranked first for 28 and ranked in the accepted top three for 36. These are retrieval diagnostics, not precision. Independent listening labels are pending, so accuracy is **NOT MEASURED**. See [review method](match-review.md), [corpus](evidence/match-review-corpus.json) and [benchmark result](evidence/match-benchmark.json).

SoundCloud match precision is **NOT MEASURED**. `scripts/match_benchmark.py --source soundcloud` now exists and reads a case's `soundcloud_candidates` and `ground_truth.soundcloud_ids`, but the 100-case corpus holds YouTube rows only, so there is nothing to score yet. The SoundCloud thresholds (0.70 to accept, 0.90 for "check match") are chosen, not measured, and the setting that uses them is off by default until they are.

Ten distinct cold catalog searches against an isolated empty test library had median **416.95 ms** and p95 **496.56 ms**. The provider dominated at median **410.30 ms** and p95 **479.55 ms**. Queue, catalog parsing and library lookup each stayed below 1.2 ms p95. Fifty cached requests had p95 **3.05 ms**. In Chromium, debounce-to-request p95 was **228.1 ms**, response-to-paint p95 was **61.1 ms**, and total input-to-paint p95 was **792.0 ms**. The server's 400 ms cold target remains unmet, but no local queue, parsing, index or cache bottleneck was demonstrated. See [HTTP timing](evidence/release-search-timing.json) and [browser timing](evidence/release-search-browser.json).

The production image built for `linux/arm64` under QEMU, booted as `aarch64`, became healthy and passed all **41 backend tests** with Python 3.14.7. FFmpeg and native AArch64 Deno also ran. Native ARM hardware and performance remain **NOT MEASURED**. See [ARM64 evidence](evidence/arm64-emulated.json).

With zero active jobs, 120 read-only samples of the live container over **737.9 seconds** averaged **2.349% of one CPU core**, with **12.56% p95**. This fails the 1% idle CPU target with the deployed 60-second polling watcher. Sixty cgroup anonymous-memory samples over 308.2 seconds averaged **82.77 MiB** with **82.97 MiB p95**, passing the 150 MiB target. See [resource evidence](evidence/release-idle-resources.json).

The intended Windows index currently contains **3,681 files**, not a representative mixed-format 50,000-file set. No real files were copied or changed, and no result is claimed for that gate. Fifty distinct permitted music downloads and representative provider album throughput also remain **NOT MEASURED** because no reviewed rights-safe source set was available. Generated tones, repeated film downloads and the single public-domain recording were not counted.

## Large library, 3 October 2026

Read-only checks against the live database (31,039 indexed files, 52,594 jobs, 147 MB of job JSON). Ownership for 12 tracks took about 750 ms because SQLite walked every Deezer job and parsed its payload. Pinning that join to `(catalog, track_id)` brought the same lookup to 0.2 ms. The queue snapshot took 855 ms for the same reason. Opening Albums walked the library in 829 ms the first time and 15 ms from cache. Opening Tracks took 1,790 ms, then 45 ms. The last library walk reported 115.2 seconds for 30,994 files. The browse cache is three minutes so that walk is not repeated every minute. A typed history search still reads job text.

## YouTube search phrase, 3 October 2026

The 100 songs of the [match review corpus](evidence/match-review-corpus.json) were searched again on YouTube with `"provided to youtube by"` in place of `official audio`, and both result sets were scored by the current matcher. YouTube writes that phrase on every label upload. With no listening labels yet, "own upload" below means the chosen video came from the artist's channel (artist similarity at least 0.8) and its length was within 3 seconds.

| Search phrase                            | Songs matched | Own upload, exact length | Decoy picked | Same video as Wikidata |
| ---------------------------------------- | ------------- | ------------------------ | ------------ | ---------------------- |
| `official audio` (saved corpus rows)     | 78            | 35                       | 0            | 28                     |
| `"provided to youtube by"` (live search) | 89            | 64                       | 0            | 37                     |

Before the new version words (bass boosted, 8D and others) the old rows picked two decoys, a bass-boosted reupload and an 8D edit. The new rows are a fresh search, so part of the gap may be YouTube changing since the corpus was captured. Label channels named `<artist> - Topic` were not given a larger lift: in these results most of them that lost were karaoke, cover or soundalike uploads from a channel called `Release - Topic`, and a larger lift would have picked them. A YouTube Music song search was also tried and dropped, because yt-dlp returns it without artist or length.

# Architecture

Musimo is one Python process, one SQLite file and one React app, all on one origin. This page says how the parts fit. Setup and checks are in [Developing Musimo](development.md).

```text
Browser (React)
  | same-origin HTTP + one event stream (/api/events)
FastAPI, one uvicorn process
  |-- catalog cache ---> metadata and preview providers
  |-- library index ---> music folders
  |-- scheduler -> worker -> staging -> music folders
  |-- music bot -------> Ollama (optional)
  `-- SQLite (WAL) ----> settings, cache, index, jobs, events, player, bot

bgutil helper (no published port)     audio worker (optional, Compose profile)
```

## Stack

- Backend: Python ([versions](development.md#tools)), FastAPI, one uvicorn process, SQLite in WAL mode.
- Frontend: React 19, TypeScript strict, Vite, Tailwind 4. TanStack Router owns URL state, TanStack Query owns server data, TanStack Virtual renders long lists. Dialogs and form controls are native.
- Playback: `PlayerProvider` owns preview and library playback. `PopoutProvider` is a second root context.

The image builds the frontend and serves it from FastAPI, with FFmpeg, Chromaprint, Deno, yt-dlp and the bgutil plugin. Only the listed app paths fall back to `index.html`. PUID and PGID ownership changes apply to application data only. Never recursively chown music.

## Routes

`backend/main.py` installs each module's routes and the same-origin and security-header middleware. The live list is `/openapi.json` (Swagger and Redoc are off).

| Area               | Route prefixes                                                                                                                                                                   | Module (`backend/api/`)                                                      |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| Settings           | `/api/settings`, `/api/youtube-cookies`                                                                                                                                          | `settings_api.py`                                                            |
| Live state         | `/api/snapshot`, `/api/events`, `/api/activity`                                                                                                                                  | `events_api.py`, `activity_api.py`                                           |
| Health             | `/api/health`, `/api/diagnostics`                                                                                                                                                | `diagnostics_api.py`                                                         |
| Search and scan    | `/api/search`, `/api/albums`, `/api/artists/{id}`, `/api/preview`, `/api/deezer-match`, `/api/album-years`, `/api/library` (status, scan, cancel)                                | `search_api.py`                                                              |
| Downloads          | `/api/jobs`, `/api/batches`, `/api/queue`, `/api/history`, `/api/holdings`, `/api/naming-preview`, `/api/artist-batches`, `/api/podcasts`, `/api/podcast-episodes`, `/api/links` | `download_api.py`, `artist_download_api.py`, `podcast_api.py`, `link_api.py` |
| Library and player | `/api/library/{albums,artists,tracks,playlists}`, `/api/library/trash`, `/api/player`                                                                                            | `player_api.py`, `trash_api.py`, `waveform_api.py`                           |
| Names              | `/api/listeners`                                                                                                                                                                 | `listener_api.py`                                                            |
| Music bot          | `/api/music-bot` (see [Music bot API](music-bot-api.md))                                                                                                                         | `music_bot_api.py`                                                           |
| Song analysis      | `/api/audio-analysis`, and `/api/internal/audio` for the worker                                                                                                                  | `audio_analysis_api.py`, `audio_worker_api.py`                               |
| 4A labels          | `/api/label-4a`                                                                                                                                                                  | `label_4a_api.py`                                                            |

Error codes and their hints are in `backend/core/errors.py`.

## Job state machine

```text
queued -> matching -> downloading -> converting? -> tagging -> moving -> scanning -> done
   |          |            |
   +----------+------------+-> pausing -> paused -> queued (resume artifact)
   |          |            |
   +----------+------------+-> cancelling -> cancelled

any active stage -> retry_wait -> queued
any active stage -> failed -> queued (manual retry)
```

- Podcast episodes and pasted links skip `matching`. A catalog track walks `source_order`.
- A pause during tagging never continues a broken partial tag write. Pause survives a restart, and a restart reconciles active stages against the manifest first.
- Three blocking errors in a row pause that one source (`source_control`). `GEO_RESTRICTED` and a podcast host's refusals never count.

## Storage

SQLite, version in `user_version`. `SCHEMA_VERSION` is 15 (`backend/core/store.py`). An older build refuses a newer file: it closes the connection first (so Windows releases the file), then stops. Rolling back needs the backup taken before the upgrade.

One writer connection behind a lock, with `BEGIN IMMEDIATE`. Snapshot data and the event cursor are read under the same lock, and state commits with its event, so nothing is lost between a snapshot and the event stream.

| Tables                                                                                                                       | Hold                                                                                              | Version  |
| ---------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- | -------- |
| `settings`, `job_events`, `activity_state`, `sources_health`                                                                 | Settings with origin and lock, the event log, the activity clear cursor, source test results      |          |
| `search_cache`                                                                                                               | Catalog answers (L2 behind an in-memory LRU with TTL)                                             |          |
| `library_roots`, `library_files`, `library_fts` (FTS5), `library_state`, `library_covers`                                    | The file index and its search, scan state, cover files found while scanning                       | 6, 7     |
| `jobs`, `queue_control`, `source_control`                                                                                    | Downloads (a batch is a `batch_id` in the job payload), global pause and pacing, per-source pause | 4, 5     |
| `holdings`                                                                                                                   | A Deezer track pointed at a file already in the library                                           | 14       |
| `playlists`, `playlist_songs`, `linked_playlists`, `artist_favourites`, `play_queue`, `play_queue_songs`, `library_revision` | The local player                                                                                  | 6, 8     |
| `waveforms`                                                                                                                  | Seek-bar peaks, one row per song (a cache)                                                        |          |
| `library_trash`                                                                                                              | Files moved to a root's `.musimo-trash`                                                           |          |
| `account_tracks`                                                                                                             | A Deezer song kept in a Musimo playlist or the queue                                              | 13       |
| `audio_profile`, `audio_job`                                                                                                 | Song measurements and the worker's queue (see [song characteristics](audio-profile-spec.md))      | 9        |
| `bot_proposals`, `bot_proposal_revisions`, `bot_receipts`, `bot_memory`                                                      | Music bot state (see [Music bot API](music-bot-api.md#storage))                                   | 10 to 12 |
| `listeners`, `listener_plays`                                                                                                | Names, and play counts per name                                                                   | 15       |
| `label_4a_answers` (`backend/library/label_4a.py`)                                                                           | Answers from the blind 4A label page                                                              |          |

Version 15 gives each name their own queue, playlists, Liked playlist, artist stars, play counts and shown-song memory. The first name keeps the data already there. Music files, holdings, downloads and the Deezer cookie stay with the house.

Safe resets (the app refills them): `DELETE FROM waveforms`, and dropping `audio_profile` or `audio_job`. Dropping `library_trash` lifts every trash block.

### Events

Events have increasing IDs and a bounded replay window. A stale or future cursor gets a reset event and must reload the snapshot. One stream per browser tab. Uvicorn's graceful shutdown is two seconds, so open streams cannot hold a restart. Logs and diagnostics exports redact credentials and token-bearing URLs.

### Queue writes

Queue saves coalesce to one active request plus one pending snapshot. `POST /api/player/queue/writer` hands out an epoch, and `PUT /api/player/queue` sends it with a rising sequence. SQLite rejects a stale write with 409 in the same transaction as the replacement, so an older tab cannot overwrite a newer one. A replaced writer must refresh.

## Music bot

```text
routes ──> chat (MusicBot) ──> Ollama
             │
             v
           proposals ──> engine ──> song picking (Selector) ──> store, player, audio profiles
```

The code depends one way, left to right and top to bottom. The chat (`backend/library/music_bot.py`) makes the one model call and hands the engine an intent. The engine (`engine.py`) and the proposals (`proposals.py`) run on the song picking (`Selector` in `bot_select.py`), which reads the library and calls no model. Nothing below the chat imports it, and `tests/test_music_bot_layers.py` keeps it that way. The file list is in [Music bot API](music-bot-api.md#where-the-code-lives).

## Shown-song memory

Moved to [Music bot API](music-bot-api.md#shown-song-memory).

## Song analysis worker

The optional worker never opens SQLite. It leases songs through `POST /api/internal/audio/lease` and posts results to `/api/internal/audio/result`. Both need the bearer token in `MUSIMO_ANALYSIS_TOKEN`. With it empty, or with a browser `Origin` or `Sec-Fetch-Site` header, they answer 404. The token is read once and removed from the environment, so no child process inherits it. It runs under the Compose profiles `analysis` (CPU) or `analysis-gpu` (NVIDIA), and `docker compose up` does not start it. The lease, caps and recipes are in [song characteristics](audio-profile-spec.md#analysis-worker).

## Security boundaries

- Same-origin JSON writes reject cross-origin browser requests. No wildcard CORS. Compose publishes the port on loopback unless `MUSIMO_BIND` says otherwise.
- Secrets come in and are never sent back: the YouTube cookies file, the Deezer cookie, and the Spotify client ID and secret (`SECRET_KEYS` in `backend/core/store.py`).
- Pasted links go through `backend/core/sources.py`: `https` to a listed host only, never an IP host, a user or password, or a non-default port. yt-dlp gets the site's extractors as `allowed_extractors`, so a redirect to an unlisted site fails. The worker checks a job's address against its site, and a job whose site left the table fails with `SITE_NOT_ALLOWED`.
- The browser sends only the link, then a preview token with entry IDs. Titles, file addresses, artwork and output paths come from the server's saved preview. No cookies or yt-dlp options are accepted.

## Library player

Musimo plays the files in its music folders (`backend/library/player.py`). A finished download is indexed by `Library.index_published`, the only step after the file is published. Catalog previews and library playback use separate audio elements, and only one plays at a time. Only the library one goes through Web Audio for the visualizer, because preview media has no CORS headers and would be silenced. See [the player](player.md).

Library pages are served from memory. One `LibraryView` holds every song, album and artist with no play counts, and is rebuilt when `library_revision` moves. Each listener name gets a thin view over it (`backend/library/listener_view.py`) with its own play counts and favourites. Outdated views are dropped before a rebuild starts, because two whole libraries at once is what used to push memory past 2 GB. With no names, the one view carries the counts itself.

## Gapless playback

Two library `<audio>` elements, active and standby (`frontend/src/features/player/`). They sit beside the footer, not inside it, because a phone pauses media in a hidden bar when it locks.

- The standby preloads the next song `PRELOAD_LEAD_SECONDS` before the end. `handover.ts` starts it 40 ms before the end when the stream and library lengths agree within 2 seconds, because `ended` arrives late. Otherwise `ended` does it.
- The wait runs in `handover-worker.ts`, because a hidden tab slows page timers to about one a second. `ended` is always the safety net.
- `track-prefetch.ts` fetches the start of the next songs. The stream answers with `Cache-Control: private, max-age=3600`, so a cached stream can play a deleted song for up to an hour.
- Crossfade (`crossfade.ts`, `fades.ts`) uses equal-power curves on top of volume and ReplayGain. Dropped connections retry in `network-retry.ts`.
- Every store handler runs through `asyncio.to_thread`, which copies the request context, so `current_listener()` works. `run_in_executor` does not: never use it for store calls.
- Player state is in `musimo.*` browser keys. The queue autosaves every 10 seconds of playback and on pause or close.

## Waveform peaks

`GET /api/player/waveform/{id}` (`backend/library/waveform.py`): 800 points from 0 to 1, plus bass, mids and highs for each, from one ffmpeg decode of the file.

- Loudness is in decibels from the loudest point to the quietest 5%. Points more than `MAX_RANGE_DB` down are ignored, so silence before a hidden track does not flatten the music.
- Only a regular file inside an enabled root, never a symlink. ffmpeg's error output is dropped, since it can carry a path.
- One decode at a time with 8 waiting. 404 for no peaks or a timeout, 503 when the line is full.
- Cached in `waveforms` (about 3 KB a song), keyed by a fingerprint of algorithm version, file size and modified time.

## Search and library index

- **Scan** (`backend/library/index.py`): Mutagen tags on a background thread, at startup and then every 30 minutes beside the native watcher. A cancelled or unreadable scan prunes nothing. Symlinks, files outside the root and hidden paths (including `.musimo` staging) are skipped. `MUSIMO_WATCH_MODE=poll` starts no watcher: the scan is the only walk, and it repeats `MUSIMO_POLL_INTERVAL_SECONDS` after the last one ended. Watchdog's polling observer walked the same files again and could not be interrupted, so stopping the app mid-walk ran past Docker's grace period. With no watcher to report deletions, a damaged song does not stop a poll mode scan from pruning; a folder that cannot be listed does.
- **Ownership:** a holding or completed download, then ISRC, then MusicBrainz id, then artist and title with duration within three seconds. Conflicting ISRCs never match through text. One page-wide query, with the history arm pinned to the `(catalog, track_id)` index (a plain join cost about 750 ms for 12 tracks at 50,000 jobs). Never read files while rendering results.
- **Catalog:** limits are in `Catalog.budget` (`backend/integrations/catalog.py`). A request waits for its quota and never skips it. The cache key is request path, query, result kind and page; filters and sort add no entries.
- **Spotify:** a Spotify track search leaves `id` at 0 and fills `spotify_id`. `POST /api/deezer-match` finds the Deezer track by ISRC or by artist, title and duration.

## Download worker

Each job owns a child process group. A job and its event commit in one transaction. A partial unique index stops duplicate active jobs, and bitrate is stored non-null so SQLite's NULL rules cannot open a gap.

- **Source walk.** Only `hand_picked` decides whether a job walks; `selected` just records the automatic pick. Candidate IDs are checked by `CANDIDATE_IDS` (`backend/core/job_models.py`). Codes come from `classify` (`backend/jobs/worker.py`) and `source_code` (`backend/core/errors.py`).
- **Publication.** Staging is `<root>/.musimo/<job id>`. Linux publishes with `renameat2(RENAME_NOREPLACE)`, so a file is never overwritten. The Docker Desktop mount rejects that flag and uses a hard-link fallback. A stored SHA-256 and final path reconcile a crash between publication and completion.
- **Cancel** after publication reconciles instead of deleting the landed file.
- **Metadata** loads while the file downloads, inside `BUDGET_SECONDS` (`backend/integrations/enrichment.py`).
- **Podcasts.** The server looks the episode up again and never takes a file address from the browser.

### Pasted links

- The site table is `backend/core/sources.py`. `match` checks what a browser pastes (https only). `match_entry` also takes `<prefix><id>` forms for the server's own lists and jobs. `host_suffixes` takes `a.b.bandcamp.com` and never `evilbandcamp.com`.
- The resolver (`python -m backend.jobs.resolver`) runs in its own process group, so yt-dlp never loads into the server. Limits are in `backend/jobs/links.py`. A browser that leaves gets 499 and the child is killed.
- Artwork redirects go only to the site's own image hosts, capped by `ART_BYTES`.
- Tidy-up (`backend/jobs/link_tags.py`) and mixes (`backend/jobs/mixes.py`) decide names and folders.

## Settings internals

- **Drafts.** The Server form renders `draft[key] ?? setting.value`, so unsaved edits survive event refreshes. A row changed elsewhere says so and keeps the draft.
- **Readiness.** Settings and Diagnostics both call `systemIsReady` (`frontend/src/features/diagnostics/readiness.ts`), so they cannot disagree.
- **Secret files.** `youtube-cookies.txt`, `deezer-arl.txt` and `spotify-app.json` on the data volume. Startup moves any value from the settings rows into its file and empties the row. yt-dlp writes cookies back, so each worker reads a private copy.
- **Activity.** Clearing the feed (`DELETE /api/activity` with `through`) leaves job history and event replay alone.

## Screens and flow

Classic layout on a desktop:

```text
Musimo      | [ Search music or paste a link                / ]
Home        | persistent source or disk warning, when present
Search      | page title                              actions
Octive      | content
Artists     |
Albums      |
Tracks      |
Playlists   |
Downloads   |
Settings    |
Diagnostics |
------------+------------------------------------------------
footer player                         queue count / speed
```

On a phone the navigation moves to a bottom bar and the queue opens as a sheet. A screen that cannot work yet says so. It never shows sample results or fake progress.

| Screen      | Route                                | Doc                                           |
| ----------- | ------------------------------------ | --------------------------------------------- |
| Home        | `/`                                  | [guide](guide.md)                             |
| Search      | `/search`, `/albums/…`, `/artists/…` | [search](search.md)                           |
| Octive      | `/music-bot`                         | [the music bot](music-bot.md)                 |
| Library     | `/library/…`                         | [the player](player.md)                       |
| Now Playing | `/now-playing`                       | [popout](now-playing-popout.md#layout)        |
| Downloads   | `/downloads`                         | [downloads](downloads.md)                     |
| Settings    | `/settings`, `/settings/user`        | [settings](settings.md)                       |
| Diagnostics | `/diagnostics`                       | [guide](guide.md#diagnostics)                 |
| Analysis    | `/library/analysis`, `/label-4a`     | [song characteristics](audio-profile-spec.md) |

## Styling

Every screen is Tailwind 4 utilities in its own TSX file. `frontend/src/style.css` holds only the Tailwind import, the `@theme` block, the `:root` layout variables, the custom variants, the bare-element resets and a short list of leftovers. There is no `tailwind.config.js`. The token table and the desktop and phone layout contract are in [the Tailwind migration note](tailwind-migration.md).

- **Tokens.** Colors are `--color-*` tokens in `@theme`, named for their job (`canvas`, `raised`, `danger-bg`), never a shade. The stock palette is off, so `bg-red-500` does not exist. A theme is one hex value per token, written onto `<html>` (and the open popout) with `setProperty`. `frontend/public/theme-boot.js` paints a saved theme before the first frame. It is an external script because the Content-Security-Policy allows no inline script (`script-src 'self' 'wasm-unsafe-eval'`; the second lets the visualizer compile MilkDrop presets).
- **No raw colors** outside `@theme`: no hex, `rgb()`, `hsl()`, named color or arbitrary color utility. Translucent is `bg-accent/20` or `color-mix(in oklab, var(--color-x) N%, transparent)`. `frontend/src/no-raw-colors.test.ts` enforces it.
- **Primitives** in `frontend/src/ui/` set `data-ui` and own their touch size. `className` on one is for layout only. A size or color that differs by context is a variant, because `cx` does not settle two utilities fighting over one property.
- **Layouts.** Classic and Listening room, set as `data-layout` on `<html>` (`frontend/src/lib/layout.ts`). Fonts are self-hosted.
- **Variants.** `max-phone:` (under 768px), `max-tablet:` (under 1100px), `wide:` (1500px and up), plus `coarse:`, `fine:`, `no-hover:` and `motion-reduce:`.
- **What stays handwritten.** The focus ring, the native color swatch, `meter` vendor bars, the virtual list height, the card link's `::after` hit area, dialog `::backdrop`s, the phone seek bar's vendor pseudo-elements, the fullscreen and popout stage, the reduced-motion reset and the coarse-pointer 16px text rule. The last group sits outside every cascade layer, so it beats any utility. No `@apply` piles.

A new screen: utilities on the elements, one ternary per property, a primitive before a raw element. Before it ships, run the phone spec, the screen's own spec, `e2e/themed-walk.spec.ts` (add the route) and one Now Playing popout.

Add a built-in theme:

1. Add one object to `BUILT_IN_THEMES` in `frontend/src/theme/themes.ts` with an id, name, scheme and every token.
2. `contrast.test.ts` fails any pair under WCAG AA. Walk the app under it as `e2e/themed-walk.spec.ts` does.
3. Leave `musimo-dark` equal to `@theme`. `themes.test.ts` compares them.

Add a token, only when no role fits:

1. Name it for its role. Add it to `@theme` in `style.css`.
2. Add it to `COLOR_TOKENS` in `frontend/src/theme/tokens.ts`, to `musimo-dark` and `musimo-light` in `themes.ts`, and to the light fixture in `e2e/theme-fixtures.ts`.
3. If text is read through it, add the pair to `CONTRAST_PAIRS` in `frontend/src/theme/contrast.ts`.
4. List it in the token table in [the migration note](tailwind-migration.md).

A saved theme without the token still loads: the schema fills it from the default of the theme's scheme.

## Not built

Catalog imports from Spotify or Apple Music links (a pasted one is refused), AcoustID for junk link metadata, a source test UI, notification tests, updater controls, lyric backfill and ZIP log export.

## See also

[Search and indexing](search.md), [downloads](downloads.md), [the player](player.md), [settings](settings.md), [Music bot API](music-bot-api.md), [song characteristics](audio-profile-spec.md), [UI verification](ui-verification.md).

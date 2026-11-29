# Plan: close the gaps left by removing Navidrome

Musimo plays its own files now. This plan closes what that switch gave up: files the browser cannot decode, saved "what should I play" lists, and opening a large library without building it all in memory. It follows [the replacement review](history/navidrome-replacement-review.md). Why Musimo keeps its own player is in [the decision record](decisions/why-not-navidrome.md).

```
[x] 0 baseline tests   [ ] 0 live listen + backup restore
[x] 1 import listening state
[~] 2 unplayable files:  [x] codec + warning   [ ] convert
[ ] 3 smart lists + server history
[ ] 4 optional scrobbling
[ ] 5 browse from SQL (measure first)
[ ] 6 only if this library needs it
```

## Leave in place

- Song ids stay `tr-` plus 16 hex on the path. Album and artist ids stay `frozen_id` (`musimo-id-v1`). A retag that changes the album or artist name is a new id.
- An album is album artist plus album title. Date, format and folder do not split it.
- An empty root is not pruned while the index still holds rows for it.
- `GET /api/player/stream/{id}` serves the file with an exact length and range support. It does not transcode.
- The art route takes no `size` parameter. Sort columns stay fixed SQL. Symlinks are refused at request time. Tag text stays text.
- One writer, short reads, no `ANALYZE`. Id lists go through `json_each`.
- `added_at` is written once.
- No Subsonic or Jellyfin API, no LDAP, no SSO, no library sharing, no jukebox.

## Phase 0. Prove the live library

Done:

- [x] Unmocked player browser test on generated tagged audio: `frontend/e2e/local-player.spec.ts`.
- [x] Synthetic browsing benchmark: `scripts/player_benchmark.py`, results in [measurements](measurements.md#local-player-baseline-13-october-2026).

Left:

- [ ] Restore a backup of the live `musimo.db` once in a scratch directory, so a one-way upgrade has a proven way back.
- [ ] On the live install, Home, an album, an artist and Tracks open, and the song count matches `count(*)` of `library_files` for the enabled roots.
- [ ] Listen across a track boundary (an album or a DJ mix) in each browser actually used, with the tab visible and hidden, and on a phone. `frontend/src/features/player/handover.ts` tests only which element starts, not whether the join is silent. Record the result in [player.md](player.md).

## Phase 1. Bring listening state across

- [x] Importer: `backend/library/import_navidrome.py`, a dry run by default and `--write` to change anything. Usage and match rules are in [player.md](player.md#import-listening-state-from-navidrome).
- [x] The selected account was imported into the backed-up live database. One unmatched artist favourite is left for review; no replacement was guessed.

## Phase 2. Show files the browser cannot play

- [x] `codec` and `flac_id3` columns on `library_files`. Track rows show `playbackWarning` from `backend/library/player.py` for ALAC, WMA, AIFF and FLAC with ID3 tags.
- [ ] Play all and Shuffle skip flagged rows and say how many were left out.
- [x] `Tagger.prepare` checks the probed codec, not only the extension, before copying a file unchanged, so an ALAC `.m4a` is not passed off as AAC.
- [ ] "Convert for playback" on a flagged row or album: reuse the download ffmpeg path (`backend/jobs/tagging.py`), write a new file in `m4a`, `opus` or `mp3`, keep the original, confirm first, show progress, allow cancel and retry. The new file is a new song; say so in the confirm step. Never transcode inside the stream route.

## Phase 3. Four smart lists and one history

| List           | Query                                    | Sort                             |
| -------------- | ---------------------------------------- | -------------------------------- |
| Recently added | `added_at` within 30 days (written once) | newest `added_at`                |
| Never played   | `play_count = 0`                         | `added_at`, newest first         |
| Most played    | `play_count > 0`                         | `play_count`, then `last_played` |
| One genre      | the saved genre string                   | album, then disc, then track     |

- [ ] The four lists are queries computed when opened, with no stored membership. They show in Playlists, cannot be renamed or reordered, and use the 500-song queue cap. The genre is one saved setting, not a rule language.
- [ ] One listening rule for counts and history (proposed: 10 seconds heard, or the end of a shorter track; a seek is not time heard).
- [ ] History on the server: a bounded `recent_plays` table written in the same transaction as the count, one id per listen so a retry or crossfade cannot count twice. Today the History tab is in the browser (`frontend/src/features/player/play-history.ts`).
- [ ] Import the browser history once, without raising play counts, then drop the local copy.

## Phase 4. Optional scrobbling

- [ ] After the local count commits, and only when a token is set, send the play to ListenBrainz or Last.fm. A failure leaves the local count alone. Check the chosen service's own auth and listening rules first.

## Phase 5. Browse from SQL

The player still builds one in-memory `LibraryView` and lists cover folders for every album. Queue restore pays for that build.

- [ ] Measure first, on the real library and the synthetic 50,000-file tree: first `view()`, queue restore, one album page, one Tracks page, peak RSS. Write them in [measurements](measurements.md). Stop here if they are fine.
- [ ] Then: a bounded SQL lookup for queue restore, then albums, artists and track pages in SQL, in separate changes. Keep grouping, facets, shuffle and the short-name search fallback ("MØ", "AC/DC", "Ry X").

## Phase 6. Only if this library needs it

- [ ] Move repair, as an explicit tool (never scan behaviour): match a missing path to one new file on tags and duration, refuse when two fit. See also [V2 identity](v2-identity.md).
- [ ] `.ttml` or `.elrc` lyrics, only if the real library has any.
- [ ] A Tailscale note in [reverse proxy](reverse-proxy.md) for the phone away from home. A Subsonic facade is a separate product.
- [ ] "Appears on" on artist pages.
- [ ] Fixed cover widths, only if album grids get slow.
- [ ] Warn in the tagger when a retag would drop an artist favourite.

## Not in this plan

Navidrome back in Compose or the image, translating its smart-playlist rules or users, per-player transcoding, re-attaching moved files during a scan, raising the 500-song queue cap, and blocking playback on a scrobble service.

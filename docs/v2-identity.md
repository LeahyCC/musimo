# V2 identity: recordings, files and availability

A plan to tell a recording apart from the files and sources that hold it, so a moved file or a second copy keeps its history and a remix is never merged with the original. Status: proposal, not signed off, nothing built. Part of [#179](https://github.com/LeahyCC/musimo/issues/179), phase 1. The open questions at the end are not answered.

```
today:     song id = the file at this path
proposed:  recording (rc-...)
             |-- file tr-a  (FLAC)        local_file
             |-- file tr-b  (MP3 copy)    local_file
             '-- dz-123     (Deezer)      externally_playable
```

## Already decided in #179

- Existing `tr-` ids are never invalidated. Live, remix and remaster versions are never collapsed by title alone. The contracts grow in small steps.
- Recommendation, availability, playback and acquisition are separate. Discovery never downloads, buys or changes a queue by itself.
- The same intent, seed and snapshot give the same ordered ids.
- A title shared by several tracks, or a remix or live seed, is resolved with version and artist context. Real ambiguity gets a question, not a silent pick.
- Unknown artist tags never collapse unrelated tracks.
- An external candidate held locally resolves to its local recording. No duplicate acquisition is suggested.
- A preview-only, no-audio or offline provider is reported as such. Local features work offline.
- Provider adapters (7A) come after stable local identity.

## Today

| Topic             | How it works now                                                                                                                                                                           |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Song id           | `tr-` plus 16 random hex from `new_song_id()` (`backend/core/store.py`). Stored on `library_files`, keyed by `path`. A new path gets a new id. Account songs are `dz-` (`account_tracks`). |
| Who holds the id  | Playlists, queue, `listener_plays`, waveforms, `audio_profile`, `audio_job`, `holdings`. Bot proposals, receipts and `bot_memory`. `SongId` is `^tr-[0-9a-f]{16}$` (`music_bot.py`).       |
| Library to Deezer | `index.py` matches by recorded download, then ISRC, then MusicBrainz id, then normalised tags and duration.                                                                                |
| Download matching | `backend/jobs/matching.py` scores title, artist and duration. A version word (`VERSION_WORDS`) the wanted title lacks costs 0.3. A score, not a stored identity.                           |
| Bot duplicates    | `music_bot.py` keeps one of a repeated (title, artist) pair. A search rule, not a link.                                                                                                    |
| Engine snapshot   | `backend/library/engine.py` digests file rows (id, size, mtime, tags, duration) plus history, likes, recipes, roots and memory. It says which file rows existed, not which recording.      |

## What breaks

| Event                  | Result today                                                                                                                                                  |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| File moved or renamed  | New path, new id. `drop_song_references` removes the old id from playlists, queue, plays, waveforms, profiles and holdings. Proposals and bot memory keep it. |
| File re-tagged         | Same id, new meaning. The catalogue digest changes, so a stored proposal no longer replays unchanged.                                                         |
| File replaced in place | Same id, new audio. A playlist silently points at a different recording.                                                                                      |
| File trashed           | Dropped like a move. `library_trash` keeps Deezer ids only.                                                                                                   |
| Second copy            | Its own id. Plays and playlists split. Only the duplicate rule hides it, and only when tags normalise equal.                                                  |
| Deezer track vs file   | One `holdings` row per Deezer track, to one file. A second file is not represented.                                                                           |

## Why not merge by title

One recording can have a FLAC, an MP3, a re-rip and a Deezer track. Different recordings share titles: remix, live, acoustic, instrumental and extended versions, remasters, radio edits, covers and sped-up edits. A wrong merge is hard to undo. A wrong split only shows two entries. So links must be evidence-based and reversible.

## Proposed contract

- **Recording:** its own opaque id (for example `rc-` plus 16 hex), with title, artist, version label, duration range and known identifiers.
- **File:** `library_files` as now. The `tr-` id stays the id of the playable file. A new table maps `tr-` ids to a recording. Nothing existing changes.
- **Availability:** one row per place to get it. `local_file` (playable file), `externally_playable` (for example a `dz-` song) or `recommendation_only` (never queued or committed). Acquisition is an action, not a kind. A recording with a `local_file` is never offered for acquisition.

| Signal                                                         | Links on its own?            |
| -------------------------------------------------------------- | ---------------------------- |
| Same ISRC, no differing version word, durations within seconds | yes                          |
| Same MusicBrainz recording id                                  | yes                          |
| An existing `holdings` row                                     | yes                          |
| A user's "same song" or "not the same song"                    | yes, and outranks everything |
| Artist and title plus tight duration, no version-word clash    | only with no conflict        |
| Identical bytes                                                | only with no conflict        |
| Title alone, artist and title alone, album, folder, file name  | never                        |
| Empty or unknown tags                                          | never                        |
| ISRC or Deezer match when version words or duration disagree   | never                        |

Each link records the signal (`isrc`, `mbid`, `holding`, `tags_duration`, `bytes`, `user`), a confidence (`certain`, `likely`, `weak`), a time and the rule version. Only `certain` and `user` links change behaviour. `likely` is a suggestion to confirm. `weak` is not stored. A user's "not the same" is never overridden.

## Migration

No `tr-` id is rewritten. Stored proposals, receipts and memory stay as they are. A recording row is made lazily, the first time something needs one. Each step ships on its own:

- [ ] 1. Tables only: `recordings`, `recording_files`, `availability`, empty. A fresh and an upgraded database both open; behaviour is identical.
- [ ] 2. Read-only grouping report. A remix, a live version, a remaster and a radio edit each stay apart; a same-ISRC copy groups; two runs match.
- [ ] 3. Record `certain` links only, no behaviour. A link can be removed and remade; "not the same" survives a rescan.
- [ ] 4. Survive a move: carry plays, playlist places and holdings to the twin. A real delete still drops references.
- [ ] 5. Duplicates in the engine read recording ids, falling back to tags. With no recording rows, output is byte-identical.
- [ ] 6. Availability kinds from files and account songs. A `recommendation_only` id is refused in a proposal; offline, local results are unchanged.

## Effect on the engine contract

- Steps 1 to 4 do not change the intent, result or receipt. `CONTRACT_VERSION` stays 6.
- Step 5 changes which songs are chosen, so it bumps `ENGINE_VERSION` from 5 to 6.
- A recording id in results would be contract version 7, added only when a client needs it (question 3).
- The snapshot gains one digest of recordings and links. With no rows it is constant, so snapshot ids change once. Old snapshots are compared on the fields they have.
- A proposal holds at most one song per recording, by the preference in question 5. Stored proposals are not re-deduplicated.

## Open questions for Colin

1. Should a recording id be a new `rc-` id, or the best external identifier (ISRC or MusicBrainz id) where there is one?
2. Should a stored `likely` link ever change behaviour without the user confirming it, for example hiding a second copy?
3. Should clients ever see a recording id (contract version 7), or should the `tr-` file id stay the only id the engine and player expose?
4. When a file moves and a `certain` signal finds its twin, carry plays and playlist places over automatically, or ask first?
5. When a recording has several playable copies, which does a proposal offer: best quality, newest, local before account, or the user's choice?
6. Is a remaster the same recording as the original (shared plays), or a different one shown as related?
7. Is a radio edit, or any cut of the same performance at another length, a separate recording?
8. May the music bot offer a `recommendation_only` item as text, and with what wording, or keep it out until external discovery is built?
9. Should "same song" and "not the same song" be a UI action, a settings screen or a command to the bot?
10. Is a byte-identical second copy always the same recording with no confirmation?

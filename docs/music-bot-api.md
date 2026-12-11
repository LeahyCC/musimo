# Music bot API

The music bot proposes songs. The player and SQLite own playback, the queue and playlists, and nothing reaches them until a person approves. This page is the HTTP contract between a client (the chat, or anything else) and the engine.

The source of truth is [`backend/library/engine_contract.py`](../backend/library/engine_contract.py): versions, fields, limits, error shape and the capability registry. Routes are in `backend/api/music_bot_api.py`. What a person sees is in [the music bot](music-bot.md).

```text
words ──> POST chat ──> Ollama, one schema call ──> Interpretation ──> to_intent ──┐
                                                                                   v
client ──> POST intent ──────────────────────────────────────────────────> Engine.run
                                                                     (Selector.resolve)
POST proposals ──> revision 1 ──> revisions (refine) or edits ──> revision n
                                                                     │
                       POST commit ──> playlist saved, or a queue receipt
                                       the browser plays through PlayerProvider

card on screen ──> POST memory/shown ──> shown-song memory ──> next library search
```

## Routes

Every route is under `/api/music-bot/`.

| Route                                              | Does                                                              |
| -------------------------------------------------- | ----------------------------------------------------------------- |
| `GET models`                                       | Tests the Ollama connection and lists installed models.           |
| `GET capabilities`                                 | The registry for the current settings, with `supported_versions`. |
| `POST chat`                                        | One model call, then the engine. Answers in chat words.           |
| `POST intent`                                      | The engine with no model call. Writes nothing.                    |
| `POST validate`                                    | Rechecks one plan before a browser action (Play this song).       |
| `POST proposals`                                   | Runs a search intent and stores revision 1.                       |
| `POST proposals/{id}/revisions`                    | Refines the latest revision.                                      |
| `POST proposals/{id}/edits`                        | Another set, add songs, remove songs.                             |
| `GET proposals/{id}?revision=n`                    | One revision, the latest without `revision`.                      |
| `POST proposals/{id}/commit`                       | Saves a playlist, or writes a queue receipt.                      |
| `GET memory`, `POST memory/shown`, `DELETE memory` | [Shown-song memory](#shown-song-memory).                          |

No route plays, queues or records history. A browser that cancels gets 499 and nothing is written.

## Where the code lives

Imports point down only. The chat is on top, and nothing below it imports it.

```text
api/music_bot_api.py          the routes
  │
library/music_bot.py          MusicBot, the chat: one Ollama call, then the engine or an edit
  │   bot_ollama.py             the trip to Ollama
  │   bot_prompts.py            the system prompt
  │   interpreter.py            the model's answer ──> an intent
  v
library/proposals.py          Proposals: stored revisions, edits, commit, shown-song memory
  v
library/engine.py             Engine: checks an intent, runs it, records the snapshot
  v
library/bot_select.py         Selector: resolve picks the songs, validate rechecks them
  v
library/bot_plan.py           Search, the audio gates, the chat's request and plan shapes
library/engine_contract.py    the intent, the filters, the errors, the registry
```

- `Selector` reads the library through the store, the player and the audio profiles. It calls no model.
- `Engine` and `Proposals` are built on a `Selector`. `MusicBot` is built on one too, with the Ollama client, and makes its own `Engine` and `Proposals` from it.
- The intent, proposal and validate routes use the chat's `selector`, so they answer with no model in the way.
- `tests/test_music_bot_layers.py` fails when one of these files imports a file above it, or imports another of them inside a function.

## An intent

```json
{
  "contract_version": 7,
  "action": "search",
  "scope": "library",
  "filters": {
    "genres": ["trip hop"],
    "total_length": { "mode": "about", "seconds": 3600 },
    "discovery": "explore"
  },
  "context": { "current_id": "tr-0123456789abcdef" }
}
```

- `action`: `search`, `pause`, `resume`, `skip`, `clarify` or `unsupported`. Pause, resume and skip are reported only. The browser applies them.
- `scope`: `library` draws from the whole library. `proposal` and `queue` refine a list in the person's order, and nothing is drawn.
- `filters`: the hard filters of the `Filters` class (artists, genres, years, likes, history, song lengths, tempo, energy, sound, `total_length`, `exclude_ids`, `limit`, and from version 7 `exclude_genres` and `albums`) and the soft `discovery`. They are [defined once](#one-definition-of-the-filters).
- `exclude_genres`: genre names whose songs are left out. A name matches a song the way `genres` does, family and alias rules included, so `["hip hop"]` leaves out exactly what `genres: ["hip hop"]` would find.
- `albums`: album names. A song on any of them matches, comparing the album tag without case, spacing or punctuation. With `artists` too it is that artist's album. An album search lifts the artist cap of two, since an album is mostly one artist; the rule that keeps one copy of a title stays.
- A name both in `artists` and `exclude_artists`, or in `genres` and `exclude_genres`, is `invalid_intent`.
- `seed`: 0 to `2**53 - 1`, library search only. Omitted, the server draws one.
- `context`: `current_id`, `reference_id`, `proposal_ids`, `queue_ids`, `shown_ids`, and the edit fields `keep_ids`, `pinned_ids`, `add_count`.
- `explanation`: the question or refusal, for `clarify` and `unsupported`.

The intent is the whole request, with no follow-up merging. `library/engine.py` hands `Selector.resolve` (`library/bot_select.py`) the intent's own filters (in a `Search`, with the action and scope) and a `BotRequest` for the songs it is about. Nothing is copied into another model on the way. The chat goes through the same call, so identity, the artist cap, the named-artist exception, the relevance window, missing-file skipping and refinement order are the same as the chat's.

The reply has `status: ok`, `ids` (ordered `tr-` ids), `tracks`, the totals and summary, `duration` (null without `total_length`), the drawn `seed`, the `intent` as run with that seed (post it back to repeat the selection), the [`plan`](#the-plan-object), `state_changed: false` and a `snapshot`.

### One definition of the filters

```text
SearchFilters   engine_contract.py   the filters a person can ask for, written once
  ├─ Filters      engine_contract.py   an intent's: adds exclude_ids and discovery ──> Selector.resolve
  ├─ FilterSet    interpreter.py       what the model fills in ──> to_intent ──> Filters
  └─ SearchPlan   bot_plan.py          the chat's flat `plan` on the wire
```

`Filters`, `FilterSet` and `SearchPlan` are subclasses of `SearchFilters` and list no filter of their own, apart from the two an intent adds and `FilterSet.song_length`, which is only how the model writes `min_seconds` and `max_seconds` (see [The schema the model fills](#the-schema-the-model-fills)). `Selector.resolve` and the rest of the picking code in `bot_select.py` read `Filters`. `SCALAR_FIELDS` (the fields a tempo recipe answers) and `reversed_range` (the range check) sit beside the class.

A new filter touches these places:

1. `SearchFilters`: the field. No `description` or `title`, because the schema the model is sent is built from this class. The model must write the key in every answer, so give it an empty value the prompt can name.
2. `registry`, in the same file: its capability. Without one, `to_intent` refuses a model answer that sets the filter. A tag filter is one more name in `_TAGS`.
3. `bot_prompts.py`: how the model should fill it.
4. `bot_select.py`: the rule itself, usually one check in `_matches`.
5. `Proposals._checks`, only when the filter reads something a commit does not recheck yet (today: file and tags always, play history, likes and measurements when a filter uses them).
6. The browser, only to show or keep it: `botPlanSchema` in `frontend/src/api.ts`, `filtersSchema` and the intent it builds in `features/music-bot/proposals.ts`, and the chips in `bot-replies.ts`. Until then the page drops the key it does not know.

It then reaches the model's schema, the intent, the stored proposal and the reply's `plan` with no other edit. A new key in an intent or a plan is a change a client can see, so it also means a new `CONTRACT_VERSION`. `tests/test_engine.py` pins the plan's keys and fails until the new one is listed.

### The plan object

A chat or intent reply carries a `plan`: the action, the scope, the explanation and every `SearchFilters` field, flat. The browser sends it back as `previous` on a chat request and as `plan` on `POST validate`, where it is read as a `SearchPlan`. It is a wire shape only: nothing is selected from it until it is turned back into the contract's filters.

- `exclude_ids` and `discovery` are never in a plan. They travel in the `intent`.
- `similar_to_current` with no embedding recipe searches by the reference song's genres, or its artist when it has none, and the plan lists them. A name over 120 characters, or more than ten genres, would not be accepted back, so then the plan's `artists` and `genres` are empty. `POST validate` reads the names from the reference song again, so send `reference_id` or `current_id`.
- `change_filters`, `allow_artists` and `add_count` are always `[]`, `[]` and `0` in a reply, and `suggestions` is `[]`. They were the first chat model's way to describe a follow-up. The page still lists the keys, so they stay. A plan that comes back has them checked (the names in `change_filters`, at most 500 for `add_count`, three suggestions of 60 characters) and then ignored: nothing merges a follow-up or adds songs from a plan.
- A filter left out of a plan that comes back is the empty filter. Names are trimmed, and a blank name, a reversed range or an unknown key is refused with 422.

## Versions

`CONTRACT_VERSION` is 7. Commit accepts 2 to 7, edits accept 5 to 7, every other route 1 to 7.

| Version | Adds                                                                             | An older intent means                       |
| ------- | -------------------------------------------------------------------------------- | ------------------------------------------- |
| 2       | Proposals, commit receipts, `selection_too_large`, the drawn seed in the echo    |                                             |
| 3       | `filters.total_length` and the `duration` report                                 | No total length (`unknown_field`)           |
| 4       | An omitted `context.shown_ids` reads the server's memory                         | Omitted is an empty list                    |
| 5       | `filters.exclude_ids`, `context.keep_ids`, `pinned_ids`, `add_count`, edit route | Those fields are `unknown_field`            |
| 6       | `filters.discovery` (`close`, `balanced`, `explore`)                             | Only `balanced`. Any other value is refused |
| 7       | `filters.exclude_genres` and `filters.albums`                                    | Both empty. A name in either is refused     |

`ENGINE_VERSION` is 5. It changes with any rule that orders or chooses songs:

- 2: the total-length search.
- 3: a library search with no `shown_ids` reads the shown-song memory.
- 4: kept songs first as they are, excluded songs never picked, a set number of songs after the kept ones.
- 5: half or double tempo matches after direct ones; `dnb`, `drum & bass`, `trip hop` and `liquid` fold onto their tags.

Contract 6 left the engine at 5, because `balanced` walks the same way. Contract 7 left it at 5 by the same rule: an intent with both new filters empty, the only kind an older one can be, picks exactly as before, so albums and left-out genres are new intents rather than new answers to old ones. That includes lifting the artist cap, which only an album search does. `tests/test_engine.py` pins the constants beside `ENGINE_VERSION`.

## Snapshot

The same intent and the same snapshot give the same ordered ids. The snapshot has `engine_version`, `contract_version`, the seed, a digest of each input below, and an `id` over all of it:

- the catalogue: revision, song count, and a digest of the tags, durations and file stamps the filters read. The album tag joins it only when the intent filters by album, so other snapshots are as they were
- play history and likes
- each audio profile's recipe id and per-row state (vectors are not hashed; the recipe id and file stamps stand for them)
- the reference and current song
- the local day in the store's music timezone
- the music folders and whether each is enabled
- the shown list: `memory_revision`, count, unknown count, digest
- `open` (count and digest) when discovery is `close` or `explore`

Each row is hashed as JSON, so a separator inside a tag cannot make two catalogues look alike. The engine reads the snapshot before and after `resolve`, tries up to three times if it moved, then answers `snapshot_changed`. Files on disk are not in it: a vanished file is skipped, so two equal snapshot ids can differ by one vanished file. One capture is about 30 ms at 50,000 synthetic songs, twice per request.

`shown_ids` by version: from 4, omitted or null reads the memory in each attempt and names it as `shown.memory_revision`. At 3 or lower, omitted is an empty list and `memory_revision` is null. A list, even an empty one, is used as given at any version. Only a library search reads it. An id since removed counts in `snapshot.shown.unknown` and is not refused.

## Errors

Every refusal is `{"status": "error", "error": {"code", "message", "fields"}}`, and never a looser search. The status is 422 unless the table says otherwise.

| Code                     | Status   | When                                                                                                                                                                                                                                                                                 |
| ------------------------ | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `malformed_request`      | 400, 413 | Not a JSON object. 413 over 256 KB.                                                                                                                                                                                                                                                  |
| `invalid_request`        |          | A commit, refine or edit body that does not validate.                                                                                                                                                                                                                                |
| `unsupported_version`    |          | A version this route does not take.                                                                                                                                                                                                                                                  |
| `unknown_field`          |          | Any field this version does not define.                                                                                                                                                                                                                                              |
| `selection_too_large`    |          | Over 500: `limit`, `proposal_ids`, `queue_ids`, `keep_ids`, or `keep_ids` plus `add_count`. Nothing is cut.                                                                                                                                                                          |
| `invalid_intent`         |          | A wrong value, blank name, reversed range, ids beside the wrong scope, `seed` or `shown_ids` outside a library search, filters on a pause, `total_length` beside a nonzero `target_seconds`, kept songs that do not fit together, `discovery` other than `balanced` on a refinement. |
| `unsupported_capability` |          | Tempo, energy or sound with its recipe off; energy while `audio_energy` is off.                                                                                                                                                                                                      |
| `unsupported_constraint` |          | A negated description ("no vocals"), a description beside `similar_to_current`, an exact BPM, `artists` or `genres` beside `similar_to_current` with no embedding recipe.                                                                                                            |
| `unknown_song`           |          | A `current_id`, `reference_id`, `proposal_ids`, `queue_ids` or `keep_ids` entry not in the library.                                                                                                                                                                                  |
| `song_unavailable`       | 409      | A kept song whose file cannot play now. The field is `context.keep_ids.<id>`.                                                                                                                                                                                                        |
| `no_selection`           |          | Nothing fits.                                                                                                                                                                                                                                                                        |
| `missing_reference`      |          | A comparison with no current or reference song.                                                                                                                                                                                                                                      |
| `reference_unmeasured`   |          | A comparison or sound match whose reference has no fresh measurement.                                                                                                                                                                                                                |
| `engine_rejected`        |          | Anything else `resolve` refused.                                                                                                                                                                                                                                                     |
| `proposal_not_found`     | 404      | Unknown or pruned proposal.                                                                                                                                                                                                                                                          |
| `revision_not_found`     | 404      | Unknown or pruned revision.                                                                                                                                                                                                                                                          |
| `revision_superseded`    | 409      | The revision is not the latest.                                                                                                                                                                                                                                                      |
| `proposal_stale`         | 409      | A commit check changed. One field per change, such as `songs.tr-... / The file is unavailable`.                                                                                                                                                                                      |
| `already_committed`      | 409      | Committed to this kind of target under another operation id, without `repeat`.                                                                                                                                                                                                       |
| `operation_conflict`     | 409      | An `operation_id` reused for another body, proposal, revision or target.                                                                                                                                                                                                             |
| `snapshot_changed`       | 409      | The library moved during selection, or before a commit's write.                                                                                                                                                                                                                      |
| `empty_proposal`         |          | A commit of a revision with no songs.                                                                                                                                                                                                                                                |
| `invalid_edit`           |          | An id the revision does not hold, or removing every song.                                                                                                                                                                                                                            |
| `edit_unsupported`       |          | `another` or `add` on a refinement: there is nothing to draw from.                                                                                                                                                                                                                   |
| `internal_error`         | 500      | An unexpected failure.                                                                                                                                                                                                                                                               |

The chat turns most of these into a plain chat reply. It asks which song to use for `missing_reference`, and widens an exact BPM by 10 either side.

## Proposals

Create (`POST proposals`) takes a search intent. Anything else (a pause, a skip, a question) is `invalid_intent`, because direct commands stay immediate. The reply is `{"status": "ok", "proposal", "tracks", "missing_ids", "state_changed": false}`.

`proposal` has `id` (`pr-` plus 16 hex), `revision`, `latest_revision`, `created`, `intent` (as run, with the seed), `seed`, `ids`, `total_seconds`, `shortfall_seconds`, `duration`, `summary`, `dropped_ids`, the `snapshot`, `overview` and `sample`. `tracks` are cards for the ids from the library as it is now, and `missing_ids` names any id since removed.

`overview` and `sample` (`library/proposal_summary.py`) are worked out on every read. `overview` keeps what was `requested`, what was `measured` from the songs, and what is `unknown`. A gap is unknown, never zero. `sample` is the whole list up to 12 songs. Over 12 it is six songs, picked for new artists, genres and length bands, from tags and lengths only.

Refine (`POST proposals/{id}/revisions`) takes `{"revision": n, "intent"}`, where `n` is the latest revision. A `proposal` scope refines that revision's songs, and the server supplies them, so `context.proposal_ids` in the body is `invalid_intent`. A `library` or `queue` scope searches again under the same id. The old revision stays readable.

A `proposal` or `queue` refinement leaves out songs the library no longer has and lists them in `dropped_ids`. That is safe because nothing is drawn. If no song is left it is `no_selection`. A library search and a create never drop: they refuse with `unknown_song`.

A library refinement that leaves out `discovery` keeps the refined revision's value. `balanced` resets it.

## Edits

`POST proposals/{id}/edits` takes `{"contract_version": 5 or 6, "revision", "operation_id", "edit"}`. The server writes the next intent from the stored one, so filters, length and scope carry over and the client cannot change them by accident. The stored intent says version 5.

| `edit`                              | Result                                                                                                                                                 |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `{"kind": "another", "pinned_ids"}` | Same filters and exclusions, fresh seed. Pinned songs stay first in revision order, the rest is drawn again. Omitted keeps the pins, `[]` clears them. |
| `{"kind": "add", "count"}`          | Every song kept in order, then up to `count` new songs that fit (default 1).                                                                           |
| `{"kind": "remove", "ids"}`         | Those songs go and join `filters.exclude_ids`, so no later draw brings them back. A removed pinned song is unpinned.                                   |

On a refinement, `another` and `add` are `edit_unsupported`. `remove` becomes a `proposal`-scope refinement of what is left. The reply is the create shape plus `replayed`.

The fields behind edits also work on `intent` and `proposals`:

- `filters.exclude_ids` (up to 1,000): never picked, in any scope.
- `context.keep_ids` (up to 500, library only): placed first, in order, as they are, and not filtered again. Each must be in the library and playable. A kept song is never dropped quietly. Kept songs count towards `limit`, a total length, the artist cap and the title rule, and none of these cut them.
- `context.pinned_ids`: the kept songs the person protected. `another` keeps them.
- `context.add_count`: null fills after the kept songs as the filters say, a number adds at most that many, 0 keeps exactly the kept songs.

Edit receipts are written in the same transaction as the revision, so a failed request writes nothing and can be sent again. The same `operation_id` with the same body returns the first revision with `replayed: true`, also after the proposal moved on. Two at once save once, because the receipt is read again inside the write. The same id with another body, or one a commit used, is `operation_conflict`.

## Commit

`POST proposals/{id}/commit` takes `{"contract_version": 2 to 6, "revision", "operation_id", "target", "older_revision", "repeat"}`.

- `target`: `{"kind": "playlist", "name"}` (1 to 200 characters after trimming) or `{"kind": "queue"}`.
- `operation_id`: made by the client, 8 to 80 of `A-Z a-z 0-9 . _ : -`.

A commit never runs selection again. In order:

1. An `operation_id` with a receipt returns that receipt with `replayed: true`. The lookup repeats under the store lock just before the write, so two requests at once save once.
2. Unknown proposal or revision: 404. Not the latest: `revision_superseded`, unless `older_revision` is true. No songs: `empty_proposal`.
3. Every check stored with the revision is taken again. Any difference is `proposal_stale`. Songs are never substituted.
4. Already committed to this kind of target: `already_committed`, unless `repeat` is true.
5. A playlist target saves the playlist and the receipt in one transaction. A queue target writes only the receipt, and the browser applies the ids.

The receipt has `operation_id`, `proposal_id`, `revision`, `target`, `ids`, `status` (`saved` or `ready_for_player`, never `playing`), `playlist_id`, `playlist_name` and `created`. A client that drops after the write gets the receipt by retrying the same id.

The checks a commit repeats are what the songs depend on: each song is still in the library with a file in an enabled folder, with the same file stamps, tags and length. The album tag only when `albums` is set. Play count and last play only when `history` or `exclude_played_days` is set. Likes only when `favourites` is set. The audio profile row and recipe only when a tempo, energy, sound or similarity filter is used. The local day only with `exclude_played_days`. A song added elsewhere, or a like on another song, does not make it stale.

## Total length

`filters.total_length` is `{"mode", "seconds"}` (version 3; `library/duration.py`). `seconds` is 1 to 86,400. Length is the sum of stored song lengths in whole milliseconds. No crossfade or gap is estimated. It cannot sit beside a nonzero `target_seconds`, which is a plain fill that stops once the total reaches it.

| Mode       | Total                                  |
| ---------- | -------------------------------------- |
| `under`    | less than `seconds`                    |
| `at_most`  | at most `seconds`                      |
| `at_least` | at least `seconds`, smallest overshoot |
| `over`     | more than `seconds`                    |
| `about`    | closest within 300 s either side       |

An unqualified "60 minutes of" is meant to be `about`.

How the search runs:

- It walks the same order a plain fill would, takes the first 600 songs that pass and have a playable file (`CANDIDATE_CAP`), and runs a depth-first search over them. The first path is a greedy fill; later songs swap first.
- It stops after 50,000 steps (`WORK_LIMIT`), never on the clock, so the same seed and snapshot give the same set. It does not claim the best total the library holds.
- A song with no usable length (unknown, zero or not finite) is left out and counted in `duration.unknown_length`. The scan stores a broken infinite length as 0.
- Nothing is loosened when the target is missed. With a floor, the result is the longest selection found below it. With a ceiling, the shortest selection past it is `duration.alternative`, for the person to accept as a `proposal`-scope search. A long mix is never cut.
- `unmet_reason` is `proven` when a bound over every eligible song rules the total out, or the search finished; otherwise `not_found`.
- With kept songs, the bounds count them. With `add_count` set, no closer total is searched: the first songs that fit are added, up to that number.

The `duration` report (`Outcome` in `library/duration.py`) has the target, the total, `met`, `unmet_reason`, the candidate and work counts, and `alternative`. Every number comes from the same whole milliseconds the search compared, so `met` and the numbers agree.

## Shown-song memory

A library search puts songs it showed lately after equally fitting ones and never excludes them. The server keeps that list for the name that is listening, so it survives a restart, a closed tab and a second device. It is not a taste score: plays and skips never become a like or a dislike.

| Rule     | Behaviour                                                                                                                                                          |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Kept     | The last 3 presented library results (`SHOWN_RESULTS`). A search reads at most 500 distinct songs, newest first (`SHOWN_IDS`).                                     |
| Recorded | Only when the browser reports a stored revision as shown, and only a library search with songs. Key `proposal:revision`; the last 50 keys are kept (`SHOWN_ACKS`). |
| Revision | `bot_memory.revision` rises on every change, including every forget. A search names the revision it read in its snapshot.                                          |
| Updates  | One `BEGIN IMMEDIATE` transaction under the store lock, so overlapping writes each land whole.                                                                     |
| Forget   | `DELETE memory` empties it for every device. Play history, likes, playlists and proposals stay.                                                                    |
| Profile  | One row per name (`default` before any name exists). A name is not a password.                                                                                     |

`POST memory/shown` takes `{"proposal_id", "revision", "memory_revision"}`. The songs come from the stored revision, never the body. Every memory route answers `{"status": "ok", "profile", "revision", "results", "songs", "recorded", "reason"}`. A refinement, an empty revision, or an edit that only removed songs answers 200 with `recorded: false`.

A report that was in flight when Forget was pressed carries an older `memory_revision`. It is not recorded, and the reply says `reason: "forgotten"`. A commit never checks the memory, so recording, a restart or Forget never stales an approved proposal. Clear chat empties only this browser's conversation.

## The chat route

`POST chat` makes one schema-constrained Ollama call that returns an `Interpretation`. Then `parse_model_output`, one more call (a check of a valid answer, see [The check call](#the-check-call), or a repair of a broken one, see [The repair call](#the-repair-call)), `to_intent` and `Engine.run`. The schema sent as Ollama's `format` comes from `model_schema` (see [The schema the model fills](#the-schema-the-model-fills)).

- `scope` (`library`, `proposal` or `queue`), when set, replaces the model's reading of the words.
- The server's shown-song memory replaces any `shown_ids` in the body.
- `generation_seed` (optional) repeats a library selection. The reply carries the seed it drew, or null.
- Follow-ups name the open proposal in `proposal_id`. Edits go through the edits route, and the reply's `stored` is the revision the server wrote.
- `previous` (optional) is the last search reply's `plan`, and `proposal_ids` that reply's song ids. With a `proposal_id`, neither says what the follow-up keeps. Without one:
  - Empty `proposal_ids`: the last search found nothing and stored no proposal. The model is shown `previous`, and no stored list can be edited or refined. If `previous.scope` is `proposal`, it was a refinement, so edits and refinements still act on the latest stored proposal.
  - Songs in `proposal_ids` (an older page, or a card with no stored revision): the latest stored proposal wins, and with none stored the model is shown `previous`.
  - No `previous` either (a new tab, or after Clear chat): nothing is carried over.
- "pause", "stop", "resume", "carry on", "skip" and "skip this" are answered before any Ollama call.
- No model chosen, model gone, bot busy and Ollama unreachable stay HTTP errors, because the page locks the composer on them. A timeout or a bad model answer is a chat reply.
- The model cannot submit SQL, paths or song ids. Library tags are data, never instructions. Model output is untrusted even when it matches the schema.
- A pause, resume or skip from the model takes no scope. One it sends anyway is dropped, not refused. The same goes for a refusal (`unsupported`) or a question (`clarify`): neither runs a search, so a scope on it is ignored. A refusal sent with scope `queue` and no queue used to come back as "There is no upcoming queue to search".
- A song the model names with no artist, which is no song's title, is searched as the artist of that name, and failing that as the one album of that name (`_names_among` in `interpreter.py`). The model never sees the catalogue, so it cannot tell "play an artist" or "play an album" from "play a title". A title always wins, then an artist, and a name that is none of these still gets the "couldn't find" question. Not done when the request compares with a song.
- A name the model put in `artists` that matches no artist but is exactly one album is moved to `albums` (`_albums_in_artists`). The model is never told which names are albums, and "play the one from Low Tide" came back with Low Tide as an artist. A name that is an artist stays one. A name that is several albums (one each by two artists) gets "Which album?".
- A name in `artists`, or a bare named song, that is no artist, title or album but is a whole word or words of an artist's name or a song's title gets "Which do you mean by "Delta": Delta Morning (song), Velvet Delta (artist)?" (`_partial_question`), up to five names. The model never sees the library, so asked for "Delta" it cannot know that is only part of two names, and the search found nothing. Part of a word ("Orch") is not a match, and a name that matches nothing searches or gets "couldn't find" as before.
- An album name with a leading "the" that is no album, where the name without it is one, loses the "the" (`_album_spellings`). Asked for "the Corner Store album", models kept the "the".
- An artist name with a leading "the" that is no artist, where the name without it is one, loses the "the" (`_artist_spelling`). This covers `artists`, `exclude_artists`, a named song's `artist` and a bare named song that is no title, artist or album. The words alone cannot say whether "the" is part of a band's name, and the model never sees the library. A name that is an artist as written ("The Long Hour") is left alone, and one that is an album as written is still moved to `albums`.
- A name the model put in `artists` that is no artist and no album, or in `albums` that is no album and no artist, but is a song's title, is that song: a one-song preview, or "Which version?" when several songs share the title (`_filed_in_filters`). A name in `albums` that is no album but is an artist (a leading "the" dropped as above) moves to `artists`. A name that is what it was filed as never moves, and a filter name that is both an album and a title stays an album, since a filter asks for many songs. Asked to "play <a song>", a model can file the title as either. Not done when the request compares with a song. The table of every place a name can be filed, against what it turns out to be, is in `to_intent`.
- A song named with no artist whose title several songs share, beside an artist or album filter that fits exactly one of them, is that one song, and the name leaves the filter (`_versions_by_filters`). "<a title>, the <artist> one" came back with the artist as a filter and was asked which version. A filter that fits none of the versions, or several, still asks. Not done when the request compares with a song.
- A named song with an artist whose "title" is no song but is that artist's one album of that name is searched as the album, and a bare named song with a leading "the" that is only an album without it loses the "the" (`_names_among`).
- A name the answer both asks for and leaves out (an artist in `artists` and `exclude_artists`, or a genre in `genres` and `exclude_genres`) is a question: "Should it be in or out?". Before version 7 nothing caught the artist case; the search found nothing.
- The songs the model is shown (playing, reference, upcoming, the open list) carry their album tag, so "more from this album" can name it. With nothing playing and no album named, the model asks which album.

Limits on a chat request: prompt 2,000 characters, history 8 messages, tag context 12 songs per group, selections 500. One chat runs at a time, and a disconnect cancels its Ollama call.

### The schema the model fills

```text
Interpretation      validation: every key optional but action, old and new shapes both read
model_schema(...)   what Ollama is sent as `format`: the same, with the changes below
```

`model_schema` changes four things for the model. Validation never uses it.

| Change                                             | Why                                                                                                                                                                                                                     |
| -------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Filters whose recipe is off are left out           | A model shown a key fills it, and `to_intent` refuses an off filter.                                                                                                                                                    |
| Every filter key is required, and `scope`          | Ollama keeps the answer to the schema's key order. A model that may skip keys writes them in the order the request says them and cannot go back: "favourites from the 70s" wrote `favourites` and lost the years.       |
| `limit` may be null                                | Its empty value is the engine's 500. A model made to write a number invents one. `FilterSet` reads null as no limit.                                                                                                    |
| `song_length` replaces `min_seconds`/`max_seconds` | A list of up to two `{"mode", "seconds"}` bounds, modes `under`, `at_most`, `at_least`, `over`, with the round number as said. `FilterSet` does the sum: under 240 is `max_seconds` 239, over 360 is `min_seconds` 361. |

`exclude_genres` and `albums` are the last two keys. Placed beside `artists` and `genres`, they cost `qwen3.5:9b` genres it had kept before on three development cases (8 December 2026); last, every older key keeps its place in the order.

The contract still has only `min_seconds` and `max_seconds`: `song_length` is folded into them when the answer is read, so an intent, a stored proposal and the reply's `plan` never carry it. A bound given twice, or beside a `min_seconds` or `max_seconds` of its own, is refused. An answer in the old shape is still read. The `previous` filters a follow-up is shown go out in the same shape (`shown_filters`), so carrying a length over is a copy.

The prompt (`bot_prompts.py`) lists every key with its empty value. Its examples are invented: `tests/test_interpreter_adapter.py` fails if one uses a development case's wording or an artist or title from the eval library.

Rules added on 9 December 2026, each from a development miss: a decade sets both years and "70s" is never a length; a follow-up's new decade replaces both years; not played within a time (today, a week, a month), or "skip" what was played in it, is `exclude_played_days` alone, with `history` left at `any`; "calmer" sets only `energy_compared`; "the X one" picks from the open list (scope `proposal`) and "queued" or "up next" from the queue (scope `queue`); a song dropped by its place in the list is a `remove` of only that song. Two examples were added (a named song with its artist, music like the playing song from other years) and one was extended (taking an exclusion back and naming a decade in one message). The prompt is about 10,200 characters with the recipes off, up from 9,600, so the context test's band of shown songs moved (see `test_a_real_sized_chat_fits_8192_at_the_measured_rates`). The skip wording sits on the history line on purpose: any skip line beside the transport rules made `qwen3.5:9b` press skip on "skip three songs", and "skip X" on the `exclude_artists` line cost gemma "no podcasts".

### The check call

**What it does:** a valid first answer gets one more call that checks it against the request, one asked-for thing at a time, and returns the whole corrected answer, or the same one. **What it costs:** about 0.5 s on every chat that reaches the model. On `gemma4:12b-it-q4_K_M` with the GPUs quiet, warm p50 went from 0.58 s to 1.13 s and p95 from 0.68 s to 1.39 s on the development cases (marks: 2.5 s and 5 s).

```text
first answer valid ──> check call ──> valid: to_intent with the checked answer
                                      failed, cut off or invalid: to_intent with the first answer
```

`MusicBot._check` (`music_bot.py`) sends the first call's messages again with two added: the first answer (its first 1,500 characters) as the assistant turn and `CHECK_NOTE` (`bot_prompts.py`). The format, `num_predict` (400) and every other setting are the repair call's. Continuing the same messages lets Ollama reuse its cached work on them, so only the note and the new answer cost time, and the cached start the next chat needs is not thrown away.

- Every valid first answer is checked, whatever its action. A repaired answer is not checked, so a chat makes at most two model calls.
- The first answer stands whenever the check fails, times out, stops at its token limit or comes back invalid. A check never makes a chat fail.
- Why: on 10 December 2026 prompt wording tuned on the development cases had stopped helping. On the sealed practice set it took gemma from 76 to 80 of 89 on hard constraints and from 82 to 85 on action and scope, the same in two paired runs, with no case lost there or on the 150 development cases. `qwen3.5:9b` almost always hands its answer back unchanged: no gain, about 0.85 s more. The runs are in the [eval README](../evals/interpreter/README.md#check-call-10-december-2026).
- `MusicBot.check_pass` turns it off. The 2A eval's `--no-check` uses that to measure the bot without it.

### The repair call

```text
first answer valid ───────────────────────────> check call (above)
first answer cut off at the 1,200 token limit ─> "could not be read", no second call
any other invalid answer ──> one repair call ──> valid: to_intent
                                                 still invalid: "could not be read"
```

`MusicBot._repair` (`music_bot.py`) sends the first call again with two messages added: the refused answer (its first 1,500 characters) and a note naming the rule it broke.

| Sent            | Value                                                                                                                                                                         |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `messages`      | The first call's, unchanged, then the refused answer and the note. The model reads the request again. Ollama has the shared start cached, so the call costs about one answer. |
| `format`        | The same schema as the first call.                                                                                                                                            |
| `num_predict`   | 400. One answer is 130 to 230 tokens, so a repair that goes wrong stops after about 2 to 3 seconds.                                                                           |
| The rule        | `broken_rules` in `interpreter.py`: up to three faults as `where: what`, such as `filters: Value error, Year range is reversed`. It never quotes the answer.                  |
| Everything else | The first call's: `temperature`, `seed`, `num_ctx`, `think`, `keep_alive`.                                                                                                    |

- There is never a second repair, and a repaired answer is not checked. A repaired answer goes through the same validation and `to_intent` as a first answer, and a bad one never searches or changes playback.
- An answer that stopped at the token limit (`done_reason: "length"`) is not repaired. It has already taken several seconds. That a second try would run on again is a judgement, not a measurement: no such answer has turned up to test.
- Why the request is sent again: until 8 December 2026 the repair call saw only the broken answer, with the schema pasted into a system message and no `format`. Measured that day by breaking a real first answer eight ways on `gemma4:12b-it-q4_K_M` and `qwen3.5:9b`: gemma turned prose and a cut-off answer into a search that had lost or changed the lengths asked for, both models copied a reversed range or a length set twice back unchanged, and qwen wrote the schema out to the 1,200 token limit (6.2 s) on four of the eight. The call now fixes all eight on both models in 0.6 to 1.1 s.

### Ollama calls

`backend/library/bot_ollama.py`, through the shared `httpx` client:

| Call                          | Deadline | Notes                                        |
| ----------------------------- | -------- | -------------------------------------------- |
| Model list, capability lookup | 8 s      | Cached about 60 s.                           |
| Inference (`/api/chat`)       | 90 s     | `temperature: 0`, a fixed `seed`, `format`.  |
| Every response                |          | Capped at 128 KiB. No redirects, no retries. |

- `think: false` is sent only when `/api/show` allows it: `thinking.values` includes `false`, or the model has the `thinking` capability with no `thinking` metadata. Otherwise the model default stays.
- Every chat sends `keep_alive: "60s"`. `num_ctx` comes from `/api/show` (the Modelfile's `num_ctx`, raised to 8192 or the trained length; else `*.context_length`; else 8192), capped by `music_bot_context_cap` (default 32768). The check and repair calls send the same value, so Ollama keeps one loaded copy.
- The prompt is estimated at two characters a token, song ids at one. When it would not fit with room for the 1,200-token answer, the bot halves the shown songs, then the upcoming songs, then drops the oldest history.
- A refusal from Ollama puts its `error` text in the chat message. The log gets the status, the first 500 characters of the body, the top-level keys and the format schema, never the messages.
- A loopback address while Musimo runs in Docker gets a hint to use `http://host.docker.internal:11434` (see [settings](settings.md)).

## Preview and confirm in the browser

All in `features/music-bot/`. Every playback action goes through `PlayerProvider`.

| File                  | Job                                                                   |
| --------------------- | --------------------------------------------------------------------- |
| `bot-chat.tsx`        | The provider: the chat's state, the request guards, Clear and Cancel  |
| `use-bot-send.ts`     | One request to `music-bot/chat` and what each kind of answer does     |
| `preview-step.ts`     | Which call stores a search answer: an add edit, a refine or a new one |
| `use-bot-card.ts`     | The card's own actions: refresh, remove, pin, another set, add, undo  |
| `use-bot-commit.ts`   | The confirm and apply flow: edits, play, queue and save               |
| `use-shown-memory.ts` | Reading, adding to and forgetting the server's memory of shown songs  |
| `proposals.ts`        | The proposal routes and the intents sent to them                      |

```text
answer -> proposal, revision 1 -> card shows that stored revision
follow-up while the card is open -> revision 2 of the same proposal
Play / Play next / Add to queue / Replace upcoming / Save as playlist
   -> commit { proposal id, revision, fresh operation id }   (never searches again)
   -> receipt -> PlayerProvider applies the receipt's ids
```

- **What is stored.** When the reply has the engine `intent`, that is what gets stored, so a `total_length` is kept. An "add a song" answer with the same filters is an `add` edit of the open revision, so the server picks the songs. Changed filters store the chat's list as a new proposal, since an edit cannot change a filter.
- **Follow-ups** carry the open revision's `exclude_ids`. Pins travel as `keep_ids` and `pinned_ids` only on a library search.
- **Versions.** Requests send contract version 5. While Discovery is Stay close or Explore, library searches send `filters.discovery` with version 6. Choosing Balanced on a lean sends `balanced` once. Clear chat resets it. An intent with an album or a left-out genre is sent as version 7, whatever the lean.
- **Chips.** Each active filter is a chip on the card. A left-out genre reads "No podcast" and removing it sends "allow podcast again"; an album reads "Album Low Tide" and removing it sends "any album, not just Low Tide". The short-list note names left-out genres beside left-out artists.
- **Total.** The card's Total is the length stored with the revision, which is what a commit approves. When the songs no longer add up to it, the card shows both.
- **Gone songs** are left out and named, with Refresh preview. A kept song whose file cannot play stays and is named; only its Remove stays enabled.
- **Measured facts.** Tempo and loudness show only with a recipe on, only for freshly measured songs, with their coverage. A genre never stands in for them.
- **Unsettled answers.** Each edit and commit press makes its own `operation_id`. No clear answer (network error, timeout, 5xx, 499, or a 200 that is not a revision or receipt) retries once with the same id, then offers Check again. Until it settles, the composer and every card action wait. Clear chat still works.
- **Stale.** `revision_superseded`, `proposal_not_found` and `revision_not_found` offer Refresh preview, which reads the latest revision.
- **Recorded but not applied.** When the server recorded a queue commit but the browser cannot apply it (the queue moved, or is full), the card says so and why.
- **Repeats.** A second commit of the same revision to the same place is sent as `repeat` under a new id. After a reload the browser does not remember, so the server answers `already_committed` and the card asks "Do it again?".
- **Old cards.** A card restored from before revisions has none. Its first press only stores the preview and waits for a second press.
- **Memory.** Once a card is on screen, the chat reports its revision to `memory/shown`, never for a cancelled or superseded request.
- The open revision is in the `musimo.music-bot.preview` browser key. Queue saves outside the bot are in [architecture](architecture.md#queue-writes).

## Storage

Tables are created in `backend/core/schema.py` and read or written by `backend/core/proposal_records.py`. All hold suggestion state, not history.

| Table                    | Schema | Holds                                                                                                                 |
| ------------------------ | ------ | --------------------------------------------------------------------------------------------------------------------- |
| `bot_proposals`          | 10     | One row per proposal: `id`, `latest` revision, `touched` (use counter), `created`, `listener_id` (15).                |
| `bot_proposal_revisions` | 10     | Intent as run, `seed`, ordered `song_ids`, `snapshot`, per-song `checks`, `totals`.                                   |
| `bot_receipts`           | 10, 11 | Keyed by `operation_id`. Commits and edits (target `edit`). 11 dropped the foreign key, so they outlive the proposal. |
| `bot_memory`             | 12     | `profile`, `revision`, `generations`, `acked`, `changed`, `forgotten`.                                                |

The store keeps the 20 most recently used proposals (`PROPOSAL_LIMIT`), the 20 newest revisions of each (`REVISION_LIMIT`) and the 200 newest receipts (`RECEIPT_LIMIT`). Revisions cascade with their proposal.

Recovery:

- `DELETE FROM bot_proposals` drops open previews (revisions go with them).
- `DELETE FROM bot_receipts` drops the memory of past commits, so a retried commit saves again.
- `UPDATE bot_memory SET revision = revision + 1, generations = '[]', forgotten = revision + 1` forgets the shown songs, as the control does. Prefer it to deleting the row, which reuses revision numbers a snapshot may name.

None of these touches a playlist.

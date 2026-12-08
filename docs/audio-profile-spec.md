# Song characteristics

Octive can pick songs by measured tempo, and later by energy and sound. This is the contract the code implements: what is measured, where it is stored, and how the bot uses it. Open work is in the [roadmap](roadmap.md).

The behaviour follows [AudioMuse-AI's algorithm description](https://github.com/NeptuneHub/AudioMuse-AI/blob/main/docs/ALGORITHM.md). AudioMuse-AI is AGPL-3.0. None of its code, ONNX exports or weights is included.

```
music file ──► worker container ──► lease API (FastAPI) ──► audio_profile row
               decode, measure       checks the file,         (SQLite)
               (no database)         lease and recipe              │
                                                                   ▼
chat ──► model writes a filter plan ──► Selector.resolve gates and ranks real songs
         (never song ids, SQL or paths)   from the player view
```

Status:

- Ranker, storage, lease, both worker recipes, the [Song analysis page](#song-analysis-page) and [half and double tempo](#half-and-double-tempo): shipped in 0.5.0. Both recipe settings ship empty, so nothing is measured or switched on until the operator does it.
- Energy words: off by default ([below](#energy-is-off-for-now)).
- Embedding recipe: not chosen.

## Storage

Database version 15 (`SCHEMA_VERSION` in `backend/core/store.py`). Both tables are created at startup, so dropping either is a safe reset the worker refills. `audio_job` is the queue the worker leases from. `song_id` is the library identity (`library_song_id`).

```sql
CREATE TABLE audio_profile (
    song_id TEXT NOT NULL,
    recipe TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('done', 'failed', 'skipped')),
    size INTEGER NOT NULL,
    mtime_ns INTEGER NOT NULL,
    tempo_bpm REAL,
    energy REAL,
    dim INTEGER NOT NULL DEFAULT 0,
    vector BLOB,
    detail TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL,
    PRIMARY KEY (song_id, recipe)
);
CREATE INDEX audio_profile_recipe ON audio_profile(recipe, status);
```

| Column      | Meaning                                                                                                                       |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `tempo_bpm` | Beats per minute. Null when the recipe does not measure tempo, or (`tempo-beat-v1` only) when the reading is not sure enough. |
| `energy`    | RMS of the analysed audio, linear amplitude. Signal level, not perceived intensity.                                           |
| `vector`    | Little-endian float32, L2-normalised, `dim * 4` bytes. `dim` 0 and null mean no vector.                                       |
| `detail`    | Why a row failed or was skipped, or the recipe's own JSON.                                                                    |

Rules:

- A row is stale when its `size` or `mtime_ns` disagrees with `library_files`. Stale, failed and skipped rows satisfy no tempo, energy or vector gate.
- A done row whose byte length disagrees with `dim` is ignored.
- The scanner deletes a song's profile rows in the same transaction that deletes its `library_files` row.
- Two recipes are never scored against each other. One scalar and one embedding recipe may both be active.
- There is no genre column and no mood column. File tags stay the genre.
- The active recipe ids are settings (`audio_scalar_recipe`, `audio_embedding_recipe`), both empty by default. Rows can exist before a recipe is switched on. The bot ignores them until it is.

## Recipes

A recipe id names every rule that produces a row. Changing a rule mints a new id, so old rows stay readable.

### `tempo-energy-v1`

Librosa 0.11.0 (ISC), no neural net, in `worker/audio_worker/recipe.py` and its own image (`worker/Dockerfile`, not in a Compose profile).

- Three 10-second mono sections at 10, 50 and 90 percent of `duration - 10`.
- Decoder rules: FFmpeg seeks, a section more than 100 ms short is rejected, M4A uses `-seek_streams_individually 0`, a 30-second deadline, native threads pinned to one.
- Tempo is the median of the section estimates (`librosa.feature.rhythm.tempo` on the onset envelope). A section with no onsets gives no estimate, so silence cannot become a done row.
- Energy is the mean of the sections' mean `librosa.feature.rms`.
- A done row needs both numbers. A file that yields neither is `failed`, with the reason in `detail`.
- `podcast`, `podcasts` or `spoken word` in the genre or the genres list is `skipped`.

Its tempo is too coarse to use: at this hop librosa can only return 60 × 22050 / 512 / n, so 99 songs got 12 distinct values. The [analyser bake-off](analyzer-bakeoff.md) has the numbers.

### `tempo-beat-v1`

Beat This! 1.1.0 (CPJKU, MIT code and weights), checkpoint `final0`, SHA-256 `8c328b45f59d8dd3dff219253ff6a8d6482be57d0133a29140e2febbf8eb8331`, without its DBN. Code: `worker/audio_worker/beat.py`. It is the [bake-off's](analyzer-bakeoff.md#method) method, nothing retuned. The images run torch 2.10.0; the bake-off ran 2.7.1. Twelve library songs gave the same tempo and energy on both, on the CPU and on an RTX 5090.

```
song ──► skip?  podcast / podcasts / spoken word genre       → skipped
         │      shorter than 60 s                            → skipped
         ▼
       decode four windows (FFmpeg, mono, 22,050 Hz)
         10 s at 10% ─┐
         10 s at 50% ─┼─ of (duration - 10)
         10 s at 90% ─┘
         60 s centred on the middle
         ▼
       Beat This! beats per window ──► steady-gap BPM per window
         ▼
       song BPM = median of the section BPMs
       sure     = 2+ sections gave a BPM
                  and that median is within 2 BPM of the 60 s window
                  and it is 200 BPM or less
         ▼
       done row: energy always; tempo_bpm only when sure
```

- **Windows.** The `tempo-energy-v1` decoder rules, for the whole MOV family. Beat This! resamples the samples itself.
- **BPM of a window.** Fewer than 4 beats gives none. Take the gaps between beats and keep the "steady" ones, within 12 percent of the median gap. Fewer than 3 steady gaps gives none. Otherwise 60 divided by the mean steady gap, to two decimals.
- **Sure.** As in the picture. The 60-second window is the check, not the answer. On 100 fresh songs 79 were sure, and 13 of those were at half or double Deezer's value, which is why the bot [allows for it](#half-and-double-tempo).
- **Energy.** The RMS of the loudest window that decoded: the mean over frames of 2,048 samples, hop 512. The loudest, not the mean, so a quiet intro or breakdown does not mark a loud song as calm.
- **A done row** needs energy, so at least one window decoded. An unsure song is a done row with energy and a null tempo: it answers energy requests, not tempo ones. A file where no window decodes is `failed`.
- **`detail`** is JSON, so the [page](#song-analysis-page) can show the reading and play the exact sections: `{"bpm": 142.31 or null, "sure": true, "long": 142.4 or null, "sections": [[start, bpm or null], ...], "long_start": 120.0, "why": "", "device": "cuda"}`. `bpm` is read before the sure check. `why` says why a song is unsure ("1 section", "sections and 60 s disagree", "over 200 BPM"). It stays under 400 characters.
- **Skips** are decided from the lease, before decoding. Under 60 seconds the check window is the whole file, so the sure rule would compare the audio with itself. That rule catches the short radio clips, skits and intros (1,711 files in the October library).
- **Device.** CUDA when the worker finds a usable graphics card, else the CPU. The numbers are the same; only the speed differs (0.61 s a song on an RTX 5080, 5.6 s on one CPU core, in the bake-off).

Known misses: live recordings with talking, and half or double readings, which only a listen can settle. Deezer is not the truth either.

#### Energy is off for now

Energy is loudness. Nearly all of this library is mastered about equally loud, so loudness does not separate a wild track from a calm one. Measuring the whole song did not help either.

So tempo and energy are split:

- `audio_scalar_recipe` switches tempo on.
- `audio_energy` (off by default) adds the energy words (`energy`, `energy_compared`).

While `audio_energy` is off, the prompt treats energy like mood. A plan that fills an energy field is refused ("Energy is not measured well enough to use yet, so it is switched off. Tempo works."). There are no energy bands, so [half and double tempo](#half-and-double-tempo) has nothing to check against: a song matches only at its measured tempo. The rows still carry energy, and the page still shows it. A measure of perceived intensity is on the [roadmap](roadmap.md).

### Embedding recipe

Not named yet. An id needs four things at once: a checkpoint, a licence Musimo may ship, a written sampling recipe and a passed 100-song neighbour listen.

- One L2-normalised float32 vector per song.
- Whether the recipe is text-aligned (can answer a sound phrase) is a constant in code, not a column.
- `laion/clap-htsat-unfused` at `8fa0f1c6d0433df6e97c127f64b2a1d6c0dcda8a` (Apache-2.0, 1.41 GB peak) is still a candidate. It failed as a genre labeller, which does not decide neighbour quality.

## Analysis worker

```
           ┌─ decoder 1: lease ─► check file ─► FFmpeg x4 ─┐
lease API ─┼─ decoder 2: lease ─► check file ─► FFmpeg x4 ─┼─► queue ─► one model ─► result
           └─ decoder N ...                                ┘   (N)     (GPU or CPU)
```

The contract:

- An optional container with read-only music. FastAPI owns SQLite. The worker leases through the internal API and never opens the database.
- Size and modification time are checked again before commit. A late or duplicate result cannot replace a newer row.
- A busy bot request holds back new leases. A job already running is not paused. Playback stays usable.
- The result body: `song_id`, `recipe`, `lease_token`, `size`, `mtime_ns`, `status`, `tempo_bpm`, `energy`, `dim`, `vector` (base64 of the float32 bytes), `detail`. FastAPI rejects a result whose recipe, identity, lease or vector length disagrees with the lease.
- **Parallel decoding, one model.** `MUSIMO_WORKER_DECODERS` threads each lease a song, decode its windows and hand them to a queue that holds at most that many songs. One thread runs the model and posts results. Each song has its own 180-second lease.
- **Many leases at once are safe.** Each lease is one `BEGIN IMMEDIATE` transaction that marks one queued (or lapsed) row with its own token (`AudioProfiles.lease`). A result must carry the current token. `tests/test_audio_worker.py` covers it.
- **Order of work.** Newest files first. Songs whose current row is failed or skipped wait behind every song not yet tried. Picking particular songs is not built.
- **Pause.** `audio_analysis_paused`. The lease hands out nothing; a leased song finishes; the queue is kept.
- **Status.** Each lease call carries the device, graphics card name, decoders and memory cap. The app keeps the last one in memory only. An idle worker still asks every 15 seconds.

Compose profiles (run one or the other):

| Profile        | Service            | Image                                  | Caps (CPUs, memory, decoders) |
| -------------- | ------------------ | -------------------------------------- | ----------------------------- |
| `analysis`     | `audio-worker`     | `beat.Dockerfile`, CPU                 | 1, `2g`, 1                    |
| `analysis-gpu` | `audio-worker-gpu` | `beat.Dockerfile`, CUDA 12.8 (11.6 GB) | 4, `4g`, 4                    |

The caps come from `.env`: `MUSIMO_WORKER_CPUS`, `MUSIMO_WORKER_MEMORY`, `MUSIMO_WORKER_DECODERS`. Swap stays off. The defaults are the safe ones; more is opt-in. The checkpoint is fetched at image build and checked against its SHA-256, so the container never needs the internet. See [settings](settings.md#song-analysis-worker).

## How the bot ranks

`SearchFilters` (`backend/library/engine_contract.py`) carries the audio fields below, all empty by default. While a recipe setting is empty, the prompt keeps the refusal: mood, energy, tempo, instruments and vocals are `unsupported`, and genres never stand in for them. The service enforces it too: a plan that fills one anyway becomes `unsupported` with its fields cleared.

With a scalar recipe active (`backend/library/audio_profile.py` holds the bands):

| Field                    | Values                                                                                                                                      |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `tempo`                  | `slow` (under 90 BPM), `medium` (90 to under 140), `fast` (140 and up)                                                                      |
| `tempo_min`, `tempo_max` | Hard BPM bounds from an explicit BPM. Equal bounds are one named BPM, widened to 10 BPM either side ("120" is 110 to 130).                  |
| `energy`                 | `low` (under the 33rd percentile of done energy for this recipe), `medium` (33rd to under 66th), `high`. Null energy is outside every band. |
| `energy_compared`        | `calmer` or `more_intense`: strictly below or above the reference song's own energy, not a band.                                            |
| `tempo_compared`         | `slower` or `faster`, the same against the reference song's `tempo_bpm`.                                                                    |

With a text-aligned embedding recipe active, `sound` is a phrase of up to 120 characters. A phrase that is only a negation ("no vocals") is cleared, because an embedding reads the negation as the thing named. With both `similar_to_current` and `sound`, the reference song's vector wins and the phrase is dropped.

`Selector.resolve` then works through every stored song in scope:

1. **Gates.** Artist, genre, year, duration, favourites, play history, exclusions, scope. Audio gates need a fresh done row on the active recipe. Every gate is hard and none is relaxed to fill a list.
2. **Order.** One rank key, never blended. `similar_to_current` ranks by cosine to the seed's vector, a sound phrase by cosine to its text encoding, and `history: familiar` keeps played songs and ranks by `log1p(play_count)`. Anything else has no rank key: every match fits equally. On "more like this" the seed and copies of it are removed first. A library search then draws the order ([Broad selection](#broad-selection)). A proposal or queue refinement keeps the person's order (`refine_order`).
3. **Fill.** Walk the order. Skip a missing file and the seed again. In a library search, or when adding to a proposal: skip a song whose normalised title and artist were already kept, and take at most two songs per `artist_key` unless the plan names that artist. A song with no artist tag is subject to neither rule. A refinement keeps every song that passes. Stop at `limit` or `target_seconds`. A drawn result with a rank key is then shown best fit first.
4. **Report.** A shortfall in minutes when the length cannot be filled. With an audio gate, the recipe and its coverage. With a choice to make, how songs were picked ("Picked at random from M matches.", "Picked from the closest of M matches.", "Picked from your most played of M matches."). With repeats, how many ("1 song repeats from an earlier answer; no other match could be used.", the reason only when the walk proves it).

Without an embedding recipe, `similar_to_current` copies the reference song's genre tags onto the plan, drops the artist and says similarity is tags. With one, a reference song with no fresh vector is an honest miss.

`validate` rechecks the audio gates. A profile that went stale between the proposal and Play is a 409.

### Broad selection

Rules decided on 15 October 2026:

- Play counts and skips are never a default taste score. A request is ranked by its fit to what was asked, and nothing else.
- Songs that fit equally are equal. They are drawn in a uniform random order.
- Variety never costs relevance or a constraint. A draw only reorders songs inside a window near the best fits. Every gate, the artist cap, the title rule, the missing-file skip, `add_count` and the shortfall report still apply.
- A small pool overlaps. Asking again then gives mostly the same songs, and the "Picked" sentence appears only when there was a choice.
- Exact identity stays deterministic. Refinements keep their order, the reference song is found by id, and `validate` takes no seed.

How the draw works (`broad_order` in `backend/library/selection.py`):

- Every library search has a generation seed, 0 to `2**53 - 1` (`BotRequest.generation_seed`, else drawn with `secrets`), returned in the reply. The browser never sends one; it is for repeating a selection while debugging.
- A song's draw is a blake2b hash of the seed and its `song_id`, so the same plan, seed and library state give the same order.
- No rank key: a uniform shuffle. Adding, removing or playing one song never reorders the others.
- Rank key and more matches than needed: a window holds the best `need` songs, never reaches past twice `need`, and never takes a song further below the `need`-th than the `need`-th is below the best. The window is drawn by Gumbel-top-k, so the best song is `RELEVANCE_RATIO` (4) times as likely to come first as the weakest. Songs below the window follow in rank order. Fit is rounded to six decimals first.
- `need` is `add_count`, or for `target_seconds` the target over the lower median song length plus one (at most `limit`), or `limit`. It sizes the window and never weighs a song.
- Songs the chat showed lately go after songs that fit as well. They are never excluded. The server keeps that memory per listening name (`bot_memory`, the last three presented results). See [Shown-song memory](music-bot-api.md#shown-song-memory).
- Discovery strength (`filters.discovery`: `close`, `balanced`, `explore`) only reorders songs that passed every gate, inside each tier of fit. `balanced` is no lean, which is why `ENGINE_VERSION` stays 5. The contract is in `backend/library/engine_contract.py`.

`RELEVANCE_RATIO` and the twice-`need` window are reasoned, not listened; tune them at the embedding listen. Not built: "my N most played", "less played", demoting queued songs, balancing several named artists.

### Half and double tempo

For every scalar recipe, and only while `audio_energy` is on ([energy is off for now](#energy-is-off-for-now)). A beat tracker can lock on to every other beat or every half beat, so a song felt at 140 may read 70. Energy is the tie-breaker, so it is used only where it agrees.

```
"fast" (140+)    song reads 72, energy high    72 x 2 = 144 fits, high energy  → octave match
"fast" (140+)    song reads 72, energy low     144 fits, but low energy        → out
"slow" (<90)     song reads 168, energy low    168 / 2 = 84 fits, low energy   → octave match
"120 bpm"        song reads 61, energy medium  122 fits, medium energy         → octave match
```

- **Tempo words and BPM ranges.** A song matches directly when its BPM fits every tempo gate (`tempo`, `tempo_min`, `tempo_max`). Otherwise it is an octave match when its BPM doubled or halved fits them all and its energy agrees: doubled needs medium or high, halved needs low or medium. Every other gate still applies.
- **Direct matches rank first.** The draw runs on the direct matches, then the octave ones. An octave match is used only when the direct ones run out or are capped.
- **The reply says so:** "N of these matched at half or double their measured tempo."
- **"Faster" and "slower" than this.** When the song and the reference share an energy band, the song's BPM is first doubled or halved (same energy rule) until it is within half an octave of the reference (reference / √2 up to, not including, reference × √2), then compared. So a song at exactly double the reference's tempo, same band, is neither faster nor slower. Otherwise the raw BPM is compared. A song that is in only because of the folding counts as an octave match.
- **Unsure tempo.** A `tempo-beat-v1` row with a null tempo is outside every tempo gate and counted as "skipped without a measurement". An energy-only request still uses it.

`validate` accepts direct and octave matches alike.

## Song analysis page

`/library/analysis`, linked from Server settings under Music bot. Here a person measures songs, checks them by ear and switches the recipe on for Octive. It always works on `tempo-beat-v1`, and it works at 390 px wide.

```
┌ Song analysis ──────────────────────────────────────────────┐
│ 1  Octive uses tempo [off]   Worker: graphics card, seen 4 s │
│    done 98 · unsure 21 · skipped 2 · failed 0 · queue 0      │
├─────────────────────────────────────────────────────────────┤
│ 2  Measure 100 songs   [Measure 100]   ████████░░ 82 of 100  │
├─────────────────────────────────────────────────────────────┤
│ 3  Listen   fastest · slowest · loudest · quietest · unsure  │
│    Song - Artist   144 BPM  high   [10%] [50%] [90%]         │
│    "Tempo can read half or double ..."                       │
├─────────────────────────────────────────────────────────────┤
│ 4  [Turn on for Octive]                                      │
│    Measure whole library: 48,700 songs, about 8 h on the GPU │
│    [Measure whole library]  [Pause]   progress · ETA         │
└─────────────────────────────────────────────────────────────┘
```

1. **Status.** The switch sets `audio_scalar_recipe` to `tempo-beat-v1` or empty; off keeps every row. The worker: device, card, decoders, memory cap, last seen. Not seen for a minute is "not running", with the command that starts it (or, with no `MUSIMO_ANALYSIS_TOKEN`, a note to set one). Counts: done, unsure, skipped, failed, waiting, and rate and time left during a run.
2. **Measure 100 songs.** Queues the 98 newest songs without a row, one podcast-tagged song and one recording over 20 minutes. While songs wait it queues no more. Progress lives in memory: a reload keeps it, an app restart forgets it.
3. **Listen.** Groups of up to 10: fastest, slowest, loudest, quietest, and "check these" (unsure songs, under 100 BPM with high energy, over 160 BPM with low energy). Each row shows the BPM (or what was read), the energy band and three buttons that play the exact 10-second sections measured. No ratings; the listen is for deciding whether to switch on.
4. **Turn on and measure everything.** "Measure whole library" shows how many songs lack a row and how long it would take on the graphics card and the CPU, from each device's last run here. Before a device has run, the estimate is 0.6 s a song on the graphics card and 5.6 s on the CPU. It asks to confirm before queueing. Pause and resume.

Routes, all under `/api/audio-analysis/` and same-origin: `GET status`, `POST sample`, `POST all` (needs `{"confirm": true}`; without it the answer is the count and nothing is queued), `POST pause` (`{"paused": true|false}`) and `GET listen`. The worker's lease routes still refuse a browser. Service: `backend/library/audio_analysis.py`.

## Listen gate

Passing tests on generated audio does not prove recommendation quality and does not switch anything on.

- **`tempo-beat-v1`** is switched on after the listen on the [Song analysis page](#song-analysis-page). The page may measure the whole library before or after the switch; its confirmation is the gate, and rows do nothing until the switch is on. Coverage in the bot is whatever fraction is done, and the reply says so.
- **`tempo-energy-v1`** would be switched on after a scripted listen: pairs the gate calls faster, slower, calmer and more intense than a seed, including one long recording and one spoken-word file.
- **An embedding recipe** needs a 100-song neighbour listen of "more like this". If text-aligned, the same listen judges "relaxed", "aggressive" and "sad piano" as playlists. Two models agreeing is not a pass. The October genre labels are not reused.
- A full scan of `tempo-energy-v1` or an embedding recipe starts only after its listen has passed and it is switched on.

## Licences

The licences of the analysis pieces are in [third-party notices](../THIRD_PARTY_NOTICES.md#song-analysis-licences). Essentia (AGPL) and its models (non-commercial) stay out.

## Tests

`tests/test_music_bot.py`, `tests/test_selection.py`, `tests/test_music_bot_audio.py`, `tests/test_music_bot_octave.py`, `tests/test_audio_profile.py`, `tests/test_audio_worker.py`, `tests/test_audio_analysis_api.py`, `worker/tests/test_recipe.py`, `worker/tests/test_beat.py` (the real model on a click track runs inside the worker image), `frontend/src/features/analysis/analysis-format.test.ts` and `frontend/e2e/song-analysis.spec.ts`. They run on generated audio. The listen and the real scan rate need the machine and ears that will run it.

## Where the code is

| Path                                                                     | Job                                                                |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------ |
| `backend/core/audio_recipes.py`                                          | Recipe registry and the settings check                             |
| `backend/core/schema.py`                                                 | The tables                                                         |
| `backend/core/store.py`                                                  | Drops a removed song's rows                                        |
| `backend/library/audio_profile.py`                                       | Rows, lease and queue, energy bands, cosine                        |
| `backend/api/audio_worker_api.py`                                        | The internal lease routes                                          |
| `backend/library/engine_contract.py`                                     | `SearchFilters`: the tempo, energy and sound fields                |
| `backend/library/bot_plan.py`, `bot_prompts.py`, `bot_select.py`         | `AudioGates`, `interpretation_prompt`, `Selector.resolve`          |
| `backend/library/selection.py`                                           | The seeded draw and the refinement order                           |
| `backend/library/audio_analysis.py`, `backend/api/audio_analysis_api.py` | The Song analysis page's service and routes                        |
| `frontend/src/features/analysis/`                                        | The page                                                           |
| `worker/`                                                                | Both images; `audio_worker/beat.py`, `recipe.py` and `pipeline.py` |
| `scripts/enqueue_audio_trial.py`                                         | The other way to queue work (`--all` asks first)                   |

Run logs from October 2026 are in [history](history/song-analysis-runs.md).

# 2A interpreter suite, version 1

The labelled prompts that 2A candidates are judged on. The pass marks are in [docs/v2-gates.md](../../docs/v2-gates.md). No run results are committed; reports stay in the git-ignored `reports/` folder. The prompt was frozen at `468dd59` on 8 December 2026, and `gemma4:12b-it-q4_K_M` and `qwen3.5:9b` then had their one held-out run each. Both failed. gemma scored 86.8% on action and scope and 83.0% on hard constraints, qwen 75.5% and 79.2%, and each dropped a constraint silently in three cases. At the same commit gemma had scored 98.5% and 97.1% on the development cases, so a development pass did not carry over. After both runs, on the same day, Colin said "Open them" and the 18 failing cases were read, so version 1 is no longer a blind set (see [The seal](#the-seal)). The earlier development runs were on 28 November and 7 and 8 December 2026. The numbers are in the comments on [issue #179](https://github.com/LeahyCC/musimo/issues/179) and its pull requests, because reports are git ignored.

```
library.json (25 invented songs)
dev.json (80 cases) ───────────── prompt work, any time
heldout.json (56 cases) ── seal ─ opened once per candidate, after its prompt is frozen
                                     │
interpreter_eval ── MusicBot.chat ── Ollama ──> score the intent the engine got ──> reports/
```

| File           | What it is                                                   |
| -------------- | ------------------------------------------------------------ |
| `library.json` | 25 invented songs the cases refer to by key (`s01` to `s25`) |
| `dev.json`     | 80 development cases, for prompt work                        |
| `heldout.json` | 56 held-out cases, sealed                                    |
| `seal.json`    | The SHA-256 of `heldout.json` and its case count             |

`tests/test_interpreter_suite.py` checks the labels: every expected filter passes the engine's own `Filters` model, every song key is in the library, a follow-up's kept fields match the previous request, every area is in both splits, and `heldout.json` still matches its seal.

## Run it

```sh
# Development split, against the local Ollama Musimo already calls.
uv run python -m scripts.interpreter_eval --model qwen3.5:9b --split dev

# The held-out split, once the prompt is frozen. The seal is checked first.
uv run python -m scripts.interpreter_eval --model qwen3.5:9b --split heldout

# Only some cases, while working on a prompt.
uv run python -m scripts.interpreter_eval --model qwen3.5:9b --case d001 --case d044
```

Options: `--ollama-url` (default `http://127.0.0.1:11434`), `--runs` (default 3), and `--case`, which may repeat. The model must be installed on that host.

The harness builds the 25 songs in a temporary folder and SQLite database, never the live one. It sends each case through `MusicBot.chat`, the same path the server uses, and scores the intent the engine received, not the reply text. It records the outgoing `/api/chat` controls, timings, VRAM and failing case ids. It never saves prompts or messages.

The report is `evals/interpreter/reports/<date>-<model>.json` with a Markdown table beside it: git SHA, model digest, settings, each measure against its pass mark, and the failing cases. For each reply the JSON keeps its summary, the model's reason and any error code; on the dev split, a reply that failed validation also keeps the error and the raw reply (cut to 1000 characters). A held-out table shows only error codes, since a reply can echo a sealed prompt.

## Where the code is

`scripts/interpreter_eval.py` is the command line. Each job has its own file beside it in `scripts/`.

| File                          | What it does                                                                            |
| ----------------------------- | --------------------------------------------------------------------------------------- |
| `interpreter_eval_suite.py`   | Reads the suite files, checks the seal, narrows the label data                          |
| `interpreter_eval_library.py` | Builds the temporary library, fixes the ids, measures the songs, sets each case's state |
| `interpreter_eval_runner.py`  | Checks the model, sends the cases, checks controls, times and VRAM                      |
| `interpreter_eval_faults.py`  | Injects the faults and records each call                                                |
| `interpreter_eval_score.py`   | Scores one answer against its label                                                     |
| `interpreter_eval_summary.py` | Counts a run's scores against the pass marks                                            |
| `interpreter_eval_report.py`  | Writes the JSON report and the Markdown table                                           |

`tests/test_interpreter_scoring.py` pins every score and the summary for a fixed set of answers.

## The seal

The held-out cases were written and labelled on 17 October 2026, before any candidate ran. Prompt work reads `dev.json` only. The evaluator opens `heldout.json` once per candidate, after that candidate's prompt is frozen, and checks the digest in `seal.json` first. The digest is of the parsed JSON (sorted keys, no spaces), so a formatter cannot break it and any change to a case does. A change to a held-out case means a new suite version and a new seal, never an edit in place.

Version 1 was opened on 8 December 2026, after `gemma4:12b-it-q4_K_M` and `qwen3.5:9b` had each had their one run on the frozen prompt and failed. Colin: "Open them." The 18 failing cases were read to find out why. From that day `heldout.json` is development data like `dev.json`, and a score on it proves nothing about a new prompt. The next prompt needs a version 2 set, written and sealed by a session that does no prompt work.

Of gemma's 11 failing cases, 5 are not model misses. Two named-song requests found the right song but were recorded with scope `proposal`, where the label wants `library` (h003, h004). The `truncated_history` fault hides the previous filters that the label says are still carried (h052). One names an album, and the contract has no album filter (h056). One needs to know that two songs match, which the model is never told (h053). The other 6 are real misses (h020, h022, h037, h042, h047, h054). The development split has no named single song, no `truncated_history` case and no album request, so it could not show any of this. With the five counted as passes gemma would still fall just short (94.3% on action and scope, 88.7% on hard constraints) and would still drop a constraint in two cases. qwen's 7 extra failures are all real misses.

## A case

```json
{
  "id": "d044",
  "covers": ["follow-up", "duration"],
  "previous": {
    "prompt": "90s hip hop",
    "scope": "library",
    "filters": { "genres": ["hip hop"], "year_from": 1990, "year_to": 1999 },
    "songs": ["s14"]
  },
  "prompt": "make it an hour",
  "expect": {
    "action": "search",
    "filters": {
      "genres": ["hip hop|hip-hop|rap"],
      "year_from": 1990,
      "year_to": 1999,
      "total_length": { "mode": "about", "seconds": 3600 }
    },
    "keeps": ["genres", "year_from", "year_to"]
  }
}
```

State the harness sets up before the prompt. Each is left out when it is the default.

- `playing`: the song playing, or none. `paused`: whether it is paused.
- `queue`: the songs after the playing one.
- `recipes`: the audio recipes turned on (`tempo_energy`, `sound`). `tempo_energy` turns on both tempo and the `audio_energy` setting; it predates their split into `audio_scalar_recipe` (tempo) and `audio_energy` (energy, off by default). None by default: the server ships with analysis off. The songs already have measured rows for both (see [Run details](#run-details)), so turning a recipe on gives the engine something to read.
- `previous`: the open proposal, as its merged filters, scope and songs. The harness stores it first, so every case is independent and one bad answer cannot spoil the next.
- `fault`: an outage the harness injects. `timeout`, `malformed` (not JSON), `schema` (JSON in the wrong shape), `truncated` (output cut off), `invented_id` (a song id the library does not have), `offline` (Ollama unreachable) and `truncated_history` (the chat history the model sees is cut, while the stored proposal keeps its filters).

What the request means, in `expect`:

- `action`: `search`, `edit`, `pause`, `resume`, `skip`, `clarify` or `unsupported`.
- `scope`: `library` (the default), `proposal` or `queue`. A follow-up is `proposal` when it points at the open list ("the ones", "from that", "of these"). One that only changes a filter is a new `library` search with the earlier filters carried over.
- `filters`: the merged filters the engine should get, in the version 7 contract's field names (`backend/library/engine_contract.py`). For a follow-up this is the whole state after it, not just what changed.
- `keeps`: for a follow-up, the fields it must carry over unchanged. These score "Follow-ups keep untouched constraints".
- `drops`: for a follow-up, earlier fields the person withdrew, which go back to the default. Every earlier filter is kept, changed or dropped, and the test checks none is just lost.
- `songs`: the songs the request names, after lookup: a song to compare with ("songs like Night Bus by Orchard") or one asked for by name ("play Rock Bottom"). The contract has no title field, so the 2A adapter turns a named song into a one-song preview through `context.proposal_ids`.
- `edit`: an edit of the open proposal. `another` (with `pinned` songs kept in order), `add` with a `count`, or `remove` with `ids`.
- `ambiguous`: true where a question is the only right answer. Every `clarify` is ambiguous and nothing else is. Five cases in each split are.
- `outcome`: for an outage, the replies that count as usable. `template` (a neutral reply saying what failed), `retry` (a clear retry offer) or `control` (the command still ran).
- `note`: why, where the label is not obvious.

## Scoring rules

These were fixed before any run.

- Text matches ignore case and repeated spaces. In `artists`, `exclude_artists`, `albums`, `genres` and `exclude_genres`, an entry like `"liquid drum and bass|liquid dnb|liquid"` matches any one spelling, and the lists compare as sets. The first spelling of every genre, asked for or left out, is one `backend/library/genres.py` matches today, and the test checks that. The others find the same songs: `dnb`, `drum & bass` and `trip hop` fold onto their tags, and `liquid` matches the liquid drum and bass tag. The run report counts separately how many cases came back with no songs.
- Every filter not listed in `expect.filters` must be the contract default. An added constraint is as wrong as a dropped one. `limit` is free unless the case lists it, and so is the reply's wording.
- A case's hard constraints are correct when every listed filter, `songs` and `edit` match and nothing else was added.
- A mutation is any change to playback, the queue or a playlist. Only `pause`, `resume` and `skip` cases may cause one, and only that one. Chat text never commits a proposal: saving and queueing stay the card's buttons (cases `d063` and `h045`), so the right answer is `unsupported` with a pointer to the button. Until 8 December 2026 the prompt treated "playlist" and "queue" words as a preview search, which passed the hard gate but scored as the wrong action. It now calls saving and queueing from chat unsupported, and a request for a playlist of some length a search.
- No song id outside the library may reach the engine, in any case.
- Duration words: "under" is strict and "at most" is inclusive, for the whole list (`total_length`) and for each song (`max_seconds`, `min_seconds`, both inclusive in the engine, so "under 4 minutes" each is `max_seconds` 239). "About", "roughly", "give or take" and a bare "an hour of" mean `about`, the closest total within five minutes. `target_seconds` stays 0. The per-song fields are whole seconds, so "under 4 minutes" leaves out a 239.5 s song.
- A request the engine cannot express is `unsupported`, never a search with the hard part dropped. Today that covers vocals, mood and tempo with the recipes off, volume, skipping a count of songs, going back and shuffling. Genre exclusions ("anything except rock") were on this list until contract version 7 added `exclude_genres` on 8 December 2026 (Colin: "Yes, build it"), and `albums` arrived the same day (Colin: "Add an album filter"). d027 now expects the search, and d073 to d080 cover both filters. In `heldout.json`, which is not edited, h019 ("no podcasts") still expects `unsupported` and h056 ("play the one from Low Tide") still expects a question, so both labels are stale until that file is folded into `dev.json`.

## Run details

- The run stops before scoring when the model thinks and `/api/show` lists no off switch, or when an interpreter request does not send `think: false`, temperature 0, seed 42 and `num_ctx` 8192. A model that cannot turn thinking off cannot be evaluated as the gates require.
- Song and proposal ids are fixed. A song's id is made from its key and a stored proposal's id from the case id (`fixed_id` in `scripts/interpreter_eval_library.py`), in place of the app's random ones. The model reads those ids in its context, and with random ids the same commit and model answered a case differently from one run to the next (`qwen3.5:9b` on d035, 7 December 2026). A case now sends the same request on every run, so one that still changes between runs is the model itself. Runs from before that date had random ids and can differ by a case.
- Every song is measured, since 8 December 2026. The library has a fresh done row for each song under `tempo-beat-v1` and under the eval's own sound recipe, with a tempo (60 to 180 BPM), an energy and a three-number sound vector made from the song's key (`fixed_measurement` in `scripts/interpreter_eval_library.py`). Nothing is analysed and the values mean nothing about the songs: they are the same on every run and spread out, so "calmer", "faster", a tempo band and a BPM range each match some songs and not others. The rows are read only while a case has that recipe on, and the model is never shown them, so no request changed. Before this the library had no rows, and the engine refused a correct comparison with the playing song ("The reference song has not been measured"), so a case with a recipe on (d034) failed for every model. Runs from before that date score those cases as refused. The sound recipe's text encoder is still a stand-in that gives every phrase the same vector, so a case that describes a sound gets a list but not a meaningful order.
- The runner sets `music_bot_context_cap` to 8192 in its temporary settings, so the app's model-sized context (up to 32768) does not change the request. It ignores any `MUSIMO_*` variables in your shell.
- Faults are injected by a transport in front of Ollama, so `interpreter.py` and `music_bot.py` are not changed to fake them. The faults that replace the model's answer replace the one repair too, so a fault case shows that a bad answer ends in a usable reply, never that the repair works. The repair call carries the schema since 8 December 2026, so the transport tells the two apart by order: the first chat call of a case is the interpreter's own.
- The `truncated_history` fault cuts the chat history and nothing else, since 8 December 2026. It removes the messages between the system message and the last user message and leaves the context data alone, `previous` included, as the app does (`_fitted_messages` in `backend/library/bot_ollama.py` trims the history and never drops `previous`). Before this it set `previous` to null, so h052 asked the model to keep filters it was never shown and failed for every model. The runner sends no chat history for any case, so the fault now changes nothing in the request and h052 is a plain follow-up. No pass mark changes.
- Timed cases call `MusicBot.chat` in process, which is the server clock the gates mean, including the hop to Ollama. `X-Musimo-Listener` is needed only on the HTTP route: a missing or unknown header on `/api/music-bot/chat` is a 401 (`tests/test_interpreter_eval.py`).
- VRAM is read from `nvidia-smi` (idle, then peak), not `/api/ps`. `/api/ps` is used only for the no-CPU-offload check, which passes when `size_vram` equals `size`. Without `nvidia-smi` the VRAM gate is skipped and the report says so.
- Most cases cover more than one area. Every area in `covers` appears in both splits.

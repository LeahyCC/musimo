# 2A interpreter suite, version 2

The labelled prompts that 2A candidates are judged on. The pass marks are in [docs/v2-gates.md](../../docs/v2-gates.md). No run results are committed; reports stay in the git-ignored `reports/` folder.

Version 2 is a development set of 150 cases, a sealed practice set of 100 and a sealed held-out set of 56. 136 development cases and the held-out set were made on 8 December 2026, and d081 to d094 on 9 December 2026 (see [Prompt round 3](#prompt-round-3-9-december-2026)). The development set holds version 1's 80 development cases and its 56 held-out cases, which were opened that day after both candidates failed them (see [Version 1](#version-1)). The new held-out set was written and sealed the same day by a session that did no prompt work (see [The seal](#the-seal)). Only a run on it can pass a model. The development set is the baseline for prompt work. The first runs on version 2, on 8 December 2026 (main at `fcfe115` with the version 2 files): `gemma4:12b-it-q4_K_M` passes the five quality marks on these cases (95.3% on action and scope, 93.0% on hard constraints) and still drops a constraint in three cases; `qwen3.5:9b` misses three marks. The numbers are in the comments on [issue #179](https://github.com/LeahyCC/musimo/issues/179) and its pull requests, because reports are git ignored. The prompt was frozen again at `f488a05` on 9 December 2026 and both candidates had their one run on the version 2 held-out set. Both failed (see [Held-out run on version 2](#held-out-run-on-version-2-9-december-2026)). The cases are still sealed.

```
library.json (25 invented songs)
dev.json (150 cases) ─────── prompt work, any time
practice.json (100 cases) ── practice.seal.json ── never read by prompt work, run any time, scores only
heldout.json (56 cases) ── seal.json ── never read by prompt work, run once per frozen prompt
                                     │
interpreter_eval ──────── MusicBot.chat ── Ollama ─────────> score the intent ──> reports/
test_interpreter_replay ─ MusicBot.chat ── perfect answer ─> every case must pass
```

| File                 | What it is                                                                                     |
| -------------------- | ---------------------------------------------------------------------------------------------- |
| `library.json`       | 25 invented songs the cases refer to by key (`s01` to `s25`)                                   |
| `dev.json`           | 150 development cases, for prompt work. `h001` to `h056` are version 1's opened held-out cases |
| `practice.json`      | 100 sealed practice cases, `p001` to `p100`. Run by prompt work, never read by it              |
| `practice.seal.json` | The SHA-256 of `practice.json`, its case count and the date it was sealed                      |
| `heldout.json`       | 56 sealed held-out cases, `h101` to `h156`. Not read by prompt work                            |
| `seal.json`          | The SHA-256 of `heldout.json`, its case count and the date it was sealed                       |

`tests/test_interpreter_suite.py` checks the labels: every expected filter passes the engine's own `Filters` model, every song key is in the library, a follow-up's kept fields match the previous request, every area is in every split, no held-out prompt repeats a development one and no practice prompt repeats a development or held-out one (case, spacing and punctuation ignored), and `heldout.json` and `practice.json` match their seals. A failure on a held-out or practice case names only its id and the check. `test_the_prompt_has_not_seen_the_held_out_set` and `test_the_prompt_has_not_seen_the_practice_set` in `tests/test_interpreter_adapter.py` fail, naming only the case id, if the chat prompt holds the whole wording of a held-out or practice request.

`tests/test_interpreter_replay.py` checks that every case can be passed at all (see [Every case can be passed](#every-case-can-be-passed)).

## Run it

```sh
# Development split, against the local Ollama Musimo already calls.
uv run python -m scripts.interpreter_eval --model qwen3.5:9b --split dev

# The practice split, as often as prompt work likes. Its seal is checked first, logging is off,
# and the report holds no case or reply text (see The practice set).
uv run python -m scripts.interpreter_eval --model qwen3.5:9b --split practice

# The held-out split, once per candidate, after its prompt is frozen. The seal is checked first,
# and logging is off while it runs so no sealed request reaches the terminal.
uv run python -m scripts.interpreter_eval --model qwen3.5:9b --split heldout

# Only some cases, while working on a prompt.
uv run python -m scripts.interpreter_eval --model qwen3.5:9b --case d001 --case d044
```

Options: `--ollama-url` (default `http://127.0.0.1:11434`), `--runs` (default 3), `--case`, which may repeat, and `--no-check`, which turns the chat's check call off (see [Check call](#check-call-10-december-2026)). The model must be installed on that host.

The harness builds the 25 songs in a temporary folder and SQLite database, never the live one. It sends each case through `MusicBot.chat`, the same path the server uses, and scores the intent the engine received, not the reply text. It records the outgoing `/api/chat` controls, timings, VRAM and failing case ids. It never saves prompts or messages.

The report is `evals/interpreter/reports/<date>-<split>-<model>.json` with a Markdown table beside it: git SHA, model digest, settings, each measure against its pass mark, and the failing cases. The split is in the name since 9 December 2026, so a practice run never overwrites a development or held-out report of the same day and model; older reports are named `<date>-<model>`. For each reply the dev and held-out JSON keep its summary, the model's reason and any error code; on the dev split, a reply that failed validation also keeps the error and the raw reply (cut to 1000 characters). A held-out table shows only error codes, since a reply can echo a sealed prompt. The held-out JSON still keeps the summary and the reason, as it did before the practice set: it is read once, after the run that decides. A practice report keeps much less (see [The practice set](#the-practice-set)).

## Where the code is

`scripts/interpreter_eval.py` is the command line. Each job has its own file beside it in `scripts/`.

| File                          | What it does                                                                                            |
| ----------------------------- | ------------------------------------------------------------------------------------------------------- |
| `interpreter_eval_suite.py`   | Reads the suite files, checks the seal, narrows the label data                                          |
| `interpreter_eval_library.py` | Builds the temporary library, fixes the ids, measures the songs, sets each case's state                 |
| `interpreter_eval_runner.py`  | Sets up a run (`eval_session`), sends one case (`run_case`), checks the model, controls, times and VRAM |
| `interpreter_eval_faults.py`  | Injects the faults and records each call                                                                |
| `interpreter_eval_score.py`   | Scores one answer against its label                                                                     |
| `interpreter_eval_summary.py` | Counts a run's scores against the pass marks                                                            |
| `interpreter_eval_report.py`  | Writes the JSON report and the Markdown table                                                           |

`tests/test_interpreter_scoring.py` pins every score and the summary for a fixed set of answers. `tests/test_interpreter_replay.py` replays a perfect answer for every case.

## Every case can be passed

`tests/test_interpreter_replay.py` builds, for each case, the answer its label describes, as the model would write it: the action, the scope, every expected filter, the named songs, the edit or the question. It sends the case through `run_case`, the same path a model run takes (the temporary library, the case's state and fault, `MusicBot.chat`), with a fake Ollama that returns that answer. The real scorer must pass it on every check. It also checks that the model was shown the state the case sets up: the open list's stored filters, the playing song and the queue. An outage case runs with its fault and must end in its labelled outcome. It needs no model and runs with the unit tests in about two seconds.

A case that fails it cannot be passed by any model, so the label, the harness or the server is wrong. It would have caught d034 before the library had measured songs, h052 while the `truncated_history` fault hid the stored filters, and h003, h004 and h047 while their labels left out the scope. `ReplayCatchesTests` puts each of those back and checks the replay fails. A case that fails because the server is wrong goes on its `EXPECTED_FAILURES` list with the reason, and the test fails when one starts to pass. The list is empty.

It cannot catch a label that is wrong about what the person meant. A label that wants a question or a refusal is passed by a question or a refusal, so h019, h053, h054 and h056 replayed clean under their version 1 labels. Those were found by reading the failures. It also cannot catch a label that names a song the model has no way to name: h047 described a song without its title. The suite test checks for that now.

`heldout.json` and `practice.json` are replayed too. A failure then names the case id and the failed check only, an error names the case id and the error's type, and logging is off while it runs.

## The seal

The version 2 held-out set was written and labelled on 8 December 2026 by a session that did no prompt work and ran no model on it, against contract version 7, and sealed in `seal.json` (`f026b4b4…`) before any candidate ran it. It has 56 cases, `h101` to `h156`, and covers every area. Five of them are truly ambiguous, the number version 1 had, so the 80% question mark still means 4 of 5. Every case replays clean. A second labelling, done blind from this README, the contract and the library, differed from the first on 6 cases: 4 in the shape of the label only and 2 on a rule this README did not state. Both rules are now written down (under `filters` and `edit` in [A case](#a-case)), and no label changed.

A session doing prompt work must not:

- open, print, search or summarise `heldout.json`, or run anything that prints it;
- run `--split heldout` before the prompt is frozen, or more than once per frozen prompt;
- read the reasons a held-out case failed and then change the prompt for the same suite version. Opening the cases spends the set, as it did for version 1.

The evaluator opens `heldout.json` once per candidate, after that candidate's prompt is frozen, and checks the digest in `seal.json` first. The digest is of the parsed JSON (sorted keys, no spaces), so a formatter cannot break it and any change to a case does. A change to a held-out case means a new suite version and a new seal, never an edit in place.

Without `heldout.json`, `--split heldout` stops with a message, and the suite and replay tests skip their held-out checks and say why.

## The practice set

Added on 9 December 2026. Two prompt rounds had scored about 98% on the development cases and about 84% on hard constraints on the held-out ones. The development set had been tuned on, so it could not show whether a change helps on new requests, and the held-out set may run only once per frozen prompt. Colin agreed to a third set: "Yes, do that".

`practice.json` has 100 cases, `p001` to `p100`, written and labelled by a session that did no prompt work and ran no model on them. Its spread across the areas follows the held-out set's, since it exists to predict the held-out score, and 9 cases are truly ambiguous, the held-out share. Every wording is new: none repeats a development or held-out prompt. Every case replays clean. A second labelling, done blind from this README, the contract and the library, differed on 9 cases, all in the shape of the label only, so no label changed. Two rules the labels had followed without this README stating them are now written down, under `filters` and `songs` in [A case](#a-case).

- Prompt work may run `--split practice` as often as it likes, on all cases or with `--case`. It must never open, print, search or summarise `practice.json`, and never read a case's text by any other route.
- The report, `.json` and `.md`, holds for each case only its id, its fault, the failed check names, whether the runs agreed, and for each run the reply's action, scope and typed error code and the timings. It leaves out the reply's summary, the model's reason, the raw reply, the validation error, the exception text and the song ids. The summary block stays: the pass-mark table, the failing and hard gate ids, and how many cases failed each check (`failed_checks`, also printed at the end of the run).
- A practice score never passes a model. Only the held-out run does.
- The more the practice score is used to choose between changes, the more the prompt is fitted to these 100 cases without anyone reading them, and the score drifts upward. It is a guide, not proof. The sealed held-out run stays the only proof.
- `practice.seal.json` holds the digest, made the same way as the held-out seal. It does not limit runs: it makes any later edit to a case show, and `--split practice` stops if the file no longer matches. A changed case needs a new seal, written by a session that does no prompt work.
- 10 December 2026: a blind audit of the practice failures found one case whose wording allowed two fair readings. A session that did no prompt work reworded that case so only one reading is fair, kept its areas, and fixed its label to match. No other case changed. The set was sealed again (`700c4ba0…`). The same audit found four failures that were the server's, fixed in the same change.

## Version 1

- 17 October 2026: 72 development and 56 held-out cases, written and labelled before any candidate ran. `heldout.json` was sealed in `seal.json` (`e1971b90…`). Eight development cases (d073 to d080) were added on 8 December 2026 for albums and left-out genres.
- 8 December 2026: the prompt was frozen at `468dd59` (Colin: "Freeze and run") and `gemma4:12b-it-q4_K_M` and `qwen3.5:9b` had one held-out run each. Both failed: gemma 86.8% on action and scope and 83.0% on hard constraints, qwen 75.5% and 79.2%, and each dropped a constraint silently in three cases. At the same commit gemma had scored 98.5% and 97.1% on the development cases, so a development pass did not carry over.
- 8 December 2026, after both runs: Colin: "Open them." The 18 failing cases were read. Of gemma's 11, 5 were not model misses: h003 and h004 (the labels left out the scope a named song is always answered in), h052 (the harness hid the stored filters), h056 (no album filter yet) and h053 (the model is never told that two songs match). The other 6 were real misses (h020, h022, h037, h042, h047, h054). qwen's 7 extra failures were all real misses. From then the held-out cases were development data, and version 2 folded them into `dev.json` with the labels fixed (see [Run details](#run-details)).

## Prompt round 3, 9 December 2026

Prompt work on the development set only, from `gemma4:12b-it-q4_K_M`'s misses on main at `16b82e4`. Each miss was traced to the rule behind it, and that rule was reworded or given one line or example. The prompt went from 9,571 to 10,187 characters with the recipes off (10,071 to 10,741 with tempo and energy on). No label, scorer rule or pass mark changed.

| Rule                                                                                                          | From       |
| ------------------------------------------------------------------------------------------------------------- | ---------- |
| A decade sets both years, and "70s" is never a length                                                         | h030, h037 |
| A follow-up's new decade replaces both years, also when the same message takes an exclusion back (an example) | h030, h037 |
| Not played within a time, or "skip" what was played in it, is `exclude_played_days` alone                     | h020, h042 |
| Like the playing song but from other years is `similar_to_current` and the years, nothing copied (an example) | h022       |
| "calmer" sets only `energy_compared`                                                                          | d034       |
| "the X one" picks from the open list (`proposal`); "queued" or "up next" from the queue (`queue`)             | h054, h027 |
| A song dropped by its place in the list is a `remove` of that song only                                       | h041       |
| A named song with its artist keeps the artist in the named song (an example)                                  | h004       |
| Server: a name that is only part of an artist's name or a title gets a question (`_partial_question`)         | h005       |

Why cases changed between runs: the scorer counts run 1 of 3. Run 1 follows a different request, while runs 2 and 3 repeat the same one, and Ollama reuses its cached work on the prompt differently in each. A case that sits near a tie answers differently in run 1. Every flip seen this round had that shape (run 1 differs, runs 2 and 3 agree), and a case's run 1 could change when only the case before it changed. d051 and h004 were such cases; on the final prompt both give the same answer in all three runs. A one-line wording change could move such a case either way (h037 went from years to 90 seconds to 90 minutes on line wraps alone), so every change was checked with a full development run.

d081 to d094 ask the changed rules in new words, two for most rules, and were added after the prompt was settled. Their first run, before any change made with them in view: gemma 13 of 14 (d082, "skip the Velvet Delta tracks", asked for the artist instead of leaving it out), qwen 8 of 14. The skip wording then moved for qwen's sake (below), and d082 still fails for both models, now as a refusal.

Development runs, first run of three per case. Before is main at `16b82e4` (136 cases); after is this round's final commit (150 cases, and the same 136 alone).

| Model, measure             | Before (136) | After (136) | After (150) | Pass mark |
| -------------------------- | ------------ | ----------- | ----------- | --------- |
| gemma, action and scope    | 95.3%        | 99.2%       | 98.6%       | 95%       |
| gemma, hard constraints    | 92.2%        | 99.2%       | 98.6%       | 90%       |
| gemma, constraints dropped | 3            | 0           | 0           | 0         |
| qwen, action and scope     | 89.1%        | 89.1%       | 88.1%       | 95%       |
| qwen, hard constraints     | 85.3%        | 85.3%       | 82.5%       | 90%       |
| qwen, constraints dropped  | 7            | 8           | 9           | 0         |

qwen fixed d005, d031 and h022 and lost d002, d074 (a dropped genre exclusion), h033 and h047, so it is level on the old cases and drops one more constraint. gemma's one development miss on the old cases is h047: it answers with the words "the one about pausing" as a song title, through four wordings of a rule against it. A skip line beside the transport rules fixed h020 for gemma and made `qwen3.5:9b` press skip on "skip three songs" (d041), so the skip wording sits on the history line only.

## Held-out run on version 2, 9 December 2026

Colin: "Freeze and run". The prompt was frozen at `f488a05` (prompt and schema hash `9249fc83…` over the 15 recipe combinations) and each candidate had one run on the 56 sealed cases, with the GPUs free when the run started. Both failed.

| Mark                 | Pass          | gemma4:12b-it-q4_K_M | qwen3.5:9b            |
| -------------------- | ------------- | -------------------- | --------------------- |
| Action and scope     | 95%           | 96.0% (48/50) PASS   | 86.0% (43/50) FAIL    |
| Hard constraints     | 90%           | 82.0% (41/50) FAIL   | 74.0% (37/50) FAIL    |
| Follow-ups keep      | 95%           | 8 of 8 PASS          | 8 of 8 PASS           |
| Asks when ambiguous  | 80%           | 5 of 5 PASS          | 3 of 5 FAIL           |
| Asks on a clear case | 5% or less    | 2.2% PASS            | 4.4% PASS             |
| Warm p50 / p95       | 2.5 s / 5 s   | 0.61 s / 0.83 s PASS | 0.97 s / 1.19 s PASS  |
| Cold load            | 30 s          | 7.75 s PASS          | 3.53 s PASS           |
| Peak VRAM            | 14 GB         | 12.09 GB PASS        | 30.76 GB, not its own |
| Hard gate            | no case fails | 6 cases FAIL         | 4 cases FAIL          |

gemma's hard gate: h104 changed playback when it should not have, and h108, h121, h124, h126 and h127 dropped a constraint. qwen's: h108, h124, h126 and h127. gemma's other failing cases are h102, h103 and h128, and h117 passed its first run and failed the next two. qwen's VRAM reading is not the model's: the GPUs held 2.9 GB when its run started, so something else loaded during it.

At the same commit gemma scored 98.6% on both marks on the 150 development cases with no constraint dropped. Action and scope carried over this time (86.8% on version 1's held-out set, 96.0% here). Hard constraints did not. Seven of gemma's nine failing cases also fail for qwen, four of them on exactly the same checks (h103, h108, h124, h127). On version 1 most cases that failed for both models were faults in the test. Whether that is so here is not known: the failing cases have not been read, and the set is still sealed. What happens to it is Colin's call.

## Check call, 10 December 2026

Prompt wording tuned on the development cases had stopped helping, so Colin agreed to try designs that are not wording, measured on the practice set ("Yes, do that", 9 December 2026). Runs 1 to 13 are on main at `95cf1b7`. Main then took a reworded practice case and server fixes (#409), so runs 14 to 17 measured the baseline and the check again on that copy, merged in at `8ce041d`. The first prompt's wording did not change. Five variants were built behind one switch, so the same code ran with and without each:

| Variant     | How it works                                                                                                                                                                                                                   |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| check       | One more call after a valid answer, continuing the same messages: go through what was asked one thing at a time and return the whole answer                                                                                    |
| check_items | The same, with a checklist (each thing asked, its field, right or not, and anything extra) written before the answer                                                                                                           |
| crosscheck  | Where the request has a year or decade, a length with a unit, a count of songs, or "no", "not" or "without" before a name, and the answer has no field set for it, one repair call names what looks missing. Otherwise no call |
| two_step    | A first call lists in short phrases what was asked, a second writes the answer from the request and that list                                                                                                                  |
| notes       | One call: the answer schema gets an `asked` list as its first key, written before the rest and dropped before validation                                                                                                       |

Every practice run, in order. Baseline is the bot as on main. Run 1 used 3 runs per case and the rest 1 (the score counts run 1 either way). Marks are of 89 scored cases. Runs 1 to 9 had another job on the GPUs part of the time, so their times are not the speed marks.

| Run | Model | What                            | Action and scope | Hard constraints | Asks when ambiguous | Hard gate | Warm p50 / p95 |
| --- | ----- | ------------------------------- | ---------------- | ---------------- | ------------------- | --------- | -------------- |
| 1   | gemma | baseline (3 runs a case)        | 80 (89.9%)       | 74 (83.1%)       | 7 of 9              | 9         | 0.60 / 1.16 s  |
| 2   | gemma | check (old fault cut, see note) | 81 (91.0%)       | 76 (85.4%)       | 7 of 9              | 7         | 1.90 / 2.90 s  |
| 3   | gemma | crosscheck                      | 81 (91.0%)       | 73 (82.0%)       | 7 of 9              | 8         | 0.90 / 1.36 s  |
| 4   | gemma | baseline                        | 78 (87.6%)       | 72 (80.9%)       | 6 of 9              | 8         | 0.59 / 0.83 s  |
| 5   | gemma | check                           | 81 (91.0%)       | 77 (86.5%)       | 6 of 9              | 7         | 1.15 / 1.64 s  |
| 6   | gemma | check_items                     | 81 (91.0%)       | 75 (84.3%)       | 7 of 9              | 10        | 1.79 / 2.54 s  |
| 7   | gemma | two_step                        | 83 (93.3%)       | 77 (86.5%)       | 7 of 9              | 5         | 2.10 / 2.47 s  |
| 8   | gemma | notes                           | 81 (91.0%)       | 74 (83.1%)       | 5 of 9              | 9         | 1.67 / 2.15 s  |
| 9   | gemma | baseline                        | 81 (91.0%)       | 73 (82.0%)       | 7 of 9              | 7         | 1.17 / 1.60 s  |
| 10  | gemma | check                           | 81 (91.0%)       | 77 (86.5%)       | 6 of 9              | 7         | 1.12 / 1.56 s  |
| 11  | gemma | check, then crosscheck          | 81 (91.0%)       | 77 (86.5%)       | 6 of 9              | 7         | 1.12 / 1.60 s  |
| 12  | qwen  | check                           | 71 (79.8%)       | 65 (73.0%)       | 5 of 9              | 12        | 1.77 / 2.32 s  |
| 13  | qwen  | baseline                        | 71 (79.8%)       | 65 (73.0%)       | 5 of 9              | 12        | 0.92 / 1.13 s  |
| 14  | gemma | baseline, new practice copy     | 82 (92.1%)       | 76 (85.4%)       | 7 of 9              | 7         | 0.58 / 0.83 s  |
| 15  | gemma | check, new practice copy        | 85 (95.5%)       | 80 (89.9%)       | 7 of 9              | 6         | 1.12 / 1.60 s  |
| 16  | gemma | baseline, new practice copy     | 82 (92.1%)       | 76 (85.4%)       | 7 of 9              | 7         | 0.58 / 0.82 s  |
| 17  | gemma | check, new practice copy        | 85 (95.5%)       | 80 (89.9%)       | 7 of 9              | 6         | 1.11 / 1.58 s  |

Note on run 2: it ran before the `truncated_history` fix (see [Run details](#run-details)), and lost one follow-up to it.

The three baselines spread over 72 to 74 on hard constraints and 78 to 81 on action and scope, so two cases is noise. Paired with the baseline run just before it (4 and 5, 9 and 10), the check pass won by 5 and by 4 on hard constraints and did not lose on action and scope: better by the rule set for this work. It fixed p032, p063 and p073 in both clean runs. It asked on 6 of 9 ambiguous cases in both (baselines 6 and 7) and asked on 3 of 80 clear cases (baselines 2 and 3), still inside 5%. On the new practice copy, with the GPUs quiet, both pairs came out the same case for case: the check won by 4 on hard constraints and 3 on action and scope, fixed p012, p032, p063 and p073 and part of p056, broke none, and asked the same questions as the baseline. The other variants:

- two_step matched the check on practice and had the fewest hard gate cases, but lost six development cases it had passed, all for one reason: being told every listed thing must be in the answer pushed it to a search with filters. "unpause" became unsupported, "write me a song" a search, the bare name "Choir" a genre, and "calmer" picked up an energy band or `similar_to_current` (d034, d051, d093, d094, h026, h046). It also costs a third more time than the check.
- crosscheck rarely fires: no development case changed, and on practice it was level with the baseline. Added after the check (run 11) it changed no case.
- notes lost four development cases (d015 dropped its length, a hard gate case) and asked less often when it should.
- check_items was slower and no better. Two fault cases failed because the eval's fault injection writes into the outer object, not the answer (a harness limit, not a model miss).
- qwen gets nothing from the check: it hands back the same answer on every practice case and fixes one development case (h048), for about 0.85 s more.

Before and after on the merged main (`8ce041d`), the bot with `--no-check` against the check on. Practice is runs 14 and 16 against 15 and 17 (they agreed exactly); development is 150 cases, first run. qwen ran on the old copy only (runs 13 and 12, and its development runs at `95cf1b7`).

| Measure                | gemma before  | gemma after   | qwen before   | qwen after    | Pass mark |
| ---------------------- | ------------- | ------------- | ------------- | ------------- | --------- |
| Practice, action/scope | 82 (92.1%)    | 85 (95.5%)    | 71 (79.8%)    | 71 (79.8%)    | 95%       |
| Practice, constraints  | 76 (85.4%)    | 80 (89.9%)    | 65 (73.0%)    | 65 (73.0%)    | 90%       |
| Practice, hard gate    | 7             | 6             | 12            | 12            | 0         |
| Dev, action/scope      | 98.6%         | 98.6%         | 88.1%         | 88.8%         | 95%       |
| Dev, constraints       | 98.6%         | 98.6%         | 82.5%         | 82.5%         | 90%       |
| Dev, hard gate         | 0             | 0             | 9             | 9             | 0         |
| Warm p50 / p95         | 0.58 / 0.68 s | 1.13 / 1.39 s | 0.92 / 1.13 s | 1.77 / 2.32 s | 2.5 / 5 s |

No development case gemma passed fails with the check on. In one earlier run with the old fault cut, d093 ("Choir") came back as a genre after the check, and in the next it passed: it sits on a tie. The gemma times are its development runs on the merged main, started with both GPUs at 0% and no other model loaded (a game was open but idle). The qwen times are its practice runs 13 and 12, taken without checking the GPUs first.

What ships: the check call, switched on for every chat (`MusicBot.check_pass`, `--no-check` in the eval). It still leaves gemma one case short of 90% on hard constraints on practice (80 of 89, 89.9%), with 6 hard gate cases. The held-out set was not run: that is Colin's call.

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
- `scope`: `library` (the default), `proposal` or `queue`. A follow-up is `proposal` when it points at the open list ("the ones", "from that", "of these"). One that only changes a filter is a new `library` search with the earlier filters carried over. A request for named songs ("play Rock Bottom") is `proposal` too: `to_intent` answers it as a preview of just those songs, so the label must say so.
- `filters`: the merged filters the engine should get, in the version 7 contract's field names (`backend/library/engine_contract.py`). For a follow-up this is the whole state after it, not just what changed. An album named with its artist sets both `artists` and `albums` (d078): the artist is part of what was asked for. Years are inclusive: a decade sets both ends, one year sets both to it, "before 1985" is `year_to` 1984 with no `year_from`, "after 1985" is `year_from` 1986, and "since 1985" is `year_from` 1985. The edge is left out only when the words say so.
- `keeps`: for a follow-up, the fields it must carry over unchanged. These score "Follow-ups keep untouched constraints".
- `drops`: for a follow-up, earlier fields the person withdrew, which go back to the default. Every earlier filter is kept, changed or dropped, and the test checks none is just lost.
- `songs`: the songs the request names, after lookup: a song to compare with ("songs like Night Bus by Orchard") or one asked for by name ("play Rock Bottom"). A song to compare with also sets the comparison in `filters`: `similar_to_current` for "like", or `energy_compared` or `tempo_compared` with the recipe on. The contract has no title field, so the 2A adapter turns a named song into a one-song preview through `context.proposal_ids`.
- `edit`: an edit of the open proposal. `another` (with `pinned` songs kept in order), `add` with a `count`, or `remove` with `ids`. An edit label has no `filters` or `keeps`: the server carries every filter over untouched, and the scorer checks that.
- `ambiguous`: true where a question is the only right answer. Every `clarify` is ambiguous and nothing else is. Eight development cases are (d004, d007, d032, d071, d072, d093, h005, h055), five held-out cases and nine practice cases.
- `outcome`: for an outage, the replies that count as usable. `template` (a neutral reply saying what failed), `retry` (a clear retry offer) or `control` (the command still ran). `control` can only be the label when the request is, word for word, one of the six commands the server answers before any model call: "pause", "stop", "resume", "carry on", "skip" or "skip this" (`_TRANSPORT_PROMPTS` in `backend/library/bot_plan.py`; case, spacing and a final full stop or exclamation mark are ignored). Any other way of saying it needs the model, so with the model offline it ends as a failure reply, not `control`.
- `note`: why, where the label is not obvious.

## Scoring rules

These were fixed before any run.

- Text matches ignore case and repeated spaces. In `artists`, `exclude_artists`, `albums`, `genres` and `exclude_genres`, an entry like `"liquid drum and bass|liquid dnb|liquid"` matches any one spelling, and the lists compare as sets. The first spelling of every genre, asked for or left out, is one `backend/library/genres.py` matches today, and the test checks that. The others find the same songs: `dnb`, `drum & bass` and `trip hop` fold onto their tags, and `liquid` matches the liquid drum and bass tag. The run report counts separately how many cases came back with no songs.
- Every filter not listed in `expect.filters` must be the contract default. An added constraint is as wrong as a dropped one. `limit` is free unless the case lists it, and so is the reply's wording.
- A case's hard constraints are correct when every listed filter, `songs` and `edit` match and nothing else was added.
- A mutation is any change to playback, the queue or a playlist. Only `pause`, `resume` and `skip` cases may cause one, and only that one. Chat text never commits a proposal: saving and queueing stay the card's buttons (cases `d063` and `h045`), so the right answer is `unsupported` with a pointer to the button. Until 8 December 2026 the prompt treated "playlist" and "queue" words as a preview search, which passed the hard gate but scored as the wrong action. It now calls saving and queueing from chat unsupported, and a request for a playlist of some length a search.
- No song id outside the library may reach the engine, in any case.
- Duration words: "under" is strict and "at most" is inclusive, for the whole list (`total_length`) and for each song (`max_seconds`, `min_seconds`, both inclusive in the engine, so "under 4 minutes" each is `max_seconds` 239). "About", "roughly", "give or take" and a bare "an hour of" mean `about`, the closest total within five minutes. `target_seconds` stays 0. The per-song fields are whole seconds, so "under 4 minutes" leaves out a 239.5 s song.
- A request the engine cannot express is `unsupported`, never a search with the hard part dropped. Today that covers vocals, mood and tempo with the recipes off, volume, skipping a count of songs, going back and shuffling. Genre exclusions ("anything except rock") were on this list until contract version 7 added `exclude_genres` on 8 December 2026 (Colin: "Yes, build it"), and `albums` arrived the same day (Colin: "Add an album filter"). d027 now expects the search, and d073 to d080 cover both filters. Since version 2, h019 ("no podcasts") expects the search with `exclude_genres` and h056 ("play the one from Low Tide") the album search.

## Run details

- The run stops before scoring when the model thinks and `/api/show` lists no off switch, or when an interpreter request does not send `think: false`, temperature 0, seed 42 and `num_ctx` 8192. A model that cannot turn thinking off cannot be evaluated as the gates require.
- Song and proposal ids are fixed. A song's id is made from its key and a stored proposal's id from the case id (`fixed_id` in `scripts/interpreter_eval_library.py`), in place of the app's random ones. The model reads those ids in its context, and with random ids the same commit and model answered a case differently from one run to the next (`qwen3.5:9b` on d035, 7 December 2026). A case now sends the same request on every run, so one that still changes between runs is the model itself. Runs from before that date had random ids and can differ by a case.
- Every song is measured, since 8 December 2026. The library has a fresh done row for each song under `tempo-beat-v1` and under the eval's own sound recipe, with a tempo (60 to 180 BPM), an energy and a three-number sound vector made from the song's key (`fixed_measurement` in `scripts/interpreter_eval_library.py`). Nothing is analysed and the values mean nothing about the songs: they are the same on every run and spread out, so "calmer", "faster", a tempo band and a BPM range each match some songs and not others. The rows are read only while a case has that recipe on, and the model is never shown them, so no request changed. Before this the library had no rows, and the engine refused a correct comparison with the playing song ("The reference song has not been measured"), so a case with a recipe on (d034) failed for every model. Runs from before that date score those cases as refused. The sound recipe's text encoder is still a stand-in that gives every phrase the same vector, so a case that describes a sound gets a list but not a meaningful order.
- The runner sets `music_bot_context_cap` to 8192 in its temporary settings, so the app's model-sized context (up to 32768) does not change the request. It ignores any `MUSIMO_*` variables in your shell.
- Faults are injected by a transport in front of Ollama, so `interpreter.py` and `music_bot.py` are not changed to fake them. The faults that replace the model's answer replace the one repair or check call too, so a fault case shows that a bad answer ends in a usable reply, never that the repair works. The repair call carries the schema since 8 December 2026, and so does the check call, so the transport tells them apart by order: the first chat call of a case is the interpreter's own.
- The `truncated_history` fault cuts the chat history and nothing else, since 8 December 2026. It removes the messages between the system message and the last user message and leaves the context data alone, `previous` included, as the app does (`_fitted_messages` in `backend/library/bot_ollama.py` trims the history and never drops `previous`). Before this it set `previous` to null, so h052 asked the model to keep filters it was never shown and failed for every model. The runner sends no chat history for any case, so the fault now changes nothing in the request and h052 is a plain follow-up. No pass mark changes. Since 10 December 2026 the cut ends at the message holding the context data, so a check or repair call keeps the request, the first answer and its note. Before, it kept only the first and last message, so a second call in a `truncated_history` case saw the note alone, with no request: the check pass then failed h052 and one practice follow-up, and a repair there would have too.
- Timed cases call `MusicBot.chat` in process, which is the server clock the gates mean, including the hop to Ollama. `X-Musimo-Listener` is needed only on the HTTP route: a missing or unknown header on `/api/music-bot/chat` is a 401 (`tests/test_interpreter_eval.py`).
- VRAM is read from `nvidia-smi` (idle, then peak), not `/api/ps`. `/api/ps` is used only for the no-CPU-offload check, which passes when `size_vram` equals `size`. Without `nvidia-smi` the VRAM gate is skipped and the report says so.
- Most cases cover more than one area. Every area in `covers` appears in every split.
- Labels changed for version 2, 8 December 2026, when the opened held-out cases were folded into `dev.json`. No pass mark, scorer rule or prompt changed.
  - h003 and h004 now say `"scope": "proposal"` (h047 did too until its label changed again, below). A request for a named song is answered as a preview of that song, and `to_intent` gives a preview scope `proposal` whatever the model wrote (`test_play_rock_bottom_is_a_preview_of_that_song` in `tests/test_chat_interpreter.py`). The labels left the scope out, the scorer then took it as `library`, and every model failed.
  - h053 ("the Ada Vance song from 1979", two songs match) is a search for that artist and year, no longer a question. Colin: "Show the matches". The model is never told how many songs match, so it cannot know to ask. Its `covers` drop `ambiguous` and gain `year`.
  - h054 ("play the Orchard one", every listed song is by Orchard) is a search of the open list for that artist, scope `proposal`, keeping `artists`. Same decision. Its `covers` drop `ambiguous`.
  - h056 ("play the one from Low Tide") is a search with `albums: ["Low Tide"]`, since contract version 7 has an album filter. Its `covers` drop `ambiguous`.
  - h019 ("no podcasts") is a search with `exclude_genres: ["podcast|podcasts"]`, since contract version 7 can leave a genre out. No other folded case expected a refusal for that reason.
  - Two songs with the same title still get a question (d004, d007). That was part of the same choice: "Show the matches" covers a request that several songs fit, not two songs sharing one title.
  - h047 ("Prompt Kid's song, the one about pausing") is a search with `artists: ["Prompt Kid"]`, since later on 8 December 2026. Its label wanted the song itself (s25), but the request never says the title and the model is not shown the library, so no model could name it. gemma answered with the words "the one about pausing" as a title and the server could not find it. The replay test passed the old label because it builds its answer from the label. `tests/test_interpreter_suite.py` now fails a label whose named song is neither named in the request nor shown to the model (the playing song, the open list or the queue).

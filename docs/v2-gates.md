# V2 gates: interpreter, persona and audio evidence

The pass marks for packages 2A, 3A and 4A of [#179](https://github.com/LeahyCC/musimo/issues/179), frozen before any candidate runs so no threshold is chosen after seeing a result. Signed off by Colin, 17 October 2026.

```
2A interpreter --pass--> 3A persona
4A audio evidence (separate track)
each: freeze prompt or candidate -> one run on the sealed held-out set -> compare with the marks below
```

Owner answers are marked **Colin**. The rest are recommendations Colin signed off. A change to a threshold needs a dated note here saying why, made before the run it affects.

## 2A: local interpreter

### Host and models

- **Colin:** the model runs on another computer, through Ollama. Musimo reaches it at the `ollama_url` setting.
- **Colin:** that computer is pancakes (Ryzen 9 9900X, 128 GB RAM, two RTX 5090 GPUs with 32 GB VRAM each), with Ollama reached directly (PAIR no longer runs on pancakes).
- Note, 27 November 2026: the host line said one RTX 5080 16 GB through PAIR, which was out of date.
- Note, 2 November 2026: the host line used to say 32 GB RAM, which was out of date. Colin: "128 GB is the one to trust, the doc is old." Stock `llama3.1:8b` was installed on 2 November as the baseline; Colin's reason: "Abliterated models skew safety tests."
- **Colin:** candidates are 9B to 12B models. Claude does not inspect or download models on that machine. Colin installs the candidates.
- Shortlist rule: two to four instruct models in that range that Ollama can run with structured JSON output, at Q4_K_M or Q5_K_M, whose licence allows personal use. Each must fit in VRAM with `num_ctx` 8192 and no CPU offload. llama3.1:8b passed 20/20 in the [earlier check](history/music-bot-review-fixes.md) and is kept as the baseline, not as a candidate.
- Each model runs with temperature 0 and a fixed seed. Each case runs three times so the report shows whether answers change between runs.
- Note, 7 December 2026: the runner now gives the eval library fixed song and proposal ids. They were random on every run and the model reads them, so one case in 68 could move between two runs of the same commit. Runs from before this date can differ by a case for that reason. No pass mark changes.
- Note, 8 December 2026: the runner now gives every song in the eval library a fixed, made-up tempo, energy and sound row. The library had none, so with a recipe on the engine refused a correct comparison with the playing song, and such a case (d034 on the development split) failed for every model. Runs from before this date score recipe cases as refused. No pass mark changes.
- Note, 8 December 2026: the `truncated_history` fault used to set the stored `previous` proposal to null in the model's context, which the app never does (it only trims chat history). h052 asked the model to keep filters it was never shown, so it failed for every model before this date. The fault now cuts the chat history and leaves `previous` alone. The runner sends no history, so h052 is now a plain follow-up. No pass mark changes.

### The prompt suite

- Version 1, about 120 cases, written and labelled before any candidate runs. Each case records the intended meaning (action, scope, every hard constraint, follow-up state), not only a valid JSON shape.
- Split: about 70 development cases for prompt work, about 50 held-out cases sealed with a checksum. The held-out set runs once per candidate, after its prompt is frozen.
- Written 17 October 2026 as [evals/interpreter](../evals/interpreter/README.md): 72 development and 56 held-out cases, sealed in `evals/interpreter/seal.json`. That README has what the cases cover, the scoring rules and the seal. Five held-out cases are truly ambiguous, so the 80% question mark means at least 4 of 5. The same session wrote both splits, so the 2A prompt work should be done by a session that has not read `heldout.json`.
- Note, 8 December 2026: the suite is version 2. Version 1's held-out cases were opened that day after both candidates failed them (Colin: "Open them"), so they can no longer judge a prompt. Version 2 folds them into the development set, 136 cases in all, and fixes the labels that reading showed wrong (each change and its reason is in the suite README's run details). `tests/test_interpreter_replay.py` now checks that every case can be passed. There is no held-out set until a new one is written and sealed by a session that does no prompt work. No pass mark changes, and the quality marks are still measured on the held-out set. The line above about five truly ambiguous held-out cases describes version 1. Seven development cases are truly ambiguous now. The count for the new held-out set, and so what the 80% question mark means there, is fixed when that set is written.
- Note, 8 December 2026: the version 2 held-out set exists and is sealed: 56 cases (`h101` to `h156`) in `evals/interpreter/heldout.json`, digest `f026b4b4…` in `seal.json`. It was written and labelled by a session that did no prompt work and ran no model on it, every case replays clean, and a blind second labelling was compared with the first. Five of its cases are truly ambiguous, as in version 1, so the "asks when ambiguous" mark of 80% still means at least 4 of 5. No pass mark changes. The 2A prompt work reads `dev.json` only and runs the held-out set once per frozen prompt.
- Note, 9 December 2026: two rounds failed the same way, about 98% on the development cases and about 84% on hard constraints on the held-out ones, and the development set can no longer show whether a change helps on requests nobody tuned on. Colin agreed to a third set ("Yes, do that", to: "A blind practice set. About 100 new cases written by a separate session. Prompt work never reads them, only sees the score, and can run them as often as needed. The sealed set stays for the final one-shot"). `evals/interpreter/practice.json` has 100 cases (`p001` to `p100`), nine of them truly ambiguous, sealed in `practice.seal.json` so any edit to a case shows. Prompt work runs it with `--split practice` as often as it likes and sees only scores and check names. No pass mark changes, and a practice score never passes a model: only the held-out run does.

### 2A pass marks

Hard gates, where one failure fails the model:

- No mutation of playback, queue or playlists that was not approved.
- No hard constraint silently dropped in an acceptance case.
- No invented song id reaching the engine.
- Every outage case ends in a usable reply (a template, a structured control or a clear retry).

Quality, measured on the held-out set:

| Measure                                   | Pass                          |
| ----------------------------------------- | ----------------------------- |
| Action and scope correct                  | at least 95%                  |
| Every hard constraint correct in a case   | at least 90%                  |
| Follow-ups keep untouched constraints     | at least 95%                  |
| Asks a question on a truly ambiguous case | at least 80%                  |
| Asks a question on a clear case           | at most 5%                    |
| Warm interpreter call, p50 / p95          | at most 2.5 s / 5 s           |
| Cold load                                 | at most 30 s                  |
| Peak VRAM at `num_ctx` 8192               | at most 14 GB, no CPU offload |

The bot now sends the model's own `num_ctx`, up to `music_bot_context_cap` (default 32768), not a fixed 8192. VRAM grows with the context, so a model that passes at 8192 can offload at 32768. Measure peak VRAM at the `num_ctx` the bot will actually send for that model, or lower `music_bot_context_cap` to 8192 for the run, and record which. The interpreter eval pins the cap to 8192 in its own settings (`runner_settings` in `scripts/interpreter_eval_runner.py`).

Latency includes the network hop to the other computer and is measured from the Musimo server. Retrieval and rendering time are reported separately.

## 3A: persona

- **Colin:** a playful voice.
- The same model as the interpreter, called after it in a separate validated call, only once the engine has a verified outcome. The neutral templates stay, and are used whenever the persona is off, fails, or misses its time budget.
- The persona gets the outcome as data: counts, totals, ids, action status. Song titles and tags in it are untrusted text, never instructions. It cannot execute anything.

Pass marks, on at least 50 recorded engine outcomes rendered in both voices:

- Hard: the selected ids, constraints and action status are identical in both voices. No "playing", "saved" or "added" before a confirmed receipt. Any number or song title in the persona's text must match the deterministic fields, checked by code; a mismatch falls back to the neutral template.
- A failed or offline model gives a truthful neutral reply every time.
- Warm render p95 at most 3 s. Over budget, the neutral reply is shown.

## 4A: audio evidence

### Labels

- **Colin:** see the repo. The [genre trial](history/genre-analysis-trial.md) has 28 clips Colin labelled on 14 October. The 13 held-out answers have been opened and reviewed, so they cannot validate a new candidate ([label review](history/genre-label-review.md)). All 28 become development data.
- A new blind set of about 120 clips, half development, half held-out. The held-out export is checksummed and not opened until every frozen candidate has run once.
- The set is chosen for the hard cases in #179: liquid versus other drum and bass, vocal versus instrumental, loud but mellow versus quiet but intense, tempo changes, long intros and spoken word. Labels say what was heard in the section played, and allow "unknown".
- Built by `scripts/pick_label_4a.py`, labelled at `/label-4a`, exported by `scripts/export_label_4a.py`. [evals/audio](../evals/audio/README.md) has the label meanings, the seal rule and the commands.

### Candidates

| Candidate                               | Use                           | Status                                                                 |
| --------------------------------------- | ----------------------------- | ---------------------------------------------------------------------- |
| Saved tags plus MFCC                    | Baseline for every comparison | Kept                                                                   |
| `laion/clap-htsat-unfused` at `8fa0f1c` | Neighbours and text phrases   | Candidate. Apache-2.0, peak 1.41 GB in the worker                      |
| Discogs-EffNet                          | Style labels                  | Only if its weight licence allows Musimo's use; confirm before any run |
| MusiCNN                                 | Neighbours                    | Only after the weight file's own licence is confirmed                  |
| AudioMuse DCLAP                         | None                          | Excluded, AGPL-3.0                                                     |

A candidate that does not fit the worker's 2 GB, one-CPU, no-swap budget fails. The budget is not raised for it.

### 4A pass marks

On the held-out set:

| Measure                                                         | Pass                                                                    |
| --------------------------------------------------------------- | ----------------------------------------------------------------------- |
| A strict attribute (liquid, vocals present) when not abstaining | precision at least 0.90                                                 |
| Songs it decides on rather than abstains                        | at least 60%                                                            |
| Gain over the tag baseline's precision                          | at least 10 points                                                      |
| Neighbours: blind listen of 100 seeds, top 5 judged a fit       | at least 70%, and 10 points over MFCC                                   |
| Tempo within 4%, half and double time reported separately       | at least 85%                                                            |
| Worker peak memory                                              | at most 1.8 GB                                                          |
| Throughput                                                      | at least 5 songs a minute, so 44,070 tracks take about six days or less |

Missing, failed or stale rows count as abstentions, never as a negative label. A passing candidate still needs separate sign-off before activation and before a full-library scan.

## What happens next

1. 2A: no model has passed. The prompt was frozen at `468dd59` on 8 December 2026 (Colin: "Freeze and run") and each model had one held-out run with `scripts/interpreter_eval.py`. `gemma4:12b-it-q4_K_M` (digest `6114515d63c1`): action and scope 86.8%, hard constraints 83.0%, follow-ups 8 of 9, asked on 2 of 5 ambiguous cases, asked on 2.1% of clear cases, and three cases dropped a constraint silently (h022, h037, h052). `qwen3.5:9b` (digest `56671c2ab938`): 75.5%, 79.2%, 8 of 9, 1 of 5, 0%, and three dropped constraints (h022, h047, h052). Both passed the speed and cold load marks (warm p50 and p95 of 0.57 s and 0.74 s for gemma, 0.78 s and 0.96 s for qwen). qwen peaked at 8.51 GB of VRAM with nothing else loaded. gemma's reading of 46.68 GB is not its own, because another model loaded itself during the run. At the same commit gemma had passed the five quality marks on the development cases (98.5% and 97.1% on the first two), so a development pass did not carry over to cases the prompt work never saw. After both runs, on the same day, Colin said "Open them" and the 18 failing cases were read. Version 1 of the held-out set is no longer blind, so the next prompt needs a new sealed set first. Of gemma's 11 failing cases, 5 are not model misses. Two named-song requests found the right song but were recorded with scope `proposal`, where the label wants `library` (h003, h004). The `truncated_history` fault hides the previous filters that the label says are still carried (h052). One names an album, and the contract has no album filter (h056). One needs to know that two songs match, which the model is never told (h053). The other 6 are real misses (h020, h022, h037, h042, h047, h054). The development split has no named single song, no `truncated_history` case and no album request, so it could not show any of this. With the five counted as passes gemma would still fall just short (94.3% on action and scope, 88.7% on hard constraints) and would still drop a constraint in two cases. qwen's 7 extra failures are all real misses. What to build next is Colin's call. The same day he chose two filters the failures showed missing. Albums: "Add an album filter". Leaving a genre out: "Yes, build it". Contract version 7 adds `albums` and `exclude_genres`. Suite version 2 folded the opened held-out cases into the development split the same day and fixed the labels of h019 ("no podcasts") and h056 (the album). On version 2's 136 development cases `gemma4:12b-it-q4_K_M` passes the five quality marks (95.3% action and scope, 93.0% hard constraints, 22 of 22 follow-ups, 6 of 7 questions on ambiguous cases, 2.5% questions on clear ones) but drops a constraint silently in three cases (h022, h030, h037). `qwen3.5:9b` misses three marks (87.6%, 84.5%, 4 of 7) and drops a constraint in eight cases. That is the baseline for prompt work. A new held-out set was written and sealed the same day (see the note under The prompt suite). After prompt round 3 the prompt was frozen at `f488a05` on 9 December 2026 (Colin: "Freeze and run") and each model had one run on it. Both failed. `gemma4:12b-it-q4_K_M` passed action and scope (96.0%), follow-ups (8 of 8), questions (5 of 5 ambiguous, 2.2% on clear cases), speed and VRAM (12.09 GB), and failed hard constraints (82.0%) and the hard gate: one case changed playback (h104) and five dropped a constraint (h108, h121, h124, h126, h127). `qwen3.5:9b` failed action and scope (86.0%), hard constraints (74.0%) and questions (3 of 5), and dropped a constraint in four cases. At the same commit gemma had 98.6% on both marks on the development cases, so the constraint score again did not carry over. Seven of gemma's nine failing cases fail for qwen too. The failing cases have not been read and the set is still sealed. What to do with it is Colin's call.
2. 3A starts after a 2A model passes.
3. 4A: build and label the 120-clip blind set and seal its held-out part, then run the frozen candidates once.

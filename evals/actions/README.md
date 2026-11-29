# Playlist and action correctness suite, version 1

Checks that what the server does with a proposal, a commit, an edit, the queue and chat commands is correct. The interpretation suite is in [`evals/interpreter`](../interpreter/README.md).

```
cases.json ──> fresh temp folder, SQLite, 12 invented songs ──> create_app in process
                                                                     │ HTTP calls in order
                                                                     v
                                     check each answer + which counts moved ──> reports/
```

No model, no network and no real library. `cases.json` holds the 12 songs (`s01` to `s12`) and the cases, which say what each one covers. `reports/` is git ignored. `tests/test_action_eval.py` runs every case and tests the scorer on a known-good and a known-bad result.

## A case

```json
{
  "id": "a10",
  "title": "Retrying a playlist commit saves nothing twice and returns the first receipt",
  "covers": ["retry", "playlist"],
  "ollama": "offline",
  "expected_failure": "Why this is a known gap. Left out when the case should pass.",
  "setup": [
    {
      "name": "create",
      "call": "POST /api/music-bot/proposals",
      "json": { "...": "..." },
      "save": { "p": "proposal" },
      "expect": { "status": 200 }
    }
  ],
  "steps": [
    {
      "name": "commit",
      "call": "POST /api/music-bot/proposals/{p.id}/commit",
      "json": { "...": "..." },
      "save": { "r1": "receipt" },
      "expect": { "status": 200, "json": { "replayed": false } }
    }
  ],
  "expect": { "unchanged": ["queue", "plays"], "delta": { "playlists": 1, "receipts": 1 } }
}
```

- `setup` runs first and is checked like `steps`, but the state is read after it. So a case can start from a playing queue or a proposal, and the comparison covers only `steps`.
- `ollama`: left out for the default stub (a canned interpretation), `{ "reply": { ... } }` for a chosen one, or `"offline"` for an unreachable host. Without a `reply`, a chat answers with an empty object.
- A step is `call` (`METHOD /path`), an optional `json` body, optional `save`, and `expect`. `save` keeps `{ "name": "dotted.path" }` from the answer for later steps.
- Names in `{braces}` are filled in paths and bodies. `{s01}` is the id of song `s01`. A string that is only a name keeps its type, so `"{p.ids}"` is the list. `p.ids.0` is an item, and `entry.*.id` is that field of every item.
- Song ids are real: they come from scanning the generated files.

Step `expect`:

- `status`: the HTTP status. Default 200.
- `error`, `error_fields`, `message_has`: the contract's error code, its fields, and a phrase in its message.
- `json`: dotted path to an exact value. `false` is not `0`.
- `has`: a phrase inside the text at a path. `len`: the number of items. `starts_with`, `includes`, `excludes`: list checks.

Case `expect`, comparing the state before `steps` with after:

- `unchanged`: any of `queue`, `playlist_rows`, `plays`, `playlists`, `receipts`, `proposals`, `revisions`, `files`. `playback` means `queue`, `playlist_rows` and `plays`. `everything` means all of them.
- `delta`: how much a count moved, for `playlists`, `plays`, `receipts`, `proposals`, `revisions` and `files`.

## Edges

- The server has two commit targets, `playlist` and `queue`. Play, play next, add to queue and replace upcoming are one `queue` commit, because the browser owns the live queue. Those cases commit to `queue`, write the queue as the browser would (`PUT /api/player/queue`) and read it back. They prove the receipt's ids and order reach the queue unchanged, not that the server chose where they go.
- An edit records its operation id in the receipts table, as a commit does (that is how a retried edit is answered once). So an edit moves `receipts` by one.

## Scoring

- A case passes when every step answers as labelled and the state is as labelled. A state change not listed is not checked, so a case that should change nothing says `unchanged`.
- A case with `expected_failure` is a known product gap. It counts as `expected_failure` while it fails, and the run still exits 0. When it starts to pass it is `unexpected_pass`, which exits 1, so the label gets removed. Do not fix product code in this suite.
- Exit 1 when any case is `fail` or `unexpected_pass`, 2 when the labels are broken, 0 otherwise.

## Run it

```sh
uv run python -m scripts.action_eval
uv run python -m scripts.action_eval --case a10 --case a21
```

Each case gets its own temporary library and database, never the live one. The report is `evals/actions/reports/<date>-actions.json` with a Markdown table beside it: the git SHA, one row per case, and the failing steps.

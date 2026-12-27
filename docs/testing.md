# Testing and CI

The checks run on your machine first. GitHub runs them again on every pull request and on main.

```
git commit ──> scripts/check.sh fast      lock, Ruff, ESLint, Prettier (about 15 s)
git push   ──> scripts/check.sh full      fast + types, tests, build, audits (about a minute)
by hand    ──> scripts/check.sh browser   Docker stack + Playwright, for UI changes
by hand    ──> scripts/check.sh worker    audio worker tests, after a change under worker/
GitHub     ──> CI, CodeQL                 every pull request, main after a merge, Mondays
GitHub     ──> Grok review                a comment on every pull request, never required
```

## Local checks

Run from the repository root:

```sh
npm ci --prefix frontend   # also points git at .githooks/
scripts/check.sh full
```

If you cloned before the hooks existed, run `git config core.hooksPath .githooks` once. Skip a hook once with `--no-verify`. `scripts/check.sh` is the list of what each mode runs.

You need uv, Node 26, and FFmpeg with ffprobe for the generated-audio tests. CI tests Python 3.12, 3.14 and 3.15; the web image runs Python 3.15.

- **Backend tests** use mock HTTP transports and audio that FFmpeg generates. No test needs a provider account or downloads a recording.
- **Coverage** includes branches and every backend module. The floor is 70% (`fail_under` in `pyproject.toml`). Raise it as coverage grows; never lower it to pass a PR. Coverage says nothing about match accuracy or real downloads.
- **Symlinks on Windows:** if Windows refuses to make a symlink (WinError 1314), only the symlink tests skip. A Windows pass with those skips does not prove symlink protection, so run them on Linux too and report what they did.
- **Frontend unit tests** (`npm run test --prefix frontend`) are Vitest files next to their module, `frontend/src/**/*.test.ts`. They run in Node with no browser, for pure TypeScript: maths, formatting, transforms. Anything that needs the DOM, audio or a browser goes in Playwright.

### Audio worker

`scripts/check.sh worker` installs the worker's own environment (`worker/uv.lock`, with librosa, never installed into the web environment) and runs `worker/tests`. The full check still lints and type-checks `worker/` and checks its lock.

Some worker tests only run inside the worker images. The 120 BPM and silence checks of `worker/tests/test_recipe.py` need librosa:

```sh
docker build -t musimo-audio-worker:<version> worker
docker run --rm -v "$PWD/worker/tests:/app/tests:ro" musimo-audio-worker:<version> python -m unittest discover -s /app/tests -t /app
```

The beat test (`worker/tests/test_beat.py`) runs the real Beat This! model on a click track. It needs torch, so it runs inside the CPU image, with no network:

```sh
docker build -f worker/beat.Dockerfile -t musimo-audio-worker-beat:<version>-cpu worker
docker run --rm --network none -v "$PWD/worker/tests:/app/tests:ro" --entrypoint python musimo-audio-worker-beat:<version>-cpu -m unittest -v tests.test_beat
```

`<version>` is any tag you like; `VERSION` in `backend/version.py` is the usual one.

## Browser and container checks

`scripts/check.sh browser` does all of this. By hand:

```sh
npx --prefix frontend playwright install --with-deps chromium firefox webkit
docker compose -f compose.ci.yaml -p musimo-ci up -d --build --wait --wait-timeout 120
uv run python scripts/smoke.py --url http://127.0.0.1:18765 --restart --compose-file compose.ci.yaml --project-name musimo-ci
npm run test:e2e --prefix frontend
uv run python scripts/benchmark.py --url http://127.0.0.1:18765 --output runtime/ci-benchmark.json
docker compose -f compose.ci.yaml -p musimo-ci down --volumes
```

The test stack is its own Compose project on port 18765 with named test volumes. It mounts no host music and does not load `compose.override.yaml`. Cleanup removes only its containers and volumes. Never point a test at your real install.

**Two stacks at once** (parallel branches): give each its own `MUSIMO_CI_PROJECT`, `MUSIMO_CI_PORT`, and `MUSIMO_CI_TAG` when the code differs, since Compose names the image from it.

```sh
MUSIMO_CI_PROJECT=musimo-ci-mybranch MUSIMO_CI_PORT=18801 MUSIMO_CI_TAG=ci-mybranch scripts/check.sh browser
```

By hand, start Compose with the same port, tag and `-p` name, then set `PLAYWRIGHT_BASE_URL=http://127.0.0.1:18801` and `MUSIMO_CI_PROJECT` for Playwright.

**One worker.** Settings and queue controls belong to the installation, so Playwright runs one test at a time. Run smoke and browser tests one after the other against one stack, and start the server first.

### Projects and fixtures

Playwright runs Chromium, Firefox, WebKit and a 390px phone (`mobile`, iPhone 13 on Chromium). Not every test runs on all four.

- Catalog data is invented. Specs mock routes through `e2e/queue-fixtures.ts`, `library-fixtures.ts`, `proposal-fixtures.ts` (a stand-in for the proposal routes), `search-fixtures.ts`, `theme-fixtures.ts` and `showcase-fixtures.ts`. Settings, events, diagnostics and queue controls use the real container API and SQLite.
- Global setup writes only generated WAV files into the test container. `e2e/local-player.spec.ts` and the gapless cache test play them through the real scanner, player and SQLite. Both clear the saved play queue before and after, pass or fail: a queue left on the server shows on every later page.
- The test music mount is not writable, so a spec that queues from a sheet calls `writableDestination` in `queue-fixtures.ts`.
- Specs import `test` and `expect` from `e2e/test.ts`, which takes the page's routes down before it closes. ESLint refuses `test` from `@playwright/test` in `e2e/`.
- Locators: prefer a role, label or `data-ui`. If you rename a class a spec still queries, update the spec in the same change.
- Pin the Now Playing view in any test that touches the stage, so it looks the same headless and headed. Most specs set `musimo.now-playing-view` before the page loads; `visualizer.spec.ts` removes `window.WebGL2RenderingContext` or presses V.
- A Listening room test stores `musimo.layout` as `room` in an init script. Every other test runs in Classic, the default.
- `e2e/themed-walk.spec.ts` walks every route under the light fixture theme in both layouts and attaches screenshots. After a styling change, look at them: a dark patch on the light theme is a colour that escaped the tokens.

CI forbids `test.only` and fails a test that passes only on retry. To see a failure, download the `browser-results` artifact from Actions (kept 14 days) or run:

```sh
npm run test:e2e:report --prefix frontend
```

### Browser quirks

- **WebKit on Windows** has no media backend, so no song plays. Tests that need audio call `skipWithoutAudio()` from `e2e/test.ts`, which skips them there only. On that machine WebKit also failed tests that play invented songs on one run and passed them on another, same commit. Recheck a WebKit failure on a Mac or Linux before changing a test.
- **Firefox `Could not find profile folder`:** a stale `XRE_PROFILE_PATH` in the shell. `playwright.config.ts` leaves every `XRE_` variable out of Firefox's environment. If it happens again, `env | grep XRE_` shows whether one leaked.
- **WebKit on a Mac** tabs like Safari and skips buttons, so `links.spec.ts` presses Option-Tab there.
- **Network drop tests** in `gapless.spec.ts` run on Chromium and the phone project only. One is marked `test.fail()` on Chromium: when the player resumes the song after a drop, Playwright will fail it, and that is the cue to remove the line.
- Linux CI starts PulseAudio with a virtual output so Firefox can play audio.
- **WebKit on Linux** sometimes freezes a playing song after a seek. The element says it is playing and not seeking, its position stays where the seek put it, and no `timeupdate` or `ended` follows. It is the browser, not the player: it happens whoever makes the seek, however the stream is answered, with or without PulseAudio, in about one gapless test in twenty-five that seeks in CI's setup. `skipIfFrozen()` in `gapless.spec.ts` skips the test that time, with the reason "WebKit on Linux froze the song after a seek", because a frozen song cannot reach what the test checks. A gapless test skipped on WebKit for that reason is this, and it runs again on the next run. The frozen page can also stop answering when it is told to leave, so the cleanup in `gapless.spec.ts` and `e2e/test.ts` waits five seconds a step for it, and only for it. Any other page that hangs in cleanup still fails its test.

### Opt-in specs

- `e2e/music-bot-live.spec.ts`: set `MUSIMO_LIVE_OLLAMA` to an Ollama address the test server can reach (Docker Desktop: `http://host.docker.internal:11434`). `MUSIMO_LIVE_MODEL` picks the model; the default is `qwen2.5-coder:7b`. It changes and restores the test server's Ollama settings, so never point it at a personal install. The result follows the model's answer: a model that drops the favourite or 90s filter, or returns something unreadable, fails the test with nothing wrong in Musimo, so read the bot's reply before treating a failure as a bug. The request asks for a list, not for queueing, because the bot's rules call queueing from chat unsupported.
- `e2e/readme-shots.spec.ts` remakes the README screenshots in `docs/assets/` from invented data: `MUSIMO_SHOTS=1 npx playwright test readme-shots --project=chromium`. Phone shots are kept one by one in `docs/assets/phones/` and joined into `phones.png`. The visualizer GIF is not made here.
- `e2e/promo-capture.spec.ts` records the promo video footage: `MUSIMO_PROMO=1 MUSIMO_PROMO_OUT=<folder>/ MUSIMO_PROMO_AUDIO=<song>.wav npx playwright test promo-capture --project=chromium`. It writes JPEG frames, `frames.txt` and `beats.json`. Build the clip with `ffmpeg -f concat -safe 0 -i frames.txt -vf "fps=30,format=yuv420p" -c:v libx264 -crf 16 capture.mp4`.

## Music bot checks

The music bot tests use generated files, real SQLite and a mocked Ollama. The main files: `tests/test_music_bot.py`, `test_music_bot_ollama.py`, `test_music_bot_audio.py`, `test_music_bot_octave.py`, `test_selection.py`, `test_engine.py` (the engine contract and total-length maths), `test_music_bot_layers.py` (which file may import which), `test_discovery.py`, `test_proposals.py`, `test_proposal_summary.py` and `test_shown_memory.py`. Browser specs: `e2e/music-bot*.spec.ts` and `queue-editing.spec.ts`.

Evaluation suites, each with its own README:

- [Actions](../evals/actions/README.md): what the server does with proposals, commits, edits and the queue. No model. `uv run python -m scripts.action_eval`; `tests/test_action_eval.py` runs it with the unit tests.
- [Interpreter](../evals/interpreter/README.md): the 2A prompt suite: 150 development cases, 100 sealed practice cases that prompt work may run as often as it likes but never reads (their report holds no case or reply text), and 56 sealed held-out cases, which prompt work never reads. `tests/test_interpreter_suite.py` checks the labels; `tests/test_interpreter_replay.py` replays a perfect answer for every case through the eval's path, with no model; `scripts/interpreter_eval.py` runs a model against them.
- [Audio labels](../evals/audio/README.md): the 4A blind label set.
- The older 28-check benchmark: `uv run python -m scripts.music_bot_benchmark --model <model>`. Repeat `--model` to compare. It builds its own library of eight generated songs, so it measures the guarded workflow, not recommendation quality. See [the last results](history/music-bot-finish-review.md).

### Repeat a bot selection

For a selection made through `POST /api/music-bot/intent`: send the result's `intent` with `seed` set to the result's `seed`, against a library whose `snapshot.id` matches the report. A different `snapshot.id` names the part that moved (catalogue, history, likes, audio, reference, local day or shown list). If the intent omits `context.shown_ids` and the memory has moved since (`snapshot.shown.memory_revision`), send the shown list as `context.shown_ids`.

For a chat answer:

1. From the tab's session storage key `musimo.music-bot.proposal`, take `plan`, `generation_seed`, `reference_id` and `current_id`.
2. On a copy of the database from when the answer was made, read `SELECT revision, generations FROM bot_memory`. The revision must equal `snapshot.shown.memory_revision` in the proposal's stored snapshot, or the memory cannot be rebuilt.
3. Flatten the `ids` of `generations`, newest first, each once, keeping the first 500 (as `Store.shown_memory` does).
4. Build a `Player` with the same music roots and a `Selector` on it (`backend/library/bot_select.py`), then call `selector.resolve(SearchPlan.model_validate(plan).search(), BotRequest(prompt="repro", generation_seed=seed, shown_ids=shown, proposal_ids=proposal, reference_id=reference_id, current_id=current_id))`. Ollama is not involved. `search()` turns the browser's plan into what `resolve` runs, with the plan's `total_length`. `proposal_ids` matters only for a `proposal` scope. A plan holds no removed songs, kept songs or discovery lean, so for an answer that had any of them, post the reply's `intent` to `POST /api/music-bot/intent` with its seed instead.

The library must match: songs, Liked playlist, profile rows, local day, and the files at the same paths under an enabled root (a missing file is skipped). A database copy taken after the card was shown already holds that answer, so the repeat may differ.

## Reliability and indexing checks

Opt-in checks. Run from the repository root. They make temporary fixtures and remove them. FFmpeg is required; the recovery check also needs Docker and the `musimo:ci` image from the test stack.

```sh
uv run python -m scripts.reliability_smoke --output runtime/batch-check.json
uv run python -m scripts.recovery_smoke --output runtime/recovery-check.json
uv run python -m scripts.index_benchmark --files 50000 --output runtime/index-check.json
uv run python -m scripts.match_benchmark --output runtime/match-benchmark.json
uv run python -m scripts.player_benchmark --files 2000 --output runtime/player-benchmark.json
```

- **Batch:** generated audio and mock catalog data through real worker processes: duplicate album requests, pause, reopening SQLite, a failure then automatic retry, tags, hashes and ownership for 12 files. It excludes provider downloads.
- **Recovery:** its own container, mounts and loopback port. It kills the container mid-batch and checks the same twelve jobs finish after restart with no duplicates. `--image` picks another test image.
- **Index:** 50,000 short WAVs in folders of 50: one cold scan, two unchanged scans and 50 ownership lookups. Not a real mixed library or a Windows bind mount. `--directory` picks the parent folder.
- **Match:** the resolver against the [public review corpus](evidence/match-review-corpus.json). Accuracy stays NOT MEASURED until a listener labels every case ([review method](match-review.md)). `--release` fails on missing labels, fewer than 100 cases or duplicate recording IDs.
- **Player:** cold and warm player reads on its own tree; it asserts the counts so a fast but incomplete result fails. See [the baseline](measurements.md#local-player-baseline-13-october-2026).

`scripts/download_smoke.py` downloads for real. Give it a dedicated writable test root and pick `--case wikimedia|link|bandcamp|all` (default all):

```sh
uv run python -m scripts.download_smoke /path/to/test-root --case link
```

- `wikimedia`: a public-domain file through the normal resume, tag and publish path.
- `link`: one Internet Archive track (Open Goldberg Variations, CC0) through the whole pasted-link road, then checks its tags and the library index. Needs `archive.org`.
- `bandcamp`: one track of a CC BY 4.0 album, checks its tags and cover. Needs `bandcamp.com`.

In both network cases the Deezer lookup is a stub that finds nothing.

`scripts/source_probe.py --site-list` makes one attempt per allowed site from `scripts/source_probe_sites.json`, which says why each item is safe to use. `--only <source>` limits it to one site. The YouTube entry needs the PO token provider, so outside the container use `--only archive`. Record results in [measurements](measurements.md).

Two more need the app running in Docker:

```sh
uv run python -m scripts.search_smoke --url http://127.0.0.1:8765 --output runtime/search-check.json
uv run python -m scripts.watcher_smoke
```

- `search_smoke` checks live catalog results, album and artist detail, a ranged preview and reloadable routes, with timings. Its default `--output` is `docs/evidence/phase2-search.json`, so pass `--output` to leave that file alone.
- `watcher_smoke` drops a one-second clip into `runtime/music` inside the container and checks the index adds it, then drops it.

Do not point these checks at the live library or restart its services.

## GitHub checks

- CI and CodeQL run on every pull request, on main after a merge, and every Monday. Either can also be started by hand (Actions > pick the workflow > Run workflow). The release workflow runs on `v*` tags.
- The repository is public, so GitHub's standard runners are free and have no minute limit. CI still keeps the wait short: a new push cancels the run before it, each Playwright project (chromium, firefox, webkit, mobile) has its own runner and Docker stack, a change that only touches docs skips the browser tests, and the worker tests run only when `worker/` changed.
- `CI required` passes when every job passed or was skipped for one of those two reasons. It is the one check to require.
- A pull request from a fork waits for a maintainer to approve the run. It gets a read-only token and no secrets.
- Workflows have read-only default permissions, and Actions are pinned to commit SHAs. Fix audit findings in reviewed PRs, not with blanket ignores.
- On a Dependabot Python PR, run `scripts/relock.sh` before merging and commit any changed `requirements*.lock` files. Dependabot updates `uv.lock`, not the exports.
- Grok review reads each pull request and keeps one comment up to date with what it found. It sends the change, and any files Grok opens, to xAI. It needs the `XAI_API_KEY` repository secret and does nothing without it. It skips drafts, forks and Dependabot. The run log shows what each review cost. The instructions are in [review-prompt.md](../.github/review-prompt.md), and [review.sh](../scripts/review.sh) limits Grok to reading files.
- Main needs a pull request with resolved conversations, and blocks deletion and force pushes. No one can bypass it. Required status checks (`CI required` and the three CodeQL jobs) are set in the repository ruleset, under Settings > Rules.

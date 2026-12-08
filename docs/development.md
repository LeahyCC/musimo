# Developing Musimo

Local setup and the checks every change runs. How the parts fit is in [architecture](architecture.md). How to send a change is in [Contributing](../CONTRIBUTING.md).

```text
npm run dev --prefix frontend          Musimo on 127.0.0.1:8765
  Vite on 127.0.0.1  ---- /api ---->   Docker (compose.build.yaml)
                                       or uvicorn --reload
                       MUSIMO_API_TARGET points /api somewhere else

git commit  ->  scripts/check.sh fast
git push    ->  scripts/check.sh full
```

## Tools

- Python 3.14. `.python-version` says 3.14, so uv picks it. `pyproject.toml` allows 3.12 and up.
- CI tests Python 3.12, 3.14 and 3.15. The Docker image runs Python 3.15.
- Node 26 and uv.
- Native Windows: follow [the Windows setup guide](windows.md) first.

## Set up

```sh
uv sync --locked
npm ci --prefix frontend
npm run build --prefix frontend
```

`npm ci --prefix frontend` also points git at `.githooks`, so commits and pushes run the checks.

## Run it

Frontend work against a Musimo in Docker:

```sh
docker compose -f compose.yaml -f compose.build.yaml up -d --build --wait
npm run dev --prefix frontend
```

Naming files with `-f` turns off the automatic `compose.override.yaml`. Add `-f compose.override.yaml` at the end if you have one.

Open Vite's printed address. Its `/api` proxy targets `127.0.0.1:8765`. `MUSIMO_API_TARGET` points it at another Musimo, over http or https:

```sh
MUSIMO_API_TARGET=http://other-machine:8765 npm run dev --prefix frontend
MUSIMO_API_TARGET=https://other-machine.tailnet.ts.net npm run dev --prefix frontend
```

Writes through the proxy (queue saves, scrobbles, settings) work both ways.

Python outside Docker: install the worker tools if needed, set `MUSIMO_DATA_DIR`, `MUSIMO_LIBRARY_ROOTS` and `MUSIMO_STATIC_DIR` to isolated absolute paths, build the frontend if Python should serve it, then:

```sh
uv run python -m uvicorn backend.main:app --host 127.0.0.1 --port 8765 --reload
```

- Root lists use the host path separator: semicolon on Windows, colon on Linux.
- Use one application worker. The scheduler and source budgets live in the process.
- Test against generated fixtures, never an irreplaceable collection.

## Checks

```sh
scripts/check.sh full
```

| Mode      | Runs                                                       | When                |
| --------- | ---------------------------------------------------------- | ------------------- |
| `fast`    | Locks, ruff, Prettier, ESLint                              | Every commit (hook) |
| `full`    | `fast`, mypy, lock exports, tests, coverage, build, audits | Every push (hook)   |
| `browser` | Docker smoke and the Playwright suite                      | By hand, and in CI  |
| `worker`  | The audio worker's own environment and tests               | By hand, and in CI  |

GitHub Actions runs all four modes on every pull request. Browser tests, coverage and required checks are in [Testing and CI](testing.md).

After changing Windows-specific Python code or tests, run both `uv run mypy --platform win32` and `uv run mypy --platform linux`. CI checks Linux types even for tests it skips on Linux.

Live checks against an isolated Compose setup (read each script before changing its target):

```sh
uv run python scripts/smoke.py --restart
uv run python scripts/search_smoke.py
uv run python scripts/watcher_smoke.py
uv run python scripts/benchmark.py
```

- `smoke.py --restart` restarts this project's container and briefly changes and restores its label.
- `search_smoke.py` calls the live catalog and preview endpoints.
- `watcher_smoke.py` makes and removes a one-second audio file in the test mount.
- `benchmark.py --release` fails on purpose while acceptance work is open. A green build is not a release benchmark.

## Dependencies

Locks are `uv.lock` and `frontend/package-lock.json`. After a Python dependency change (or on a Dependabot Python PR):

```sh
scripts/relock.sh
```

It rewrites `requirements.lock` and the worker locks. Commit the manifest and the locks together. `scripts/check.sh full` fails if they drift.

Prettier formats frontend, YAML and Markdown. Ruff formats Python.

## API

The live schema is `/openapi.json`. Swagger and Redoc pages are off. Route groups are in [architecture](architecture.md#routes), and the music bot contract in [Music bot API](music-bot-api.md). Contracts can change before a stable release.

# Install and run Musimo

Start Musimo, point it at your music, keep it private and up to date. For help, give an assistant on your computer the [setup handoff prompt](setup-handoff.md).

## Requirements

- Docker Engine with the Compose plugin, or Docker Desktop running Linux containers. The image holds Python, FFmpeg, Deno and Chromaprint, so you install none of them on the host.
- A recent browser. The visualizer needs WebGL 2. The Now Playing popout needs Document Picture-in-Picture (desktop Chrome and Edge).
- Internet access for catalog search, artwork, previews and download sources.
- For the music bot only: [Ollama](https://ollama.com) reachable from the Musimo server.

No minimum CPU, memory or library size has been measured.

## Quick start

The ready-made image, with no clone and no build:

```sh
docker run -d --name musimo --restart unless-stopped \
  --init --security-opt no-new-privileges:true \
  -p 127.0.0.1:8765:8765 \
  -v musimo-data:/data \
  -v /path/to/your/music:/music \
  ghcr.io/leahycc/musimo:latest
```

Open [Musimo](http://127.0.0.1:8765). The image runs on Intel/AMD and ARM, Apple chips included. The `musimo-data` volume keeps your settings. To update, [back up first](#backups-and-updates), run `docker pull ghcr.io/leahycc/musimo:latest`, remove the container and run the same command again.

The rest of this page uses Docker Compose from a clone. It adds the optional helpers below:

```sh
git clone https://github.com/LeahyCC/musimo.git
cd musimo
docker compose up -d --wait
```

That pulls the released image. To build from source instead:

```sh
docker compose -f compose.yaml -f compose.build.yaml up -d --build --wait
```

The build takes several minutes and tags the result `musimo:local`. Naming files with `-f` turns off the automatic `compose.override.yaml`, so add `-f compose.override.yaml` at the end if you have one.

The default music mount is `./runtime/music`, an isolated test folder in the checkout, not your collection. SQLite lives in the `musimo-data` volume.

## First run

1. Search for an artist or track. Catalog search needs no account.
2. Open Diagnostics and check every part is ready.
3. Open Settings and check the library paths and the download destination.
4. [Mount your collection](#music-folders-and-permissions), then scan it.
5. Preview a result and check its library badge.
6. To test a download, use music you have the right to keep.

Health checks:

```sh
docker compose ps
docker compose logs --tail 100 musimo
curl http://127.0.0.1:8765/api/health
```

Health means the app and database answer. It does not mean every provider works.

## Optional helpers

Each is a Compose profile. Add the same `--profile` flags every time you start or update.

| Profile        | Starts                                        | Command                                              |
| -------------- | --------------------------------------------- | ---------------------------------------------------- |
| `youtube`      | The YouTube token helper                      | `docker compose --profile youtube up -d --wait`      |
| `analysis`     | Song analysis worker, CPU (tempo and energy)  | `docker compose --profile analysis up -d --wait`     |
| `analysis-gpu` | The same worker on an NVIDIA card (CUDA 12.8) | `docker compose --profile analysis-gpu up -d --wait` |

- The YouTube helper cannot make a source accept requests. See [Troubleshooting](troubleshooting.md#youtube-downloads-fail).
- Run one analysis worker, not both. It needs `MUSIMO_ANALYSIS_TOKEN` set in `.env`, and only measures songs queued from the Song analysis page. Its caps come from `.env`: `MUSIMO_WORKER_MEMORY`, `MUSIMO_WORKER_CPUS` and `MUSIMO_WORKER_DECODERS` (CPU defaults 2 GB, one core, one decoder; GPU defaults 4 GB, four cores, four decoders).
- The worker mounts `./runtime/music` read-only. To analyse your real music, give the worker service the same mounts and `MUSIMO_LIBRARY_ROOTS` as `musimo` in your override, read-only.

## Music folders and permissions

Settings uses container paths. Docker mounts join them to your host folders.

```
host folder                         container path
/absolute/host/music-incoming  -->  /music        writable: downloads land here
/absolute/host/existing-music  -->  /collection   read-only: counts for badges

MUSIMO_LIBRARY_ROOTS=/music:/collection    (Settings shows these container paths)
```

Create an ignored `compose.override.yaml`. This example indexes a read-only collection and downloads into a separate writable folder:

```yaml
services:
  musimo:
    environment:
      MUSIMO_LIBRARY_ROOTS: /music:/collection
    volumes:
      - type: bind
        source: /absolute/host/music-incoming
        target: /music
      - type: bind
        source: /absolute/host/existing-music
        target: /collection
        read_only: true
```

Replace both host paths with real folders. The `/music` target replaces the test-folder mount. Check and start:

```sh
docker compose config
docker compose up -d --wait
```

Building from source: `docker compose -f compose.yaml -f compose.build.yaml -f compose.override.yaml up -d --build --wait`.

The merged config can hold secrets. Redact it before sharing.

Add more mounts and list their container paths in `MUSIMO_LIBRARY_ROOTS`, separated by colons. Only listed roots can receive downloads.

### Windows and network mounts

Use the long bind syntax above and quote a checked absolute Windows path. Drive letters differ between machines and can change.

Docker Desktop binds on Windows and network shares may not send file events. Set this in `.env`:

```dotenv
MUSIMO_WATCH_MODE=poll
MUSIMO_POLL_INTERVAL_SECONDS=3600
```

Poll mode has no file watcher. Musimo scans the music folder at startup, then again this many seconds after each scan ends, and there is no separate half-hour scan. Files added, changed or removed outside Musimo show up on the next scan. A finished download shows up at once.

Every scan reads the details of every file, which is slow over a Docker Desktop bind or a network share. The default is an hour. A small library can use less, and a large one more: `21600` is six hours. The scan button in Settings starts one at any time. Music can sit on a network share. SQLite cannot: keep the data volume on a local disk. To run without Docker, see [Run directly on Windows](windows.md).

### File permissions

`PUID` and `PGID` default to `1000`. On Linux, pick non-root IDs that can read the music. The app fixes ownership of its own data folder, then drops root. It never changes ownership of music folders.

Read-only mounts count for library badges but cannot receive downloads. Diagnostics has a write test.

## Configuration

Copy `.env.example` to `.env`. Both `.env` and `compose.override.yaml` are ignored by Git.

| Variable                                                   | What it does                                                                                                                              |
| ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `MUSIMO_BIND`, `MUSIMO_PORT`                               | Host address and port. Default `127.0.0.1` and `8765`.                                                                                    |
| `PUID`, `PGID`                                             | Runtime user and group. Default `1000`, both nonzero.                                                                                     |
| `MUSIMO_LIBRARY_ROOTS`                                     | Container music paths, colon separated. Default `/music`.                                                                                 |
| `MUSIMO_WATCH_MODE`, `MUSIMO_POLL_INTERVAL_SECONDS`        | `native` or `poll`, and the seconds between scans in poll mode. Default `native` and `3600`.                                              |
| `MUSIMO_DEEZER_ARL`                                        | Deezer cookie for the first start. Moved into `/data/deezer-arl.txt`.                                                                     |
| `MUSIMO_SEARCH_CATALOG`                                    | `deezer` (default) or `spotify`, for the first start. Blank keeps Deezer.                                                                 |
| `MUSIMO_SPOTIFY_CLIENT_ID`, `MUSIMO_SPOTIFY_CLIENT_SECRET` | Spotify developer app for the first start. Set both or neither. Moved into `/data/spotify-app.json`. The app owner needs Spotify Premium. |
| `MUSIMO_ANALYSIS_TOKEN`                                    | Shared secret for the analysis worker. Any long random string. Empty keeps it off.                                                        |

After the first start, change the Deezer cookie and the Spotify app in Settings.

Other settings (destination, format, naming, concurrency, retries) are edited in [Settings](settings.md). An environment value such as `MUSIMO_CONCURRENCY=3` seeds that setting on the first start and locks it. It must go in the service's `environment:` block: a new key in `.env` alone does not reach the container. On later starts the database value wins, and removing the variable does not unlock it. Do not delete the database to change one setting.

For local development, `MUSIMO_DATA_DIR` and `MUSIMO_STATIC_DIR` set the data and built frontend folders. Docker keeps state at `/data`.

## Backups and updates

SQLite holds settings, the catalog cache, the library index, jobs, history and events at `/data/musimo.sqlite3`. Download staging sits under `.musimo` in the music root.

Database version 15. Older builds refuse a newer database, so back up first.

To back up: stop Musimo, copy the whole data volume, your music, `compose.override.yaml` and `.env`, then start it. Note the version with the backup. Never copy only the live SQLite file without its WAL.

To update a clone:

```sh
git pull --ff-only
docker compose up -d --wait
```

That pulls the image named in the new `compose.yaml`. Use the same `-f` files, `--build`, overrides and profiles as when you installed. `--ff-only` refuses to merge over local edits.

**Never add `--volumes` or `-v` to `docker compose down`.** It deletes the data volume and every setting, playlist and play count. To stop, use `docker compose stop`.

## Network access and privacy

Musimo listens on loopback only by default. There is no login, and a listener name is not a password. Anyone who reaches it can see paths, change settings and queue downloads. Use a trusted network, or login and HTTPS at a [reverse proxy](reverse-proxy.md). Never expose the bare port to the internet.

Self-hosted does not mean offline: [Privacy](../PRIVACY.md) lists who gets requests.

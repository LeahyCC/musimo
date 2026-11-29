# Run directly on Windows

Musimo can run on Windows without Docker or WSL. For Docker, see [Install and run](install.md).

```
PowerShell launcher --> uvicorn on 127.0.0.1:8765 --> %LOCALAPPDATA%\Musimo\data (SQLite)
                     \-> bgutil helper, run once per download (no server)
```

## Set up

1. Install Python 3.12 or newer, uv, Node 26, FFmpeg (with ffprobe), Deno and [Chromaprint's fpcalc](https://github.com/acoustid/chromaprint/releases). Put their folders on PATH. If a package manager's link will not launch a tool, use its real install folder.

2. Clone and build:

   ```powershell
   git clone https://github.com/LeahyCC/musimo.git
   cd musimo
   uv sync --locked
   npm ci --prefix frontend
   npm run build --prefix frontend
   ```

3. Build the [bgutil helper](https://github.com/Brainicism/bgutil-ytdlp-pot-provider/tree/2.0.0) outside the checkout, then start Musimo:

   ```powershell
   git clone --depth 1 --branch 2.0.0 https://github.com/Brainicism/bgutil-ytdlp-pot-provider.git "$env:LOCALAPPDATA\Musimo\bgutil"
   Push-Location "$env:LOCALAPPDATA\Musimo\bgutil\server"
   npm ci
   npx tsc
   Pop-Location
   .\scripts\start-windows.ps1 -LibraryRoots 'C:\Music' -PotServerHome "$env:LOCALAPPDATA\Musimo\bgutil\server"
   ```

   The code pins the Python plugin `bgutil-ytdlp-pot-provider` at 2.0.2 (`pyproject.toml`) and the Docker helper image at 2.0.0 (`compose.yaml`). <needs: whether the native helper checkout should use the 2.0.2 tag to match the plugin>

4. Use your real music folder. More than one is a PowerShell array: `-LibraryRoots 'C:\Music','E:\Collection'`. Pick the destination in Settings before downloading.

## What the launcher does

- Binds to `127.0.0.1:8765`, serves the built frontend, uses native file events and one worker.
- Keeps state in `%LOCALAPPDATA%\Musimo\data`. `-DataDir` and `-Port` change them. Keep the data folder on a local disk.
- Runs the helper on demand, which adds startup time to each download compared with the Docker helper. Never run the helper's HTTP server on a public interface.
- Pause and cancel stop the whole worker process tree, FFmpeg and the helper included. Without `MUSIMO_POT_SERVER_HOME`, workers use the Docker HTTP helper settings.
- Trusts forwarded headers only from loopback, so private Tailscale Serve works as with Docker. Keep existing Serve routes, and check writes and live updates through the final URL. See [Live updates behind a proxy](reverse-proxy.md).

For unattended startup, use a hidden Task Scheduler action at logon with a fixed checkout, PATH and arguments, and restart on failure. Never start a second instance on the same database.

## Move from Docker

Stop Musimo, back up the whole `/data` folder and keep the old volume as a rollback. A Linux database is not ready as is: every stored path (destination, library roots and files, download history) must be rewritten from the Docker mount paths to Windows paths, then rescan. Check settings, search, badges, playback, a download and restart before retiring the container, and never run both against the same data.

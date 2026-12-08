import asyncio
import contextlib
import importlib.metadata
import os
import platform
import re
import subprocess
import time
from collections.abc import AsyncIterator, Mapping
from contextlib import asynccontextmanager
from pathlib import Path
from urllib.parse import urlsplit

import httpx
from fastapi import FastAPI, HTTPException, Request
from fastapi.encoders import jsonable_encoder
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from starlette.middleware.base import RequestResponseEndpoint
from starlette.responses import Response

from backend.api.activity_api import install_activity_routes
from backend.api.artist_download_api import install_artist_download_routes
from backend.api.audio_analysis_api import install_audio_analysis_routes
from backend.api.audio_worker_api import install_audio_worker_routes
from backend.api.diagnostics_api import install_diagnostics_routes
from backend.api.download_api import install_download_routes
from backend.api.events_api import install_event_routes
from backend.api.label_4a_api import install_label_4a_routes
from backend.api.link_api import install_link_routes
from backend.api.listener_api import install_listener_routes
from backend.api.music_bot_api import install_music_bot_routes
from backend.api.player_api import install_account_routes, install_player_routes
from backend.api.podcast_api import install_podcast_routes
from backend.api.search_api import install_search_routes
from backend.api.settings_api import install_settings_routes, scrub_secret_errors
from backend.api.trash_api import install_trash_routes
from backend.api.waveform_api import install_waveform_routes
from backend.core.listener import CHOOSE, HEADER, bind, is_listener_route, reset
from backend.core.store import Store
from backend.integrations import deezer_cookie, spotify_credentials
from backend.integrations.catalog import Catalog
from backend.integrations.youtube_cookies import drop_copies as drop_youtube_cookie_copies
from backend.integrations.youtube_cookies import publish as publish_youtube_cookies
from backend.jobs.downloads import Downloads
from backend.jobs.links import Links
from backend.library import label_4a, trash
from backend.library.audio_analysis import AudioAnalysis
from backend.library.audio_profile import AudioProfiles
from backend.library.bot_select import Selector
from backend.library.index import Library
from backend.library.music_bot import MusicBot
from backend.library.player import Player
from backend.library.waveform import WaveformService
from backend.version import VERSION

LIBRARY_ITEM = r"[A-Za-z0-9._:-]{1,200}"
LIBRARY_SPA_PATH = re.compile(
    rf"^library/(?:(?:albums|playlists)(?:/{LIBRARY_ITEM})?|tracks|"
    rf"artists(?:/{LIBRARY_ITEM}(?:/(?:albums/{LIBRARY_ITEM}|songs))?)?)$"
)


def cross_origin_write(headers: Mapping[str, str], scheme: str) -> bool:
    """Whether a write came from a page on another site, which the app refuses (CSRF).

    A browser says where a request came from in `Sec-Fetch-Site`, and a page cannot set that
    header itself, so when it is there it decides. That holds behind a reverse proxy or Tailscale
    Serve, and when a phone or another computer reaches the app by a different name or address,
    where the Host the app sees and the Origin the browser sends need not match even though the
    page is the app's own. `none` is a request the person started themselves.

    Only a browser too old to send it falls back to comparing Origin with Host and scheme. A
    client that sends neither header, such as curl or the audio worker, is not a page and is let
    through as before.
    """
    site = headers.get("sec-fetch-site")
    if site is not None:
        return site not in ("same-origin", "none")
    origin = headers.get("origin")
    if origin is None:
        return False
    parts = urlsplit(origin)
    return parts.netloc != headers.get("host") or parts.scheme != scheme


def listener_allowed(store: Store, presented: str) -> bool:
    """Both store calls wait for the lock, so the middleware runs this in one thread hop.

    With listeners, the header must name one. With none, a header is refused rather than ignored.
    """
    if store.has_listeners():
        return bool(presented) and store.listener_exists(presented)
    return not presented


def runtime_versions() -> dict[str, str]:
    versions = {"Musimo": VERSION, "Python": platform.python_version()}
    for package in ("fastapi", "uvicorn", "yt-dlp", "yt-dlp-ejs", "bgutil-ytdlp-pot-provider"):
        try:
            versions[package] = importlib.metadata.version(package)
        except importlib.metadata.PackageNotFoundError:
            versions[package] = "not installed"
    for binary in ("ffmpeg", "deno", "fpcalc"):
        try:
            result = subprocess.run(
                [binary, "-version" if binary != "deno" else "--version"],
                capture_output=True,
                text=True,
                timeout=3,
                check=False,
            )
            versions[binary] = (result.stdout or result.stderr).splitlines()[0][:140]
        except (OSError, subprocess.TimeoutExpired, IndexError):
            versions[binary] = "unavailable"
    return versions


def create_app(data_dir: Path | None = None, static_dir: Path | None = None) -> FastAPI:
    data = data_dir or Path(os.getenv("MUSIMO_DATA_DIR", "/data"))
    static = static_dir or Path(os.getenv("MUSIMO_STATIC_DIR", "/app/frontend/dist"))
    started = time.monotonic()
    changed = asyncio.Event()
    versions: dict[str, str] = {}
    store: Store
    # The middleware is registered before lifespan runs, so it reads the store from here.
    holder: dict[str, Store | None] = {"store": None}
    catalog: Catalog
    library: Library
    downloads: Downloads
    links: Links
    player: Player
    waveforms: WaveformService
    music_bot: MusicBot
    profiles: AudioProfiles
    analysis: AudioAnalysis
    # Shared with the optional audio worker. Empty keeps its lease routes off. Out of the
    # environment, the download, link and ffmpeg children cannot inherit it.
    analysis_token = os.environ.pop("MUSIMO_ANALYSIS_TOKEN", "").strip()

    @asynccontextmanager
    async def lifespan(_: FastAPI) -> AsyncIterator[None]:
        nonlocal store, versions, catalog, library, downloads, links, player, waveforms
        nonlocal music_bot, profiles, analysis
        # Later tracks reuse the YouTube player script instead of fetching it again.
        os.environ["MUSIMO_YTDLP_CACHE"] = str(data / "ytdlp-cache")
        store = Store(data / "musimo.sqlite3")
        holder["store"] = store
        deezer_cookie.adopt(store, data)
        spotify_credentials.adopt(store, data)
        # The seed has done its job. Out of the environment, the link resolver, waveform and
        # ffmpeg children cannot inherit the cookie or the Spotify app secret.
        os.environ.pop("MUSIMO_DEEZER_ARL", None)
        os.environ.pop("MUSIMO_SPOTIFY_CLIENT_ID", None)
        os.environ.pop("MUSIMO_SPOTIFY_CLIENT_SECRET", None)
        publish_youtube_cookies(data)
        drop_youtube_cookie_copies(data)
        versions = await asyncio.to_thread(runtime_versions)
        async with httpx.AsyncClient(
            timeout=2.2, follow_redirects=False, headers={"User-Agent": f"Musimo/{VERSION}"}
        ) as client:
            catalog = Catalog(store, client)
            roots = [
                Path(root).resolve()
                for root in os.getenv("MUSIMO_LIBRARY_ROOTS", "/music").split(os.pathsep)
                if root
            ]
            player = Player(store, roots, client)
            profiles = AudioProfiles(store)
            analysis = AudioAnalysis(store, profiles, bool(analysis_token))
            music_bot = MusicBot(Selector(store, player, profiles), client)
            waveforms = WaveformService(store, player)
            library = Library(store, roots, changed)
            library.start()
            label_4a.ensure_tables(store)
            downloads = Downloads(store, catalog, library, changed)
            downloads.start()
            # The first page would otherwise wait while this build reads the index.
            ready = asyncio.create_task(player.keep_ready())
            trash_cleaner = asyncio.create_task(trash.keep_emptying(store, roots))
            links = Links(downloads)
            try:
                yield
            finally:
                ready.cancel()
                trash_cleaner.cancel()
                with contextlib.suppress(asyncio.CancelledError):
                    await ready
                with contextlib.suppress(asyncio.CancelledError):
                    await trash_cleaner
                await downloads.close()
                await library.close()
                holder["store"] = None
                store.close()

    app = FastAPI(title="Musimo", version=VERSION, lifespan=lifespan, docs_url=None, redoc_url=None)

    @app.exception_handler(RequestValidationError)
    async def hide_pasted_secrets(_: Request, exc: RequestValidationError) -> JSONResponse:
        # FastAPI's default error repeats the rejected value. A cookie or client secret must not.
        return JSONResponse(
            {"detail": jsonable_encoder(scrub_secret_errors(list(exc.errors())))},
            status_code=422,
        )

    install_search_routes(app, lambda: catalog, lambda: library)
    install_activity_routes(app, lambda: store, changed.set)
    install_download_routes(app, lambda: downloads)
    install_artist_download_routes(app, lambda: downloads)
    install_listener_routes(app, lambda: holder["store"])
    install_player_routes(app, lambda: player)
    install_trash_routes(app, lambda: player, lambda: library, lambda: store, lambda: library.roots)
    install_account_routes(app, data, lambda: store)
    install_music_bot_routes(app, lambda: music_bot)
    install_audio_worker_routes(
        app,
        lambda: profiles,
        lambda: music_bot.busy,
        analysis_token,
        is_paused=lambda: analysis.paused(),
        seen=lambda recipe, info: analysis.seen(recipe, info),
    )
    install_audio_analysis_routes(app, lambda: analysis, lambda: store, changed.set)
    install_waveform_routes(app, lambda: waveforms)
    install_podcast_routes(app, lambda: downloads)
    install_link_routes(app, lambda: links)
    install_settings_routes(app, data, lambda: store, lambda: downloads, changed.set)
    install_event_routes(app, data, lambda: store, changed)
    install_label_4a_routes(app, lambda: store, lambda: player)
    install_diagnostics_routes(
        app,
        data,
        started,
        lambda: versions,
        lambda: store,
        lambda: catalog,
        lambda: library,
        lambda: downloads,
        lambda: player,
        changed.set,
    )

    @app.middleware("http")
    async def same_origin(request: Request, call_next: RequestResponseEndpoint) -> Response:
        # LAN applications still need CSRF protection against pages opened elsewhere in the browser.
        if request.method not in ("GET", "HEAD", "OPTIONS"):
            if cross_origin_write(request.headers, request.url.scheme):
                return JSONResponse(
                    {"detail": "Cross-origin writes are not allowed"}, status_code=403
                )
            if (
                request.method == "PATCH"
                and request.headers.get("content-type", "").split(";")[0] != "application/json"
            ):
                return JSONResponse({"detail": "Use application/json"}, status_code=415)
        token = None
        found = holder["store"]
        if found is not None and is_listener_route(request.url.path):
            # A blank header is the same as a missing one. The id is not a secret.
            presented = request.headers.get(HEADER, "").strip()
            # Off the event loop, like every store call that waits for its lock. One hop for the
            # whole check. bind() stays here: it sets a contextvar the request must see, and a
            # thread only gets a copy of the context.
            if not await asyncio.to_thread(listener_allowed, found, presented):
                return JSONResponse({"detail": CHOOSE}, status_code=401)
            token = bind(presented)
        try:
            response = await call_next(request)
        finally:
            if token is not None:
                reset(token)
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["Referrer-Policy"] = "same-origin"
        # 'wasm-unsafe-eval' lets the visualizer compile its MilkDrop presets to WebAssembly. It
        # allows no JavaScript eval, and scripts still come from this origin only.
        response.headers["Content-Security-Policy"] = (
            "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; "
            "img-src 'self' https: data:; media-src 'self' https:; "
            "style-src 'self' 'unsafe-inline'; frame-ancestors 'none'"
        )
        # Cover ids change with the image, so those responses may be cached. A library stream sets
        # its own header, so the player can prefetch upcoming songs into the browser cache. Its
        # errors must not be cached, so the header is kept only on a full or partial success.
        path = request.url.path
        keeps_own_cache = (
            path.startswith("/api/player/stream/")
            and "cache-control" in response.headers
            and response.status_code in (200, 206)
        )
        if (
            path.startswith("/api/")
            and not path.startswith("/api/player/art/")
            and not keeps_own_cache
        ):
            response.headers["Cache-Control"] = "no-store"
        return response

    if (static / "assets").exists():
        app.mount("/assets", StaticFiles(directory=static / "assets"), name="assets")

    # Public files come from the build, never from a path assembled from request input.
    public_files = {
        file.name: file
        for file in (static.iterdir() if static.is_dir() else [])
        if file.is_file() and file.resolve().is_relative_to(static.resolve())
    }

    @app.api_route("/{path:path}", methods=["GET", "HEAD"])
    async def spa(path: str) -> FileResponse:
        if candidate := public_files.get(path):
            return FileResponse(
                candidate,
                media_type="application/manifest+json"
                if candidate.suffix == ".webmanifest"
                else None,
            )
        if (
            path
            not in (
                "",
                "search",
                "library",
                "library/analysis",
                "now-playing",
                "music-bot",
                "downloads",
                "settings",
                "settings/user",
                "diagnostics",
                "label-4a",
            )
            and not (
                path.startswith(("albums/", "artists/", "podcasts/"))
                and path.split("/")[-1].isdigit()
            )
            and not LIBRARY_SPA_PATH.fullmatch(path)
        ) or not (static / "index.html").is_file():
            raise HTTPException(404, "Not found")
        return FileResponse(static / "index.html")

    return app


app = create_app()

"""Account listening: signed-in Play, fallbacks, and a removed cookie."""

import json
import sqlite3
import tempfile
import threading
import time
import unittest
from collections.abc import Callable, Iterator
from contextlib import closing
from functools import partial
from pathlib import Path
from unittest.mock import patch

import httpx
import uvicorn
from fastapi.testclient import TestClient

from backend.api.player_api import PREPARE_SLOTS
from backend.core.store import Store
from backend.integrations import deezer_cookie
from backend.integrations.deezer_audio import Account, Saved, allows_full, fetch
from backend.jobs.account_listen import (
    BUSY,
    COMMAND_REQUIRED,
    FREE_ACCOUNT,
    UNAVAILABLE,
    ListenCancelled,
    drop_cache,
    prepare_track,
)
from backend.jobs.account_lock import AccountBusy, hold, hold_download
from backend.jobs.file_command import FileCommandError
from backend.main import create_app

COOKIE = "ab" * 96


def _sign_in(self: object) -> None:
    account = self
    assert hasattr(account, "full_file")
    account.full_file = True


def _free(self: object) -> None:
    account = self
    assert hasattr(account, "full_file")
    account.full_file = False


def _fetch(track_id: int, folder: Path, _progress: object, **_options: object) -> Saved:
    path = folder / "account.bin"
    path.write_bytes(b"saved-account-file")
    return Saved(path, False)


def _prepare(folder: Path, _probe: object, command: str | None = None) -> Path:
    if not command:
        raise FileCommandError("The Deezer file could not be read")
    target = folder / "source.mp3"
    target.write_bytes(b"playable-audio")
    (folder / "account.bin").unlink(missing_ok=True)
    return target


class AccountListenTests(unittest.TestCase):
    def setUp(self) -> None:
        self._dir = tempfile.TemporaryDirectory()
        self.data = Path(self._dir.name)
        drop_cache(self.data)
        self._duration = 180.0
        self._probe = patch(
            "backend.jobs.account_listen.probe",
            side_effect=lambda _path: {"duration": self._duration, "codec": "mp3"},
        )
        self._probe.start()

    def tearDown(self) -> None:
        self._probe.stop()
        drop_cache(self.data)
        self._dir.cleanup()

    def test_a_full_file_follows_the_account_flags(self) -> None:
        self.assertTrue(allows_full({"web_sound_quality": {"low": True}}))
        self.assertFalse(allows_full({"web_streaming": False, "mobile_streaming": False}))
        self.assertFalse(
            allows_full({"web_sound_quality": {"low": False, "standard": False, "high": False}})
        )

    def test_signed_in_play_serves_a_musimo_file_and_does_not_count_a_library_play(self) -> None:
        deezer_cookie.write(self.data, COOKIE)
        with (
            TestClient(create_app(self.data)) as client,
            patch("backend.jobs.account_listen.Account.login", _sign_in),
            patch("backend.jobs.account_listen.fetch", _fetch),
            patch("backend.jobs.account_listen.prepare", _prepare),
        ):
            saved = client.patch("/api/settings", json={"file_command": "decode"})
            self.assertEqual(saved.status_code, 200)
            health = client.get("/api/diagnostics").json()["deezer_listen"]
            self.assertTrue(health["ready"])
            self.assertTrue(health["command"])
            played = client.post(
                "/api/player/account/dz-7",
                json={
                    "title": "Song",
                    "artist": "Artist",
                    "album": "Album",
                    "duration": 180,
                    "art": "https://cdn.example/a.jpg",
                },
            )
            self.assertEqual(played.status_code, 200, played.text)
            body = played.json()
            self.assertEqual(body["play"], "account")
            self.assertTrue(body["url"].startswith("/api/player/account/dz-7/file"))
            audio = client.get(body["url"])
            self.assertEqual(audio.status_code, 200)
            self.assertEqual(audio.content, b"playable-audio")
            self.assertNotIn(COOKIE, audio.text)
            counted = client.post("/api/player/scrobble", json={"id": "dz-7", "submission": True})
            self.assertEqual(counted.status_code, 204)

    def test_play_writes_the_track_id_before_the_file_command(self) -> None:
        deezer_cookie.write(self.data, COOKIE)
        seen: dict[str, object] = {}

        def _read(folder: Path, probe: object, command: str | None = None) -> Path:
            job = json.loads((folder / "job.json").read_text(encoding="utf-8"))
            seen["track_id"] = job.get("track_id")
            return _prepare(folder, probe, command)

        with (
            TestClient(create_app(self.data)) as client,
            patch("backend.jobs.account_listen.Account.login", _sign_in),
            patch("backend.jobs.account_listen.fetch", _fetch),
            patch("backend.jobs.account_listen.prepare", _read),
        ):
            client.patch("/api/settings", json={"file_command": "decode"})
            played = client.post(
                "/api/player/account/dz-7", json={"title": "Song", "duration": 180}
            )
            self.assertEqual(played.json()["play"], "account", played.text)
        self.assertEqual(seen["track_id"], 7)
        self.assertIsInstance(seen["track_id"], int)

    def test_a_missing_sign_in_stays_on_preview(self) -> None:
        with TestClient(create_app(self.data)) as client:
            health = client.get("/api/diagnostics").json()["deezer_listen"]
            self.assertFalse(health["ready"])
            played = client.post("/api/player/account/dz-7", json={"title": "Song"})
            self.assertEqual(played.json()["play"], "off")

    def test_a_free_account_stays_on_preview_and_says_so(self) -> None:
        deezer_cookie.write(self.data, COOKIE)
        with (
            TestClient(create_app(self.data)) as client,
            patch("backend.jobs.account_listen.Account.login", _free),
        ):
            health = client.get("/api/diagnostics").json()["deezer_listen"]
            self.assertFalse(health["ready"])
            self.assertEqual(health["detail"], FREE_ACCOUNT)
            played = client.post("/api/player/account/dz-7", json={"title": "Song"})
            self.assertEqual(played.json()["play"], "off")
            self.assertEqual(played.json()["detail"], FREE_ACCOUNT)

    def test_a_library_file_plays_from_disk(self) -> None:
        deezer_cookie.write(self.data, COOKIE)
        with (
            TestClient(create_app(self.data)) as client,
            patch("backend.jobs.account_listen.Account.login", _sign_in),
            patch("backend.jobs.account_listen.library_song", return_value="tr-library"),
            patch("backend.jobs.account_listen.fetch") as fetched,
        ):
            client.patch("/api/settings", json={"file_command": "decode"})
            played = client.post("/api/player/account/dz-7", json={"title": "Song"})
            self.assertEqual(
                played.json(),
                {"play": "library", "detail": "", "url": "", "id": "tr-library"},
            )
            fetched.assert_not_called()

    def test_an_empty_command_asks_for_one_unless_the_file_already_plays(self) -> None:
        deezer_cookie.write(self.data, COOKIE)
        with (
            TestClient(create_app(self.data)) as client,
            patch("backend.jobs.account_listen.Account.login", _sign_in),
            patch("backend.jobs.account_listen.fetch", _fetch),
            patch("backend.jobs.account_listen.prepare", _prepare),
        ):
            refused = client.post("/api/player/account/dz-7", json={"title": "Song"})
            self.assertEqual(refused.json()["play"], "preview")
            self.assertEqual(refused.json()["detail"], COMMAND_REQUIRED)
            folder = self.data / "account-listen" / "9"
            folder.mkdir(parents=True)
            (folder / "source.mp3").write_bytes(b"already")
            health = client.get("/api/diagnostics").json()["deezer_listen"]
            self.assertIn(9, health["cached"])
            self.assertNotIn(7, health["cached"])

    def test_a_removed_cookie_stops_the_stream(self) -> None:
        deezer_cookie.write(self.data, COOKIE)
        with (
            TestClient(create_app(self.data)) as client,
            patch("backend.jobs.account_listen.Account.login", _sign_in),
            patch("backend.jobs.account_listen.fetch", _fetch),
            patch("backend.jobs.account_listen.prepare", _prepare),
        ):
            client.patch("/api/settings", json={"file_command": "decode"})
            played = client.post("/api/player/account/dz-7", json={"title": "Song"})
            url = played.json()["url"]
            self.assertEqual(client.get(url).status_code, 200)
            before = client.get("/api/diagnostics").json()["deezer_listen"]["mark"]
            self.assertTrue(before)
            self.assertNotIn(COOKIE, before)
            removed = client.patch("/api/settings", json={"deezer_arl": ""})
            self.assertEqual(removed.status_code, 200)
            self.assertEqual(client.get(url).status_code, 404)
            self.assertFalse((self.data / "account-listen").exists())
            health = client.get("/api/diagnostics").json()["deezer_listen"]
            self.assertFalse(health["ready"])
            self.assertEqual(health["mark"], "")
        with closing(sqlite3.connect(self.data / "musimo.sqlite3")) as db:
            payloads = [
                str(row[0])
                for row in db.execute(
                    "SELECT payload FROM job_events WHERE kind='settings.updated'"
                )
            ]
        self.assertTrue(payloads)
        self.assertNotIn(COOKIE, "".join(payloads))

    def test_replacing_the_cookie_drops_the_listening_file(self) -> None:
        deezer_cookie.write(self.data, COOKIE)
        with (
            TestClient(create_app(self.data)) as client,
            patch("backend.jobs.account_listen.Account.login", _sign_in),
            patch("backend.jobs.account_listen.fetch", _fetch),
            patch("backend.jobs.account_listen.prepare", _prepare),
        ):
            client.patch("/api/settings", json={"file_command": "decode"})
            played = client.post("/api/player/account/dz-7", json={"title": "Song"})
            url = played.json()["url"]
            before = client.get("/api/diagnostics").json()["deezer_listen"]["mark"]
            replaced = client.patch("/api/settings", json={"deezer_arl": "cd" * 96})
            self.assertEqual(replaced.status_code, 200)
            after = client.get("/api/diagnostics").json()["deezer_listen"]
            self.assertNotEqual(before, after["mark"])
            self.assertNotIn("cd" * 96, after["mark"])
            self.assertEqual(client.get(url).status_code, 404)
            self.assertFalse((self.data / "account-listen").exists())

    def test_the_file_command_does_not_hold_the_cookie(self) -> None:
        deezer_cookie.write(self.data, COOKIE)
        free = {"value": False}

        def _command(folder: Path, _probe: object, command: str | None = None) -> Path:
            def probe() -> None:
                try:
                    with hold(self.data, wait=False):
                        free["value"] = True
                except AccountBusy:
                    free["value"] = False

            thread = threading.Thread(target=probe)
            thread.start()
            thread.join(5)
            self.assertFalse(thread.is_alive())
            target = folder / "source.mp3"
            target.write_bytes(b"playable-audio")
            (folder / "account.bin").unlink(missing_ok=True)
            return target

        with (
            TestClient(create_app(self.data)) as client,
            patch("backend.jobs.account_listen.Account.login", _sign_in),
            patch("backend.jobs.account_listen.fetch", _fetch),
            patch("backend.jobs.account_listen.prepare", _command),
        ):
            client.patch("/api/settings", json={"file_command": "decode"})
            played = client.post("/api/player/account/dz-7", json={"title": "Song"})
            self.assertEqual(played.json()["play"], "account", played.text)
        self.assertTrue(free["value"])

    def test_a_busy_account_is_left_running(self) -> None:
        deezer_cookie.write(self.data, COOKIE)
        with (
            TestClient(create_app(self.data)) as client,
            patch("backend.jobs.account_listen.Account.login", _sign_in),
            patch("backend.integrations.deezer_audio.Account.save") as saved,
            patch("backend.jobs.account_listen.ACCOUNT_WAIT_SECONDS", 0.2),
            hold(self.data),
        ):
            client.patch("/api/settings", json={"file_command": "decode"})
            played = client.post("/api/player/account/dz-7", json={"title": "Song"})
            self.assertEqual(played.json()["play"], "busy")
            self.assertEqual(played.json()["detail"], BUSY)
            saved.assert_not_called()

    def test_play_starts_while_a_library_download_is_running(self) -> None:
        deezer_cookie.write(self.data, COOKIE)
        with (
            TestClient(create_app(self.data)) as client,
            patch("backend.jobs.account_listen.Account.login", _sign_in),
            patch("backend.jobs.account_listen.fetch", _fetch),
            patch("backend.jobs.account_listen.prepare", _prepare),
            hold_download(),
        ):
            client.patch("/api/settings", json={"file_command": "decode"})
            played = client.post(
                "/api/player/account/dz-7", json={"title": "Song", "duration": 180}
            )
            self.assertEqual(played.json()["play"], "account", played.text)

    def test_the_account_is_free_while_the_audio_downloads(self) -> None:
        deezer_cookie.write(self.data, COOKIE)
        held: dict[str, bool] = {}

        def note(name: str) -> None:
            # From another thread, as a second Play or a download would ask.
            def ask() -> None:
                try:
                    with hold(self.data, wait=False):
                        held[name] = False
                except AccountBusy:
                    held[name] = True

            thread = threading.Thread(target=ask)
            thread.start()
            thread.join(5)

        class Body:
            headers = {"content-length": "4"}

            def __enter__(self) -> "Body":
                return self

            def __exit__(self, *_args: object) -> None:
                return None

            def raise_for_status(self) -> None:
                return None

            def iter_bytes(self) -> Iterator[bytes]:
                note("audio")
                yield b"body"

        def login(account: Account) -> None:
            note("sign-in")
            account.format = "FLAC"

        def track(_account: Account, _track_id: str) -> dict[str, object]:
            note("lookup")
            return {"SNG_ID": "7", "TRACK_TOKEN": "token"}

        def media_url(_account: Account, _token: str, _fmt: str | None = None) -> str:
            note("address")
            return "https://cdn.test/audio"

        with (
            patch.object(Account, "login", login),
            patch.object(Account, "track", track),
            patch.object(Account, "media_url", media_url),
            patch("httpx.Client.stream", lambda *_args: Body()),
            tempfile.TemporaryDirectory() as folder,
        ):
            fetch(7, Path(folder), hold=partial(hold, self.data))
        self.assertEqual(held, {"sign-in": True, "lookup": True, "address": True, "audio": False})

    def test_a_second_play_of_a_song_waits_for_the_first_fetch(self) -> None:
        deezer_cookie.write(self.data, COOKIE)
        started = threading.Event()
        release = threading.Event()
        fetches: list[int] = []

        def slow(track_id: int, folder: Path, progress: object, **options: object) -> Saved:
            fetches.append(track_id)
            started.set()
            release.wait(10)
            return _fetch(track_id, folder, progress, **options)

        answers: list[str] = []
        with (
            TestClient(create_app(self.data)) as client,
            patch("backend.jobs.account_listen.Account.login", _sign_in),
            patch("backend.jobs.account_listen.fetch", slow),
            patch("backend.jobs.account_listen.prepare", _prepare),
        ):
            client.patch("/api/settings", json={"file_command": "decode"})

            def play() -> None:
                body = {"title": "Song", "duration": 180}
                answers.append(client.post("/api/player/account/dz-7", json=body).json()["play"])

            first = threading.Thread(target=play)
            second = threading.Thread(target=play)
            first.start()
            self.assertTrue(started.wait(10))
            second.start()
            second.join(0.5)
            self.assertTrue(second.is_alive())
            release.set()
            first.join(10)
            second.join(10)
        self.assertEqual(answers, ["account", "account"])
        self.assertEqual(fetches, [7])

    def test_skipping_past_songs_stops_their_downloads(self) -> None:
        """Over a real connection: the test client cannot drop a request half way."""
        deezer_cookie.write(self.data, COOKIE)
        started: set[int] = set()
        stopped: set[int] = set()
        release = threading.Event()

        def download(
            track_id: int, folder: Path, progress: Callable[[int, int], None], **_options: object
        ) -> Saved:
            if track_id == 9:
                return _fetch(track_id, folder, progress)
            started.add(track_id)
            try:
                while not release.wait(0.02):
                    progress(1, 100)
            except ListenCancelled:
                stopped.add(track_id)
                raise
            raise AssertionError("nothing stopped the download")

        config = uvicorn.Config(create_app(self.data), port=0, log_level="error")
        server = uvicorn.Server(config)
        thread = threading.Thread(target=server.run)
        body = {"title": "Song", "duration": 180}
        with (
            patch("backend.jobs.account_listen.Account.login", _sign_in),
            patch("backend.jobs.account_listen.fetch", download),
            patch("backend.jobs.account_listen.prepare", _prepare),
        ):
            thread.start()
            try:
                while not server.started:
                    self.assertTrue(thread.is_alive())
                    time.sleep(0.02)
                port = server.servers[0].sockets[0].getsockname()[1]
                base = f"http://127.0.0.1:{port}"
                command = {"file_command": "decode"}
                httpx.patch(f"{base}/api/settings", json=command).raise_for_status()
                # More songs than there are slots, each left after a moment.
                for number in range(1, PREPARE_SLOTS + 2):
                    with self.assertRaises(httpx.ReadTimeout):
                        httpx.post(
                            f"{base}/api/player/account/dz-{number}",
                            json=body,
                            timeout=httpx.Timeout(10, read=0.3),
                        )
                kept = httpx.post(f"{base}/api/player/account/dz-9", json=body, timeout=10)
                self.assertEqual(kept.json()["play"], "account", kept.text)
                # On a busy machine a song can be dropped before its download starts, or stop a
                # moment after this one is ready. Any that started has to stop.
                deadline = time.monotonic() + 10
                while stopped != started and time.monotonic() < deadline:
                    time.sleep(0.02)
                self.assertIn(1, started)
                self.assertEqual(stopped, started)
            finally:
                release.set()
                server.should_exit = True
                thread.join(10)

    def test_a_cancelled_play_stops_downloading(self) -> None:
        deezer_cookie.write(self.data, COOKIE)
        cancelled = threading.Event()
        chunks: list[int] = []

        def downloading(
            _track_id: int, _folder: Path, progress: Callable[[int, int], None], **_options: object
        ) -> Saved:
            for number in range(100):
                chunks.append(number)
                if number == 2:
                    cancelled.set()
                progress(number, 100)
            raise AssertionError("the download went on")

        store = Store(self.data / "db.sqlite3")
        try:
            store.update({"file_command": "decode"})
            with (
                patch("backend.jobs.account_listen.Account.login", _sign_in),
                patch("backend.jobs.account_listen.fetch", downloading),
            ):
                prepare_track(store, self.data, 7, {"title": "Song"}, cancelled)
        finally:
            store.close()
        self.assertEqual(chunks, [0, 1, 2])

    def test_an_unavailable_song_is_not_a_preview(self) -> None:
        deezer_cookie.write(self.data, COOKIE)

        def missing(*_args: object, **_kwargs: object) -> Saved:
            from backend.integrations.deezer_audio import DeezerUnavailable

            raise DeezerUnavailable(UNAVAILABLE)

        with (
            TestClient(create_app(self.data)) as client,
            patch("backend.jobs.account_listen.Account.login", _sign_in),
            patch("backend.jobs.account_listen.fetch", missing),
        ):
            client.patch("/api/settings", json={"file_command": "decode"})
            played = client.post("/api/player/account/dz-4", json={"title": "Song"})
            self.assertEqual(played.json()["play"], "unavailable")
            self.assertEqual(played.json()["detail"], UNAVAILABLE)
            again = client.get("/api/diagnostics").json()["deezer_listen"]
            self.assertIn(4, again["unavailable"])

    def test_prepares_past_the_cap_are_told_busy_while_listener_routes_answer(self) -> None:
        entered = threading.Semaphore(0)
        release = threading.Event()

        def slow(*_args: object) -> dict[str, object]:
            entered.release()
            release.wait(10)
            return {"play": "preview", "detail": "", "url": "", "id": ""}

        results: list[int] = []
        with (
            TestClient(create_app(self.data)) as client,
            patch("backend.api.player_api.prepare_track", slow),
            patch("backend.api.player_api.SLOT_WAIT_SECONDS", 0.2),
        ):

            def post(number: int) -> None:
                results.append(
                    client.post(f"/api/player/account/dz-{number}", json={"title": "S"}).status_code
                )

            workers = [
                threading.Thread(target=post, args=(number,))
                for number in range(1, PREPARE_SLOTS + 1)
            ]
            for worker in workers:
                worker.start()
            try:
                for _ in workers:
                    self.assertTrue(entered.acquire(timeout=10))
                extra = client.post("/api/player/account/dz-99", json={"title": "S"})
                self.assertEqual(extra.status_code, 200)
                self.assertEqual(extra.json()["play"], "busy")
                self.assertEqual(extra.json()["detail"], BUSY)
                # A listener route still gets a thread while the cap is full.
                self.assertEqual(client.get("/api/player/stream/nothing-here").status_code, 404)
            finally:
                release.set()
                for worker in workers:
                    worker.join(10)
            self.assertEqual(results, [200] * PREPARE_SLOTS)
            # The slots came back, so the next prepare runs.
            again = client.post("/api/player/account/dz-5", json={"title": "S"})
            self.assertEqual(again.json()["play"], "preview")

    def test_a_prepare_that_never_reaches_its_thread_does_not_use_up_a_slot(self) -> None:
        # Stands in for a request cancelled while still queued for a pool thread: run() never
        # starts. More of them than there are slots, then a real prepare must still run.
        async def never_starts(*_args: object) -> dict[str, object]:
            raise RuntimeError("cancelled before the thread started")

        with (
            TestClient(create_app(self.data), raise_server_exceptions=False) as client,
            patch("backend.api.player_api.prepare_track", lambda *_a: {"play": "preview"}),
        ):
            with patch("backend.api.player_api.asyncio.to_thread", never_starts):
                for number in range(1, PREPARE_SLOTS + 2):
                    lost = client.post(f"/api/player/account/dz-{number}", json={"title": "S"})
                    self.assertEqual(lost.status_code, 500)
            again = client.post("/api/player/account/dz-9", json={"title": "S"})
            self.assertEqual(again.json()["play"], "preview")

    def test_a_short_clip_stays_unavailable_and_is_not_cached(self) -> None:
        deezer_cookie.write(self.data, COOKIE)
        self._duration = 30
        with (
            TestClient(create_app(self.data)) as client,
            patch("backend.jobs.account_listen.Account.login", _sign_in),
            patch("backend.jobs.account_listen.fetch", _fetch),
            patch("backend.jobs.account_listen.prepare", _prepare),
        ):
            client.patch("/api/settings", json={"file_command": "decode"})
            played = client.post(
                "/api/player/account/dz-7",
                json={"title": "Song", "duration": 180},
            )
            self.assertEqual(played.json()["play"], "unavailable")
            self.assertEqual(played.json()["detail"], UNAVAILABLE)
            self.assertFalse((self.data / "account-listen" / "7" / "source.mp3").exists())
            health = client.get("/api/diagnostics").json()["deezer_listen"]
            self.assertIn(7, health["unavailable"])

    def test_a_fallback_of_a_different_length_is_not_the_song(self) -> None:
        deezer_cookie.write(self.data, COOKIE)
        self._duration = 400

        def _other(track_id: int, folder: Path, _progress: object, **_options: object) -> Saved:
            path = folder / "account.bin"
            path.write_bytes(b"other-recording")
            return Saved(path, True)

        with (
            TestClient(create_app(self.data)) as client,
            patch("backend.jobs.account_listen.Account.login", _sign_in),
            patch("backend.jobs.account_listen.fetch", _other),
            patch("backend.jobs.account_listen.prepare", _prepare),
        ):
            client.patch("/api/settings", json={"file_command": "decode"})
            played = client.post(
                "/api/player/account/dz-7",
                json={"title": "Song", "duration": 180},
            )
            self.assertEqual(played.json()["play"], "unavailable")
            self.assertFalse((self.data / "account-listen" / "7" / "source.mp3").exists())

    def test_a_playlist_keeps_a_library_id_beside_an_account_id(self) -> None:
        with TestClient(create_app(self.data)) as client:
            created = client.post(
                "/api/library/playlists",
                json={"name": "Mix", "song_ids": ["tr-aaaaaaaaaaaaaaaa", "dz-7"]},
            )
            self.assertEqual(created.status_code, 200, created.text)
            entry = created.json()["entry"]
            self.assertEqual([row["id"] for row in entry], ["tr-aaaaaaaaaaaaaaaa", "dz-7"])
            self.assertNotEqual(entry[0].get("origin"), "deezer")
            self.assertNotIn("deezerId", entry[0])
            self.assertEqual(entry[1]["origin"], "deezer")
            self.assertEqual(entry[1]["deezerId"], 7)

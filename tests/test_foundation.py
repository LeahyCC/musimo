import errno
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

from backend.core.store import LockedSetting, Store
from backend.library.player import PLAYING, UNMOUNTED
from backend.main import create_app
from backend.version import VERSION


class FoundationTests(unittest.TestCase):
    def test_destination_selects_configured_roots_without_resolving_input(self) -> None:
        with tempfile.TemporaryDirectory() as folder:
            # The app resolves its roots. macOS keeps temp folders behind a /var symlink.
            data = Path(folder).resolve()
            music = data / "music"
            music.mkdir()
            with (
                patch.dict("os.environ", {"MUSIMO_LIBRARY_ROOTS": str(music)}),
                TestClient(create_app(data)) as client,
                patch(
                    "backend.jobs.downloads.Path",
                    side_effect=AssertionError("Untrusted path probe"),
                ),
            ):
                for path in (str(data), "../outside", "//untrusted.invalid/share"):
                    self.assertEqual(
                        client.patch("/api/settings", json={"destination": path}).status_code, 422
                    )
                self.assertEqual(
                    client.patch("/api/settings", json={"destination": str(music)}).status_code, 200
                )

    def test_static_routes_reject_paths_outside_the_build(self) -> None:
        with tempfile.TemporaryDirectory() as folder:
            data = Path(folder)
            static = data / "static"
            static.mkdir()
            (static / "index.html").write_text("<html>App</html>", encoding="utf-8")
            outside = data / "outside.txt"
            outside.write_text("private", encoding="utf-8")
            try:
                (static / "escape.txt").symlink_to(outside)
            except OSError:
                pass  # Windows can deny symlink creation without Developer Mode.
            with TestClient(create_app(data, static)) as client:
                self.assertEqual(client.get("/index.html").status_code, 200)
                for path in (
                    "/%2e%2e%2foutside.txt",
                    "/%2e%2e%5coutside.txt",
                    "/C:outside.txt",
                    "/index.html:secret",
                    "/escape.txt",
                    "/outside.txt",
                    "/settings/nope",
                ):
                    with self.subTest(path=path):
                        self.assertEqual(client.get(path).status_code, 404)
                # Every in-app route has to survive a reload or a pasted link.
                for path in (
                    "/",
                    "/settings",
                    "/settings/user",
                    "/library/albums",
                    "/library/analysis",
                ):
                    with self.subTest(path=path):
                        self.assertEqual(client.get(path).status_code, 200)

    def test_settings_are_atomic_persisted_and_bootstrap_locked(self) -> None:
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "db.sqlite3"
            with patch.dict("os.environ", {"MUSIMO_CONCURRENCY": "3"}):
                store = Store(path)
            with self.assertRaises(LockedSetting):
                store.update({"library_label": "Must roll back", "concurrency": 1})
            self.assertEqual(store.bounds()[1], 0)
            store.update({"library_label": "Records"})
            cursor = store.snapshot()["cursor"]
            store.close()
            with patch.dict("os.environ", {"MUSIMO_CONCURRENCY": "1"}):
                store = Store(path)
            self.assertEqual(store.snapshot()["cursor"], cursor)
            self.assertEqual(
                store.settings()["library_label"],
                {"value": "Records", "origin": "database", "locked": False},
            )
            self.assertEqual(
                store.settings()["concurrency"],
                {"value": 3, "origin": "MUSIMO_CONCURRENCY", "locked": True},
            )
            self.assertEqual(len(store.events(0)), 1)
            store.close()

    def test_list_settings_seed_from_comma_separated_environment(self) -> None:
        # A plain string failed the strict list setting and the app did not start.
        with tempfile.TemporaryDirectory() as folder:
            seeds = {
                "MUSIMO_SOURCE_ORDER": "youtube, soundcloud",
                "MUSIMO_DISABLED_SOURCES": "podcast",
            }
            with patch.dict("os.environ", seeds):
                store = Store(Path(folder) / "db.sqlite3")
            settings = store.settings()
            self.assertEqual(
                settings["source_order"],
                {
                    "value": ["youtube", "soundcloud"],
                    "origin": "MUSIMO_SOURCE_ORDER",
                    "locked": True,
                },
            )
            self.assertEqual(store.current().disabled_sources, ["podcast"])
            store.close()
        # An empty value is the default, as it would be if it were unset.
        with tempfile.TemporaryDirectory() as folder:
            with patch.dict("os.environ", {"MUSIMO_SOURCE_ORDER": ""}):
                store = Store(Path(folder) / "db.sqlite3")
            self.assertEqual(store.current().source_order, ["deezer", "youtube"])
            self.assertEqual(
                store.settings()["source_order"],
                {"value": ["deezer", "youtube"], "origin": "default", "locked": False},
            )
            store.close()

    def test_csp_allows_webassembly_but_no_eval_or_other_scripts(self) -> None:
        # The visualizer compiles its presets to WebAssembly; without this every preset fails.
        with tempfile.TemporaryDirectory() as folder:
            with TestClient(create_app(Path(folder))) as client:
                policy = client.get("/api/health").headers["content-security-policy"]
                self.assertIn("script-src 'self' 'wasm-unsafe-eval'", policy)
                self.assertNotIn("'unsafe-eval'", policy)

    def test_api_rejects_invalid_and_cross_origin_changes(self) -> None:
        with tempfile.TemporaryDirectory() as folder:
            with TestClient(create_app(Path(folder))) as client:
                self.assertEqual(client.get("/api/health").status_code, 200)
                for change in (
                    {"concurrency": 0},
                    {"concurrency": True},
                    {"concurrency": None},
                    {"unknown": 1},
                ):
                    self.assertEqual(client.patch("/api/settings", json=change).status_code, 422)
                self.assertEqual(
                    client.patch(
                        "/api/settings",
                        json={"concurrency": 1},
                        headers={"origin": "https://other.test"},
                    ).status_code,
                    403,
                )
                self.assertEqual(
                    client.patch(
                        "/api/settings",
                        content='{"concurrency":1}',
                        headers={"content-type": "text/plain"},
                    ).status_code,
                    415,
                )
                self.assertEqual(client.get("/api/does-not-exist").status_code, 404)
                self.assertEqual(
                    client.get("/api/events", headers={"last-event-id": "bad"}).status_code, 400
                )
                self.assertEqual(
                    client.patch("/api/settings", json={"concurrency": 1}).status_code, 200
                )
                snapshot = client.get("/api/snapshot").json()
                self.assertEqual(snapshot["settings"]["concurrency"]["value"], 1)
                self.assertGreaterEqual(snapshot["cursor"], 1)

    def test_root_public_files_are_served(self) -> None:
        with tempfile.TemporaryDirectory() as folder:
            data = Path(folder)
            static = data / "static"
            static.mkdir()
            (static / "favicon.ico").write_bytes(b"ico")
            (static / "index.html").write_text("<html></html>", encoding="utf-8")
            with TestClient(create_app(data, static)) as client:
                icon = client.get("/favicon.ico")
                self.assertEqual(icon.status_code, 200)
                self.assertEqual(icon.content, b"ico")
                self.assertEqual(client.get("/search").status_code, 200)
                self.assertEqual(client.get("/library/artists/artist-1").status_code, 200)
                self.assertEqual(
                    client.get("/library/artists/artist-1/albums/album-1").status_code,
                    200,
                )
                self.assertEqual(client.get("/library/artists/artist-1/songs").status_code, 200)
                self.assertEqual(client.get("/library/artists/bad!id").status_code, 404)
                self.assertEqual(client.get("/nope").status_code, 404)

    def test_read_only_destinations_are_rejected(self) -> None:
        with tempfile.TemporaryDirectory() as folder:
            data = Path(folder).resolve()
            readonly = data / "readonly"
            readonly.mkdir()
            writable = data / "writable"
            writable.mkdir()

            original_access = os.access

            def mock_access(path: str, mode: int) -> bool:
                if path == str(readonly) and mode == os.W_OK:
                    return False
                return original_access(path, mode)

            with (
                patch.dict(
                    "os.environ",
                    {"MUSIMO_LIBRARY_ROOTS": f"{str(readonly)}{os.pathsep}{str(writable)}"},
                ),
                TestClient(create_app(data)) as client,
                patch("backend.main.os.access", side_effect=mock_access),
            ):
                response = client.patch("/api/settings", json={"destination": str(readonly)})
                self.assertEqual(response.status_code, 422)
                self.assertIn("writable", response.json()["detail"].lower())
                response = client.patch("/api/settings", json={"destination": str(writable)})
                self.assertEqual(response.status_code, 200)

    def test_destination_write_probe_succeeds_on_writable_path(self) -> None:
        with tempfile.TemporaryDirectory() as folder:
            data = Path(folder).resolve()
            music = data / "music"
            music.mkdir()
            with (
                patch.dict("os.environ", {"MUSIMO_LIBRARY_ROOTS": str(music)}),
                TestClient(create_app(data)) as client,
            ):
                client.patch("/api/settings", json={"destination": str(music)})
                response = client.post("/api/diagnostics/test/destination")
                self.assertEqual(response.status_code, 200)
                result = response.json()
                self.assertTrue(result["success"])
                self.assertIsNone(result["error"])
                self.assertGreaterEqual(result["elapsed_ms"], 0)
                self.assertFalse(list((music / ".musimo").glob("*.tmp")))

    def test_destination_write_probe_hides_the_system_error_text(self) -> None:
        failures = [
            (errno.EACCES, "Musimo is not allowed to write to the destination folder"),
            (errno.ENOSPC, "The destination disk is full"),
            (
                errno.EIO,
                "Could not write to the destination folder. The server log has the reason.",
            ),
        ]
        with tempfile.TemporaryDirectory() as folder:
            data = Path(folder).resolve()
            music = data / "music"
            music.mkdir()
            with (
                patch.dict("os.environ", {"MUSIMO_LIBRARY_ROOTS": str(music)}),
                TestClient(create_app(data)) as client,
            ):
                client.patch("/api/settings", json={"destination": str(music)})
                for code, shown in failures:
                    refused = OSError(code, "system text", str(music / "secret.tmp"))
                    with (
                        self.subTest(code=code),
                        patch("backend.api.diagnostics_api.Path.write_text", side_effect=refused),
                        self.assertLogs("backend.api.diagnostics_api", level="WARNING") as logged,
                    ):
                        result = client.post("/api/diagnostics/test/destination").json()
                        self.assertFalse(result["success"])
                        self.assertEqual(result["error"], shown)
                        self.assertIn("secret.tmp", logged.output[0])

    def test_destination_write_probe_returns_expected_structure(self) -> None:
        with tempfile.TemporaryDirectory() as folder:
            data = Path(folder)
            with TestClient(create_app(data)) as client:
                response = client.post("/api/diagnostics/test/destination")
                self.assertEqual(response.status_code, 200)
                result = response.json()
                self.assertIn("success", result)
                self.assertIn("error", result)
                self.assertIn("elapsed_ms", result)
                self.assertIsInstance(result["success"], bool)
                self.assertGreaterEqual(result["elapsed_ms"], 0)

    def test_diagnostics_includes_the_player_and_last_download(self) -> None:
        with tempfile.TemporaryDirectory() as folder:
            data = Path(folder)
            with TestClient(create_app(data)) as client:
                diagnostics = client.get("/api/diagnostics").json()
                self.assertIn("player", diagnostics)
                self.assertNotIn("navidrome", diagnostics)
                self.assertIn("last_download", diagnostics)
                self.assertIn("library", diagnostics)
                self.assertIn("queue", diagnostics)
                self.assertIn("capabilities", diagnostics)
                self.assertIsNone(diagnostics["last_download"])
                player = diagnostics["player"]
                self.assertIn(player["detail"], (PLAYING, UNMOUNTED))
                self.assertNotIn("playback server", player["detail"])
                self.assertEqual(player["version"], VERSION)
                self.assertFalse(diagnostics["deezer_audio"])


if __name__ == "__main__":
    unittest.main()

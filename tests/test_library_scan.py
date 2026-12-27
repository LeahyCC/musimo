"""The scan reads player columns once, and an empty root does not wipe them."""

import asyncio
import math
import os
import tempfile
import threading
import time
import unittest
import wave
from collections.abc import Callable
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

from mutagen.id3 import ID3, TALB, TCMP, TCON, TDRC, TIT2, TPE1, TPE2, TPOS, TRCK, TXXX
from mutagen.wave import WAVE

from backend.core.store import Store
from backend.library.index import Library
from backend.library.tags import facts_for, track_length


def wav(path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with wave.open(str(path), "wb") as stream:
        stream.setparams((1, 2, 8000, 0, "NONE", "not compressed"))
        stream.writeframes(b"\0\0" * 800)


class LibraryScanTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self) -> None:
        self.folder = tempfile.TemporaryDirectory()
        self.root = Path(self.folder.name)
        self.store = Store(self.root / "db.sqlite3")
        self.library = Library(self.store, [self.root], asyncio.Event())

    async def asyncTearDown(self) -> None:
        self.store.close()
        self.folder.cleanup()

    async def test_bad_numbers_are_absent_and_junk_folders_are_not_indexed(self) -> None:
        path = self.root / "Album" / "song.wav"
        wav(path)
        audio = WAVE(path)
        audio.add_tags()
        assert isinstance(audio.tags, ID3)
        for frame in (
            TIT2(encoding=3, text="Song"),
            TPE1(encoding=3, text="Artist"),
            TPE2(encoding=3, text="Album Artist"),
            TALB(encoding=3, text="Album"),
            TRCK(encoding=3, text="4294967295"),
            TPOS(encoding=3, text="2/3"),
            TDRC(encoding=3, text="2020-05-01"),
            TCON(encoding=3, text=["Jazz", "Live"]),
            TCMP(encoding=3, text="1"),
            TXXX(encoding=3, desc="REPLAYGAIN_TRACK_GAIN", text="nan"),
            TXXX(encoding=3, desc="REPLAYGAIN_TRACK_PEAK", text="0.0"),
            TXXX(encoding=3, desc="REPLAYGAIN_ALBUM_GAIN", text=""),
        ):
            audio.tags.add(frame)
        audio.save()
        hidden = self.root / "@eaDir" / "junk.wav"
        wav(hidden)
        self.library.scan()
        row = self.store.db.execute("SELECT * FROM library_files").fetchone()
        self.assertEqual(row["path"], str(path))
        self.assertEqual(row["track"], 0)
        self.assertEqual(row["disc"], 2)
        self.assertEqual(row["year"], 2020)
        self.assertEqual(row["genre"], "Jazz")
        self.assertEqual(row["album_artist"], "Album Artist")
        self.assertEqual(row["compilation"], 1)
        self.assertIsNone(row["replaygain_track_gain"])
        self.assertEqual(row["replaygain_track_peak"], 0.0)
        self.assertIsNone(row["replaygain_album_gain"])
        self.assertEqual(row["content_type"], "audio/wav")
        self.assertGreater(row["bit_depth"], 0)
        song_id = str(row["song_id"])
        added = str(row["added_at"])
        self.library.scan()
        again = self.store.db.execute("SELECT song_id, added_at FROM library_files").fetchone()
        self.assertEqual(str(again["song_id"]), song_id)
        self.assertEqual(str(again["added_at"]), added)
        counted = self.store.db.execute("SELECT count(*) FROM library_files").fetchone()[0]
        self.assertEqual(counted, 1)

    async def test_poll_mode_waits_an_hour_unless_told_otherwise(self) -> None:
        with patch.dict(os.environ, {"MUSIMO_WATCH_MODE": "poll"}):
            os.environ.pop("MUSIMO_POLL_INTERVAL_SECONDS", None)
            library = Library(self.store, [self.root], asyncio.Event())
        self.assertEqual(library.status()["poll_interval_seconds"], 3600)

    def polled(self, interval: float = 300) -> Library:
        settings = {
            "MUSIMO_WATCH_MODE": "poll",
            "MUSIMO_POLL_INTERVAL_SECONDS": str(interval),
        }
        with patch.dict(os.environ, settings):
            return Library(self.store, [self.root], asyncio.Event())

    def indexed(self) -> set[str]:
        rows = self.store.db.execute("SELECT path FROM library_files").fetchall()
        return {Path(row[0]).name for row in rows}

    async def eventually(self, ready: Callable[[], bool]) -> None:
        async with asyncio.timeout(10):
            while not ready():
                await asyncio.sleep(0.02)

    async def test_a_slow_polled_walk_holds_neither_startup_nor_shutdown(self) -> None:
        for number in range(40):
            wav(self.root / f"Album {number}" / "song.wav")
        walking = threading.Event()
        listdir = os.scandir

        def slow_listdir(path: str) -> object:
            walking.set()
            time.sleep(0.1)
            return listdir(path)

        def slow_snapshot(*_: object, **__: object) -> None:
            # Watchdog cannot interrupt a snapshot, and stopping its observer waits for it.
            # Poll mode must never go back to it: Docker kills the app after ten seconds.
            time.sleep(4)
            raise OSError

        library = self.polled()
        with (
            patch.object(os, "scandir", slow_listdir),
            patch("watchdog.observers.polling.DirectorySnapshot", slow_snapshot),
        ):
            started = time.perf_counter()
            library.start()
            startup = time.perf_counter() - started
            self.assertTrue(await asyncio.to_thread(walking.wait, 2))
            started = time.perf_counter()
            await library.close()
            shutdown = time.perf_counter() - started
        self.assertLess(startup, 0.5)
        self.assertLess(shutdown, 1.5)
        self.assertEqual(library.state["status"], "cancelled")

    async def test_poll_mode_finds_outside_changes_with_the_scan_alone(self) -> None:
        wav(self.root / "Album" / "first.wav")
        library = self.polled(interval=1)
        library.start()
        try:
            self.assertIsNone(library.observer)
            await self.eventually(lambda: self.indexed() == {"first.wav"})
            wav(self.root / "Album" / "second.wav")
            await self.eventually(lambda: self.indexed() == {"first.wav", "second.wav"})
            (self.root / "Album" / "first.wav").unlink()
            await self.eventually(lambda: self.indexed() == {"second.wav"})
        finally:
            await library.close()

    async def test_the_poll_interval_counts_from_the_end_of_a_walk(self) -> None:
        # A cold walk can outlast the interval. Counted from its start, walks would never stop.
        library = self.polled(interval=1)
        walks: list[tuple[float, float]] = []

        def walk() -> None:
            started = time.monotonic()
            time.sleep(1.2)
            walks.append((started, time.monotonic()))

        with patch.object(library, "scan", walk):
            library.start()
            try:
                await self.eventually(lambda: len(walks) >= 2)
            finally:
                await library.close()
        # The loop looks four times a second, so the rest can measure a little short.
        self.assertGreater(walks[1][0] - walks[0][1], 0.5)

    async def test_an_unreadable_song_does_not_keep_deleted_songs_in_poll_mode(self) -> None:
        for name in ("kept.wav", "damaged.wav", "deleted.wav"):
            wav(self.root / "Album" / name)
        library = self.polled()
        library.scan()
        (self.root / "Album" / "damaged.wav").write_bytes(b"not audio")
        (self.root / "Album" / "deleted.wav").unlink()
        library.scan()
        self.assertEqual(library.state["errors"], 1)
        self.assertEqual(self.indexed(), {"kept.wav", "damaged.wav"})

    async def test_an_unreadable_song_stops_pruning_beside_a_native_watcher(self) -> None:
        for name in ("damaged.wav", "deleted.wav"):
            wav(self.root / "Album" / name)
        with patch.object(self.library, "watch_mode", "native"):
            self.library.scan()
            (self.root / "Album" / "damaged.wav").write_bytes(b"not audio")
            (self.root / "Album" / "deleted.wav").unlink()
            self.library.scan()
        self.assertEqual(self.indexed(), {"damaged.wav", "deleted.wav"})

    async def test_a_folder_that_cannot_be_listed_keeps_its_songs_in_poll_mode(self) -> None:
        for name in ("Open", "Locked"):
            wav(self.root / name / f"{name}.wav")
        library = self.polled()
        library.scan()
        listdir = os.scandir

        def refuse(path: str) -> object:
            if Path(path).name == "Locked":
                raise PermissionError
            return listdir(path)

        with patch.object(os, "scandir", refuse):
            library.scan()
        self.assertEqual(self.indexed(), {"Open.wav", "Locked.wav"})

    async def test_a_download_is_indexed_without_a_walk_in_poll_mode(self) -> None:
        library = self.polled()
        song = self.root / "Album" / "downloaded.wav"
        wav(song)
        with patch.object(library, "scan", side_effect=AssertionError("walked")):
            library.index_published(song, self.root)
        self.assertEqual(self.indexed(), {"downloaded.wav"})


class TrackLengthTests(unittest.TestCase):
    def test_a_broken_length_is_stored_as_unknown(self) -> None:
        for raw in (math.inf, -math.inf, math.nan, -3.0, 0, None, "12", True):
            with self.subTest(raw=raw):
                self.assertEqual(track_length(raw), 0.0)
                audio = SimpleNamespace(tags=None, info=SimpleNamespace(length=raw))
                self.assertEqual(facts_for(audio, ".mp3", 1000).duration, 0.0)
        self.assertEqual(track_length(212.5), 212.5)
        self.assertEqual(track_length(7), 7.0)

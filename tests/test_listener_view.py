"""Every name's view is laid over one shared view, so a name costs little and leaks nothing."""

import asyncio
import tempfile
import unittest
import weakref
from dataclasses import replace
from pathlib import Path
from unittest.mock import patch

from backend.core.listener import scope
from backend.core.store import Store
from backend.library.player import LibraryView, Player
from backend.library.songs import frozen_id

SONGS = [
    # song id, title, artist, album
    ("tr-0000000000000001", "One", "Ada", "First"),
    ("tr-0000000000000002", "Two", "Ada", "First"),
    ("tr-0000000000000003", "Three", "Ada", "Second"),
    ("tr-0000000000000004", "Four", "Bo", "Third"),
]
ONE, TWO, THREE, FOUR = (song[0] for song in SONGS)


class ListenerViewTests(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self.store = Store(Path(self._tmp.name) / "db.sqlite3")
        self.addCleanup(self.store.close)
        self.store.db.execute("INSERT INTO library_roots(path, enabled) VALUES ('/music', 1)")
        for number, song in enumerate(SONGS):
            self.add(number, *song)
        self.store.db.commit()
        self.store.bump_library_revision()
        self.ada = str(self.store.create_listener("Ada")["id"])
        self.bo = str(self.store.create_listener("Bo")["id"])
        self.player = Player(self.store, [Path("/music")])

    def add(self, number: int, song_id: str, title: str, artist: str, album: str) -> None:
        self.store.db.execute(
            "INSERT INTO library_files(path,root,mtime_ns,size,generation,title,artist,album,"
            "title_key,artist_key,album_key,duration,isrc,mbid,song_id,added_at,genre,genres,"
            "track) VALUES (?,'/music',1,2,'g',?,?,?,'','','',42,'','',?,?,'Rock','[\"Rock\"]',?)",
            (
                f"/music/{artist}/{album}/{title}.flac",
                title,
                artist,
                album,
                song_id,
                f"2026-01-0{number + 1}T00:00:00Z",
                number + 1,
            ),
        )

    def view(self, who: str) -> LibraryView:
        with scope(who):
            return self.player.view()

    def play(self, who: str, song_id: str) -> None:
        with scope(who):
            asyncio.run(self.player.scrobble(song_id, submission=True))

    def test_a_names_view_equals_one_built_only_for_that_name(self) -> None:
        artist = frozen_id("ar", "Ada")
        self.play(self.ada, ONE)
        self.play(self.ada, ONE)
        self.play(self.ada, FOUR)
        with scope(self.ada):
            self.store.set_artist_favourite(artist, True)
        player = Player(self.store, [Path("/music")])
        asyncio.run(player.warm())
        with scope(self.ada):
            found = player.view()

        plays = self.store.plays_for(self.ada)
        songs = []
        for song in player._load_rows():
            count, last_played = plays.get(song.song_id, (0, None))
            songs.append(replace(song, play_count=count, last_played=last_played))
        expected = player._build(
            songs,
            {},
            self.store.artist_favourites_for(self.ada),
            found.revision,
            found.token,
        )
        # The warm orders and facets are extra. Everything a request reads must be the same.
        for name in (
            "tracks",
            "albums",
            "artists",
            "summaries",
            "facets",
            "by_song",
            "stored",
            "album_songs",
            "artist_albums",
        ):
            with self.subTest(name):
                self.assertEqual(getattr(found, name), getattr(expected, name))
        self.assertEqual([row["title"] for row in found.track_orders["title"]][0], "Four")

    def test_a_play_and_a_favourite_stay_with_their_name(self) -> None:
        views = {who: self.view(who) for who in ("", self.ada, self.bo)}
        self.play(self.ada, ONE)
        with scope(self.ada):
            asyncio.run(self.player.favourite_artist(frozen_id("ar", "Ada"), True))

        for who, count in ((self.ada, 1), (self.bo, 0), ("", 0)):
            with self.subTest(who):
                view = views[who]
                self.assertIs(self.view(who), view)
                album = str(view.by_song[ONE]["albumId"])
                self.assertEqual(view.by_song[ONE]["playCount"], count)
                self.assertEqual(view.stored[ONE].play_count, count)
                self.assertEqual(
                    [row["playCount"] for row in view.albums if row["id"] == album], [count]
                )
                self.assertEqual(any("starred" in row for row in view.artists), bool(count))

    def test_a_later_play_shows_in_every_list_of_that_view(self) -> None:
        asyncio.run(self.player.warm())
        view = self.view(self.ada)
        self.play(self.ada, TWO)
        for rows in (view.tracks, view.track_orders["title"], [view.by_song[TWO]]):
            self.assertEqual([row["playCount"] for row in rows if row["id"] == TWO], [1])
        artist = frozen_id("ar", "Ada")
        for rows in (view.albums, view.album_orders["newest"], view.artist_albums[artist]):
            self.assertEqual([row["playCount"] for row in rows if row["name"] == "First"], [1])

    def test_names_share_one_build_and_the_song_records(self) -> None:
        with patch.object(self.player, "_build", wraps=self.player._build) as build:
            ada, bo = self.view(self.ada), self.view(self.bo)
        self.assertEqual(build.call_count, 1)
        self.assertIs(ada.stored[THREE], bo.stored[THREE])
        self.assertIs(ada.by_song[THREE]["title"], bo.by_song[THREE]["title"])

    def test_old_views_are_gone_before_the_next_build_starts(self) -> None:
        old = [weakref.ref(self.view(who)) for who in ("", self.ada, self.bo)]
        self.store.bump_library_revision()
        real = self.player._build
        alive: list[bool] = []

        def checking(*args: object) -> LibraryView:
            alive.extend(view() is not None for view in old)
            return real(*args)  # type: ignore[arg-type]

        with patch.object(self.player, "_build", checking):
            self.view(self.bo)
        self.assertEqual(alive, [False, False, False])

    def test_text_that_songs_repeat_is_kept_once(self) -> None:
        songs = {song.song_id: song for song in self.player._load_rows()}
        self.assertIs(songs[ONE].artist, songs[THREE].artist)
        self.assertIs(songs[ONE].album, songs[TWO].album)
        self.assertIs(songs[ONE].genres, songs[FOUR].genres)


if __name__ == "__main__":
    unittest.main()

"""The album filter and leaving genres out (contract version 7), through the engine."""

import asyncio
import tempfile
import unittest
from pathlib import Path

import httpx
from test_player import tag, write_wav

from backend.core.store import Store
from backend.library.bot_select import Selector
from backend.library.engine import Engine, parse_intent
from backend.library.engine_contract import EngineError, Intent
from backend.library.index import Library
from backend.library.music_bot import MusicBot
from backend.library.player import Player
from backend.library.proposals import Proposals

# Title, artist, album, genre. Low Tide has more songs than the artist cap of two.
SONGS: list[tuple[str, str, str, str]] = [
    ("Night Bus", "Harbor Static", "Low Tide", "Liquid Drum and Bass"),
    ("Intro", "Harbor Static", "Low Tide", "Liquid Drum and Bass"),
    ("Undertow", "Harbor Static", "Low Tide", "Drum and Bass"),
    ("Shoreline", "Harbor Static", "Low Tide", "Drum and Bass"),
    ("Midnight Mix", "Harbor Static", "Midnight Mixes", "Liquid Drum and Bass"),
    ("Ninety Six", "Velvet Delta", "Corner Store", "Rap/Hip Hop"),
    ("Breakline", "Velvet Delta", "Corner Store", "Hip-Hop"),
    ("Episode 112", "The Long Hour", "The Long Hour", "Podcast"),
    ("Slow Engine", "The Blues Engine", "Low Tide", "Hard Rock"),
]


def search(**filters: object) -> Intent:
    return parse_intent({"contract_version": 7, "action": "search", "filters": filters})


class AlbumAndGenreFilterTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        root = Path(self.tmp.name)
        music = root / "music"
        music.mkdir()
        self.store = Store(root / "state.sqlite3")
        self.player = Player(self.store, [music])
        library = Library(self.store, [music], asyncio.Event())
        for index, (title, artist, album, genre) in enumerate(SONGS):
            path = music / f"{index}.wav"
            write_wav(path)
            tag(path, title=title, artist=artist, album=album, year=2000, genres=[genre])
        library.scan()
        self.ids = {str(t["title"]): str(t["id"]) for t in self.player.view().tracks}
        self.selector = Selector(self.store, self.player, new_seed=lambda: 0)
        self.engine = Engine(self.selector)
        self.client = httpx.AsyncClient(
            transport=httpx.MockTransport(lambda request: httpx.Response(500))
        )

    async def asyncTearDown(self) -> None:
        await self.client.aclose()
        self.store.close()
        self.tmp.cleanup()

    def titles(self, query: Intent) -> set[str]:
        ids = self.engine.run(query)["ids"]
        assert isinstance(ids, list)
        by_id = {sid: title for title, sid in self.ids.items()}
        return {by_id[str(sid)] for sid in ids}

    def test_an_album_matches_by_name_ignoring_case_spacing_and_punctuation(self) -> None:
        found = self.titles(search(albums=["  low-tide "]))
        self.assertEqual(found, {"Night Bus", "Intro", "Undertow", "Shoreline", "Slow Engine"})

    def test_an_album_plus_an_artist_is_that_artists_album(self) -> None:
        found = self.titles(search(albums=["Low Tide"], artists=["Harbor Static"]))
        self.assertEqual(found, {"Night Bus", "Intro", "Undertow", "Shoreline"})

    def test_an_album_search_is_not_cut_to_two_songs_by_one_artist(self) -> None:
        # Without the album, a library search lets an artist fill two places.
        everything = self.titles(search())
        self.assertLessEqual(len(everything & {"Night Bus", "Intro", "Undertow", "Shoreline"}), 2)
        self.assertEqual(len(self.titles(search(albums=["Low Tide"]))), 5)

    def test_leaving_a_genre_out_reads_names_the_way_genres_does(self) -> None:
        # "hip hop" finds both spellings of the tag, so leaving it out drops both.
        asked = self.titles(search(genres=["hip hop"]))
        self.assertEqual(asked, {"Ninety Six", "Breakline"})
        left = self.titles(search(exclude_genres=["hip hop"], limit=20))
        self.assertFalse(left & asked)
        self.assertIn("Episode 112", left)

    def test_leaving_a_genre_out_combines_with_other_filters(self) -> None:
        found = self.titles(
            search(artists=["Harbor Static"], exclude_genres=["liquid drum and bass"])
        )
        self.assertEqual(found, {"Undertow", "Shoreline"})
        self.assertNotIn("Episode 112", self.titles(search(exclude_genres=["podcast"], limit=20)))

    def test_a_name_both_asked_for_and_left_out_is_refused(self) -> None:
        for filters, field in (
            ({"genres": ["Rock"], "exclude_genres": ["rock"]}, "genre"),
            ({"artists": ["Harbor Static"], "exclude_artists": ["harbor static"]}, "artist"),
        ):
            with self.subTest(field=field), self.assertRaises(EngineError) as caught:
                self.engine.run(search(**filters))
            self.assertEqual(caught.exception.code, "invalid_intent")
            self.assertIn(field, caught.exception.fields[0].message)

    def test_the_new_filters_need_version_seven(self) -> None:
        for filters in ({"albums": ["Low Tide"]}, {"exclude_genres": ["podcast"]}):
            body = {"contract_version": 6, "action": "search", "filters": filters}
            with self.subTest(filters=filters), self.assertRaises(EngineError) as caught:
                self.engine.run(parse_intent(body))
            self.assertEqual(caught.exception.code, "unknown_field")
        # Left empty, an older intent may name the keys and runs as before.
        empty: dict[str, object] = {"albums": [], "exclude_genres": []}
        old = parse_intent({"contract_version": 6, "action": "search", "filters": empty})
        self.assertEqual(len(self.titles(old)), len(self.titles(search())))

    def test_an_intent_without_the_keys_still_loads(self) -> None:
        # A proposal stored before version 7 has neither key.
        stored = Intent.model_validate(
            {"contract_version": 6, "action": "search", "filters": {"genres": ["rock"]}}
        )
        self.assertEqual((stored.filters.albums, stored.filters.exclude_genres), ([], []))

    def test_the_album_joins_the_snapshot_only_when_it_is_filtered(self) -> None:
        def digest(query: Intent) -> object:
            snapshot = self.engine.run(query)["snapshot"]
            assert isinstance(snapshot, dict)
            return snapshot["catalogue"]["digest"]

        plain = digest(search())
        self.assertEqual(plain, digest(search(genres=["podcast"])))
        self.assertNotEqual(plain, digest(search(albums=["The Long Hour"])))

    def test_a_commit_rechecks_the_album_only_when_it_is_filtered(self) -> None:
        proposals = Proposals(self.selector)
        view = self.player.view()
        sid = self.ids["Night Bus"]
        on_album = proposals._checks(search(albums=["Low Tide"]), [sid], view)
        self.assertEqual(on_album[f"songs.{sid}.album"], "Low Tide")
        self.assertNotIn(f"songs.{sid}.album", proposals._checks(search(), [sid], view))

    def test_the_model_sees_each_songs_album(self) -> None:
        bot = MusicBot(self.selector, self.client)
        shown = bot._song_context(self.player.view(), [self.ids["Night Bus"]])
        self.assertEqual(shown[0]["album"], "Low Tide")
        self.assertEqual(list(shown[0]), ["id", "title", "artist", "album", "genre", "year"])


if __name__ == "__main__":
    unittest.main()

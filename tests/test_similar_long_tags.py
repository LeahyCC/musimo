"""Tag similarity from a reference song whose tags do not fit the chat's plan.

With no sound profile, "more like this" searches by the reference song's saved genres, or by
its artist when it has none. A saved tag has no length limit and a plan does.
"""

import asyncio
import tempfile
import unittest
from pathlib import Path

import httpx
from fastapi import FastAPI
from test_player import tag, write_wav

from backend.api.music_bot_api import install_music_bot_routes
from backend.core.store import Store
from backend.library.bot_plan import SearchPlan
from backend.library.bot_select import Selector
from backend.library.engine_contract import CONTRACT_VERSION
from backend.library.index import Library
from backend.library.music_bot import MusicBot
from backend.library.player import Player

# The longest name a plan takes is 120 characters, and it takes ten of them.
AT_LIMIT = "g" * 120
LONG_GENRE = "Progressive " * 12 + "Rock"
LONG_ARTIST = "The Very Long Ensemble " * 6
MANY = [f"Style {number}" for number in range(11)]

# Title, artist, genres.
SONGS: list[tuple[str, str, list[str]]] = [
    ("Long Seed", "Harbor", [LONG_GENRE]),
    ("Long Match", "Orchard", [LONG_GENRE]),
    # The long tag cut to 120 characters. Matching on a cut tag would pick this one.
    ("Long Near", "Meadow", [LONG_GENRE[:120].strip()]),
    ("Many Seed", "Quarry", MANY),
    ("Many Last", "Ridge", [MANY[-1]]),
    ("Mixed Seed", "Fjord", ["Dub", LONG_GENRE]),
    ("Mixed Match", "Delta", ["Dub"]),
    ("Limit Seed", "Cove", [AT_LIMIT, *MANY[:9]]),
    ("Limit Match", "Bay", [AT_LIMIT]),
    ("Name Seed", LONG_ARTIST, []),
    ("Name One", LONG_ARTIST, []),
    ("Name Two", LONG_ARTIST, []),
    ("Name Three", LONG_ARTIST, []),
]


class SimilarByLongTagTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        root = Path(self.tmp.name)
        music = root / "music"
        music.mkdir()
        self.store = Store(root / "state.sqlite3")
        self.player = Player(self.store, [music])
        for index, (title, artist, genres) in enumerate(SONGS):
            path = music / f"{index}.wav"
            write_wav(path)
            tag(path, title=title, artist=artist, album="Fixture", genres=genres)
        Library(self.store, [music], asyncio.Event()).scan()
        self.ids = {str(t["title"]): str(t["id"]) for t in self.player.view().tracks}
        self.http = httpx.AsyncClient(transport=httpx.MockTransport(lambda _: httpx.Response(500)))
        bot = MusicBot(Selector(self.store, self.player), self.http)
        app = FastAPI()
        install_music_bot_routes(app, lambda: bot)
        self.client = httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://test"
        )

    async def asyncTearDown(self) -> None:
        await self.client.aclose()
        await self.http.aclose()
        self.store.close()
        self.tmp.cleanup()

    async def similar(self, seed: str) -> dict[str, object]:
        reply = await self.client.post(
            "/api/music-bot/intent",
            json={
                "contract_version": CONTRACT_VERSION,
                "action": "search",
                "filters": {"similar_to_current": True},
                "context": {"reference_id": self.ids[seed]},
            },
        )
        self.assertEqual(reply.status_code, 200, reply.text)
        body: dict[str, object] = reply.json()
        return body

    async def recheck(self, plan: object, title: str, seed: str) -> int:
        reply = await self.client.post(
            "/api/music-bot/validate",
            json={"ids": [self.ids[title]], "plan": plan, "reference_id": self.ids[seed]},
        )
        return reply.status_code

    def titles(self, result: dict[str, object]) -> set[str]:
        ids = result["ids"]
        assert isinstance(ids, list)
        return {title for title, sid in self.ids.items() if sid in ids}

    async def test_tags_a_plan_cannot_carry_still_pick_and_recheck_the_songs(self) -> None:
        # Seed, the songs like it, and one song that is not.
        cases = [
            ("Long Seed", {"Long Match"}, "Long Near"),
            ("Many Seed", {"Many Last"}, "Long Match"),
            ("Mixed Seed", {"Mixed Match", "Long Seed", "Long Match"}, "Long Near"),
        ]
        for seed, alike, other in cases:
            with self.subTest(seed=seed):
                result = await self.similar(seed)
                found = self.titles(result)
                self.assertLessEqual(alike, found)
                self.assertNotIn(other, found)
                self.assertNotIn(seed, found)
                plan = result["plan"]
                # Accepted when the browser sends it back, as `previous` or to be rechecked.
                query = SearchPlan.model_validate(plan)
                # None of the tags, since part of them would recheck by another rule.
                self.assertEqual((query.genres, query.artists), ([], []))
                for title in alike:
                    self.assertEqual(await self.recheck(plan, title, seed), 200, title)
                self.assertEqual(await self.recheck(plan, other, seed), 409)

    async def test_a_long_artist_name_still_picks_every_song_by_that_artist(self) -> None:
        result = await self.similar("Name Seed")
        # More than the artist cap: the artist searched for counts as named.
        self.assertEqual(self.titles(result), {"Name One", "Name Two", "Name Three"})
        plan = result["plan"]
        self.assertEqual(SearchPlan.model_validate(plan).artists, [])
        self.assertEqual(await self.recheck(plan, "Name One", "Name Seed"), 200)
        self.assertEqual(await self.recheck(plan, "Long Match", "Name Seed"), 409)

    async def test_the_result_can_be_stored_as_a_proposal(self) -> None:
        # What the chat page does with an answer: the same intent through the proposal route.
        result = await self.similar("Long Seed")
        reply = await self.client.post("/api/music-bot/proposals", json=result["intent"])
        self.assertEqual(reply.status_code, 200, reply.text)
        self.assertEqual(reply.json()["proposal"]["ids"], result["ids"])

    async def test_tags_at_the_limits_are_still_in_the_plan(self) -> None:
        result = await self.similar("Limit Seed")
        self.assertIn("Limit Match", self.titles(result))
        plan = result["plan"]
        self.assertEqual(SearchPlan.model_validate(plan).genres, [AT_LIMIT, *MANY[:9]])
        self.assertEqual(await self.recheck(plan, "Limit Match", "Limit Seed"), 200)

    async def test_a_plan_without_tags_needs_its_reference_to_be_rechecked(self) -> None:
        result = await self.similar("Long Seed")
        reply = await self.client.post(
            "/api/music-bot/validate",
            json={"ids": [self.ids["Long Match"]], "plan": result["plan"]},
        )
        self.assertEqual(reply.status_code, 409)

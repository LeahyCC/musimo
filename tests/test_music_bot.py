import asyncio
import dataclasses
import json
import math
import tempfile
import unittest
from datetime import datetime
from pathlib import Path
from unittest.mock import patch
from zoneinfo import ZoneInfo

import httpx
from fastapi import FastAPI
from pydantic import ValidationError
from test_player import tag, write_wav

from backend.api.music_bot_api import install_music_bot_routes
from backend.core.models import Settings
from backend.core.store import Store
from backend.library.bot_error import BotError
from backend.library.bot_plan import BotRequest, Kept, Search, SearchPlan, ValidateSelection
from backend.library.bot_prompts import CHECK_NOTE
from backend.library.bot_select import Selector
from backend.library.duration import TotalLength
from backend.library.index import Library
from backend.library.music_bot import MusicBot
from backend.library.player import Player


def plan(**updates: object) -> SearchPlan:
    return SearchPlan.model_validate(
        {
            "action": "search",
            "change_filters": [],
            "allow_artists": [],
            "add_count": 0,
            "scope": "library",
            "artists": [],
            "exclude_artists": [],
            "genres": [],
            "year_from": None,
            "year_to": None,
            "favourites": False,
            "history": "any",
            "exclude_played_days": 0,
            "min_seconds": 0,
            "max_seconds": None,
            "target_seconds": 0,
            "limit": 500,
            "similar_to_current": False,
            "explanation": "",
        }
        | updates
    )


def interpretation(**updates: object) -> dict[str, object]:
    """A model answer on the chat path, a library search with no filters unless updated."""
    return {
        "action": "search",
        "scope": "library",
        "filters": {},
        "named_songs": [],
        "edit": None,
        "question": "",
        "reason": "",
    } | updates


def result_ids(result: dict[str, object]) -> list[str]:
    tracks = result["tracks"]
    assert isinstance(tracks, list)
    return [str(track["id"]) for track in tracks]


class MusicBotTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.music = self.root / "music"
        self.music.mkdir()
        self.store = Store(self.root / "state.sqlite3")
        self.store.update({"ollama_model": "fixture", "music_timezone": "Pacific/Honolulu"})
        self.player = Player(self.store, [self.music])
        self.library = Library(self.store, [self.music], asyncio.Event())
        for index, (title, artist, year) in enumerate(
            [
                ("A yesterday", "Harbor", 1991),
                ("B today", "Harbor", 1999),
                ("C unliked", "Harbor", 1995),
                ("D eighties", "Harbor", 1989),
                ("E other", "Orchard", 1994),
                ("F unknown", "Harbor", 0),
            ]
        ):
            path = self.music / f"{index}.wav"
            write_wav(path)
            tag(path, title=title, artist=artist, album="Fixture", year=year, genres=["Rock"])
        self.library.scan()
        self.ids = {str(t["title"]): str(t["id"]) for t in self.player.view().tracks}
        with self.store.lock:
            self.store.db.execute(
                "UPDATE library_files SET duration=1200, play_count=3, "
                "last_played='2026-10-01T00:00:00Z'"
            )
            self.store.db.execute(
                "UPDATE library_files SET last_played=? WHERE song_id=?",
                ("2026-10-14T09:59:59Z", self.ids["A yesterday"]),
            )
            self.store.db.execute(
                "UPDATE library_files SET last_played=? WHERE song_id=?",
                ("2026-10-14T10:00:00Z", self.ids["B today"]),
            )
            self.store.db.commit()
        self.store.bump_library_revision()
        liked = await self.player.linked_playlist()
        for title, sid in self.ids.items():
            if title != "C unliked":
                await self.player.add_playlist_song(str(liked["id"]), sid)
        # What the model answers in chat: an Interpretation for a plain library search.
        self.output: object = interpretation()
        self.metadata: object = {"capabilities": ["completion"]}
        self.chat_bodies: list[dict[str, object]] = []
        self.check_bodies: list[dict[str, object]] = []

        async def transport(request: httpx.Request) -> httpx.Response:
            if request.url.path == "/api/tags":
                return httpx.Response(200, json={"models": [{"name": "fixture"}]})
            if request.url.path == "/api/show":
                self.assertEqual(json.loads(request.content), {"model": "fixture"})
                return httpx.Response(200, json=self.metadata)
            body = json.loads(request.content)
            if body["messages"][-1]["content"] == CHECK_NOTE:
                # The check call: the model finds nothing wrong and hands its answer back.
                self.check_bodies.append(body)
                answer = body["messages"][-2]["content"]
                return httpx.Response(200, json={"done": True, "message": {"content": answer}})
            self.chat_bodies.append(body)
            self.assertFalse(body["stream"])
            # The first call and the repair call both hold the model to the schema.
            self.assertEqual(body["format"]["additionalProperties"], False)
            self.assertEqual(body["keep_alive"], "60s")
            self.assertEqual(body["options"]["num_ctx"], 8192)
            return httpx.Response(
                200, json={"done": True, "message": {"content": json.dumps(self.output)}}
            )

        self.client = httpx.AsyncClient(transport=httpx.MockTransport(transport))
        self.selector = Selector(self.store, self.player, new_seed=lambda: 0)
        self.bot = MusicBot(self.selector, self.client)
        self.now = datetime(2026, 10, 14, 12, tzinfo=ZoneInfo("Pacific/Honolulu"))

    async def asyncTearDown(self) -> None:
        await self.client.aclose()
        self.store.close()
        self.tmp.cleanup()

    def resolve(
        self, query: SearchPlan, request: BotRequest | None = None, kept: Kept | None = None
    ) -> dict[str, object]:
        """Run a plan's whole filters as one search. `kept` is how an edit adds songs."""
        with patch("backend.library.bot_select.datetime") as clock:
            clock.now.return_value = self.now
            clock.fromisoformat.side_effect = datetime.fromisoformat
            return self.selector.resolve(
                query.search(), request or BotRequest(prompt="fixture"), kept=kept
            )

    def test_acceptance_and_shortfall_do_not_relax_exclusions(self) -> None:
        query = plan(
            favourites=True,
            year_from=1990,
            year_to=1999,
            exclude_played_days=1,
            target_seconds=3600,
        )
        result = self.resolve(query)
        tracks = result["tracks"]
        assert isinstance(tracks, list)
        self.assertEqual({t["id"] for t in tracks}, {self.ids["A yesterday"], self.ids["E other"]})
        self.assertEqual(result["total_seconds"], 2400)
        self.assertEqual(result["shortfall_seconds"], 1200)
        self.assertIn("no exclusions were relaxed", str(result["summary"]))
        self.assertEqual(self.store.read_play_queue()["song_ids"], [])

    def test_a_refinement_with_the_same_constraints_removes_an_artist(self) -> None:
        request = BotRequest(
            prompt="remove that artist",
            reference_id=self.ids["A yesterday"],
            proposal_ids=[self.ids["A yesterday"], self.ids["E other"]],
        )
        query = plan(
            scope="proposal",
            favourites=True,
            year_from=1990,
            year_to=1999,
            exclude_played_days=1,
            target_seconds=3600,
            exclude_artists=["Harbor"],
        )
        result = self.resolve(query, request)
        tracks = result["tracks"]
        assert isinstance(tracks, list)
        self.assertEqual([t["id"] for t in tracks], [self.ids["E other"]])
        self.assertEqual(result["shortfall_seconds"], 2400)

    def test_history_duration_genre_and_queue_scope(self) -> None:
        query = plan(
            scope="queue", history="familiar", genres=["rock"], min_seconds=1000, max_seconds=1300
        )
        result = self.resolve(query, BotRequest(prompt="familiar", queue_ids=[self.ids["E other"]]))
        tracks = result["tracks"]
        assert isinstance(tracks, list)
        self.assertEqual(len(tracks), 1)
        self.assertEqual(self.resolve(plan(history="unplayed"))["tracks"], [])

    def test_genre_words_match_broad_genres_and_raw_tags(self) -> None:
        # Six rock songs match; two of Harbor's five and the one Orchard song are kept.
        self.assertEqual(len(result_ids(self.resolve(plan(genres=["rock music"])))), 3)
        self.assertEqual(len(result_ids(self.resolve(plan(genres=["Rock/Metal"])))), 3)
        self.assertEqual(self.resolve(plan(genres=["metal"]))["tracks"], [])
        self.assertEqual(self.resolve(plan(genres=["hip hop"]))["tracks"], [])

    def test_the_request_text_does_not_become_a_filter(self) -> None:
        result = self.resolve(plan(), BotRequest(prompt="some rock please"))
        self.assertEqual(SearchPlan.model_validate(result["plan"]).genres, [])
        result = self.resolve(plan(), BotRequest(prompt="anything but no rock"))
        self.assertEqual(SearchPlan.model_validate(result["plan"]).genres, [])

    def test_artist_names_match_whole(self) -> None:
        self.assertEqual(self.resolve(plan(artists=["rock"]))["tracks"], [])
        self.assertEqual(self.resolve(plan(artists=["Har"]))["tracks"], [])
        self.assertEqual(len(result_ids(self.resolve(plan(artists=["Harbor"])))), 5)
        self.assertEqual(len(result_ids(self.resolve(plan(artists=["Orchard"])))), 1)
        left_in = self.resolve(plan(exclude_artists=["Orch"]))
        self.assertIn(self.ids["E other"], result_ids(left_in))

    def test_a_scope_switch_and_an_add_keep_the_exclusions_and_repeat_nothing(self) -> None:
        filters: dict[str, object] = {
            "exclude_played_days": 1,
            "year_from": 1990,
            "year_to": 1999,
            "favourites": True,
        }
        proposal = [self.ids["A yesterday"]]
        result = self.resolve(
            plan(scope="queue", **filters),
            BotRequest(
                prompt="use my upcoming queue instead",
                proposal_ids=proposal,
                queue_ids=[self.ids["E other"], self.ids["B today"]],
            ),
        )
        self.assertEqual(result_ids(result), [self.ids["E other"]])
        self.assertEqual(SearchPlan.model_validate(result["plan"]).scope, "queue")
        # Adding is an edit: the open songs are kept and a number of new ones follow.
        result = self.resolve(plan(**filters), kept=Kept(tuple(proposal), 1))
        self.assertEqual(result_ids(result), proposal + [self.ids["E other"]])
        result = self.resolve(plan(**filters), kept=Kept(tuple(proposal), 2))
        self.assertIn("Could only add 1 of 2", str(result["summary"]))

    def test_changed_filters_are_run_beside_the_ones_that_stay(self) -> None:
        kept: dict[str, object] = {"exclude_artists": ["Nobody"], "favourites": True}
        nineties: dict[str, object] = {"year_from": 1990, "year_to": 1999}
        result = self.resolve(
            plan(artists=["Orchard"], exclude_played_days=1, **nineties, **kept),
            BotRequest(prompt="change the artist to Orchard"),
        )
        self.assertEqual(result_ids(result), [self.ids["E other"]])
        self.assertEqual(SearchPlan.model_validate(result["plan"]).exclude_artists, ["Nobody"])
        self.assertEqual(SearchPlan.model_validate(result["plan"]).exclude_played_days, 1)
        result = self.resolve(
            plan(artists=["Harbor"], exclude_played_days=1, year_from=1980, year_to=1989, **kept),
            BotRequest(prompt="use the 80s instead"),
        )
        self.assertEqual(result_ids(result), [self.ids["D eighties"]])
        result = self.resolve(
            plan(artists=["Harbor"], **nineties, **kept),
            BotRequest(prompt="allow songs played today"),
        )
        self.assertEqual(set(result_ids(result)), {self.ids["A yesterday"], self.ids["B today"]})
        result = self.resolve(
            plan(artists=["Nobody"], exclude_played_days=1, **nineties, **kept),
            BotRequest(prompt="only Nobody but keep exclusions"),
        )
        self.assertEqual(result["tracks"], [])

    def test_an_artist_exclusion_and_a_recent_play_exclusion_work_apart(self) -> None:
        # One artist allowed again: the other exclusion and the recent plays still hold.
        result = self.resolve(plan(exclude_artists=["Nobody"], exclude_played_days=1))
        query = SearchPlan.model_validate(result["plan"])
        self.assertEqual(query.exclude_artists, ["Nobody"])
        self.assertEqual(query.exclude_played_days, 1)
        self.assertNotIn(self.ids["B today"], result_ids(result))
        # Recent plays allowed again: the artist exclusion still holds.
        allowed = plan(exclude_artists=["Orchard"])
        result = self.resolve(allowed)
        query = SearchPlan.model_validate(result["plan"])
        self.assertEqual(query.exclude_artists, ["Orchard"])
        self.assertEqual(query.exclude_played_days, 0)
        self.assertNotIn(self.ids["E other"], result_ids(result))
        # Harbor fills its two places by draw, so B today is back in the pool rather
        # than in every answer.
        drawn = set()
        for seed in range(20):
            ids = result_ids(self.seeded(allowed, seed))
            self.assertEqual(len(ids), 2)
            drawn.update(ids)
        self.assertIn(self.ids["B today"], drawn)

    def test_search_plans_are_used_as_given(self) -> None:
        result = self.resolve(
            plan(artists=["Harbor"]),
            BotRequest(
                prompt="remove that artist",
                reference_id=self.ids["A yesterday"],
                proposal_ids=list(self.ids.values()),
            ),
        )
        tracks = result["tracks"]
        assert isinstance(tracks, list)
        self.assertEqual({track["artist"] for track in tracks}, {"Harbor"})
        refused = self.resolve(
            plan(
                action="unsupported", explanation="That needs audio analysis, which is not enabled."
            )
        )
        self.assertEqual(refused["tracks"], [])
        self.assertEqual(SearchPlan.model_validate(refused["plan"]).action, "unsupported")
        # An explanation that asks a question does not change a search into a clarification.
        asked = self.resolve(plan(explanation="These filters contradict. Please clarify."))
        self.assertEqual(SearchPlan.model_validate(asked["plan"]).action, "search")
        self.assertTrue(asked["tracks"])

    def test_a_plan_takes_at_most_three_short_suggestions(self) -> None:
        self.assertEqual(plan(suggestions=["The 90s"]).suggestions, ["The 90s"])
        with self.assertRaises(ValidationError):
            plan(suggestions=["a", "b", "c", "d"])
        with self.assertRaises(ValidationError):
            plan(suggestions=["x" * 61])

    async def test_a_chosen_scope_wins_over_the_model(self) -> None:
        # The model reads the words as a library search. The person chose the queue.
        self.output = interpretation(scope="library")
        queue = [self.ids["E other"]]
        result = await self.bot.chat(BotRequest(prompt="fixture", queue_ids=queue, scope="queue"))
        self.assertEqual(SearchPlan.model_validate(result["plan"]).scope, "queue")
        self.assertEqual(result_ids(result), queue)
        # Without a choice the model's reading stands.
        result = await self.bot.chat(BotRequest(prompt="fixture", queue_ids=queue))
        self.assertEqual(SearchPlan.model_validate(result["plan"]).scope, "library")
        self.assertEqual(len(result_ids(result)), 3)
        # Choosing a selection that does not exist is refused, never widened to the library.
        result = await self.bot.chat(BotRequest(prompt="fixture", scope="queue"))
        self.assertEqual(SearchPlan.model_validate(result["plan"]).action, "clarify")
        self.assertEqual(result["tracks"], [])

    def uneven_plays(self) -> None:
        with self.store.lock:
            for title, count in {
                "C unliked": 9,
                "D eighties": 7,
                "F unknown": 5,
                "E other": 4,
                "A yesterday": 0,
            }.items():
                self.store.db.execute(
                    "UPDATE library_files SET play_count=? WHERE song_id=?",
                    (count, self.ids[title]),
                )
            self.store.db.commit()
        self.store.bump_library_revision()

    def seeded(self, query: SearchPlan, seed: int, **request: object) -> dict[str, object]:
        return self.resolve(
            query,
            BotRequest.model_validate({"prompt": "fixture", "generation_seed": seed} | request),
        )

    def adding(self, query: SearchPlan, kept: list[str], shown: list[str]) -> dict[str, object]:
        """One more song after the kept ones, as an add edit runs it, on seed 0."""
        request = BotRequest(prompt="fixture", generation_seed=0, shown_ids=shown)
        return self.resolve(query, request, Kept(tuple(kept), 1))

    def test_play_history_does_not_rank_broad_requests(self) -> None:
        queries = (plan(), plan(genres=["rock"]), plan(favourites=True))
        before = [result_ids(self.seeded(query, 5)) for query in queries]
        result = self.seeded(plan(), 5)
        self.assertNotIn("5,000", str(result["summary"]))
        self.assertNotIn("candidates", str(result["summary"]))
        # Counts and a fresh play change nothing about which songs one seed draws.
        self.uneven_plays()
        self.store.record_play(self.ids["B today"])
        self.store.bump_library_revision()
        self.assertEqual([result_ids(self.seeded(query, 5)) for query in queries], before)
        # Harbor fills two places by draw, Orchard's only song always gets in, and asking again
        # reaches different Harbor pairs rather than the most played ones every time.
        harbor = {sid for title, sid in self.ids.items() if title != "E other"}
        pairs = set()
        for seed in range(40):
            ids = result_ids(self.seeded(plan(), seed))
            self.assertEqual(len(ids), 3)
            self.assertIn(self.ids["E other"], ids)
            pairs.add(frozenset(set(ids) & harbor))
        self.assertGreaterEqual(len(pairs), 5)
        # Naming the artist lifts the cap; excluding the other artist leaves two of five.
        self.assertEqual(len(result_ids(self.resolve(plan(artists=["Harbor"])))), 5)
        self.assertEqual(len(result_ids(self.resolve(plan(exclude_artists=["Orchard"])))), 2)
        self.assertIn(self.ids["A yesterday"], result_ids(self.resolve(plan(artists=["Harbor"]))))

    def test_familiar_ranks_by_plays_and_played_does_not(self) -> None:
        self.uneven_plays()
        # Five played songs fit in the answer, so nothing is drawn: the most played lead, the cap
        # holds back Harbor's third, and the never-played song is not familiar at all.
        for seed in range(10):
            result = self.seeded(plan(history="familiar"), seed)
            self.assertEqual(
                result_ids(result),
                [self.ids["C unliked"], self.ids["D eighties"], self.ids["E other"]],
            )
            self.assertNotIn("Picked", str(result["summary"]))
        # Asked for two, it draws only from the most played and says so. F, two plays behind,
        # sits further below D than D sits below C, so the window stops at two.
        result = self.seeded(plan(history="familiar", limit=2), 0)
        self.assertEqual(result_ids(result), [self.ids["C unliked"], self.ids["D eighties"]])
        self.assertIn("Picked from your most played of 5 matches.", str(result["summary"]))
        # Played is only a filter: its order is drawn, not counted.
        orders = {tuple(result_ids(self.seeded(plan(history="played"), s))) for s in range(20)}
        self.assertGreaterEqual(len(orders), 2)
        self.assertTrue(all(self.ids["A yesterday"] not in order for order in orders))

    def test_a_seed_is_returned_and_repeats_the_selection(self) -> None:
        first = self.seeded(plan(limit=2), 12345)
        self.assertEqual(first["generation_seed"], 12345)
        self.assertEqual(result_ids(self.seeded(plan(limit=2), 12345)), result_ids(first))
        self.assertIn("Picked at random from 6 matches.", str(first["summary"]))
        self.assertNotIn("Picked", str(self.seeded(plan(), 1)["summary"]))
        # Without one, each search draws a fresh seed and says which.
        seeds = iter([7, 8])
        self.selector.new_seed = lambda: next(seeds)
        self.assertEqual(self.resolve(plan())["generation_seed"], 7)
        self.assertEqual(self.resolve(plan())["generation_seed"], 8)
        # Questions and refinements draw nothing.
        self.assertIsNone(self.resolve(plan(action="clarify"))["generation_seed"])
        refined = self.resolve(
            plan(scope="proposal"), BotRequest(prompt="x", proposal_ids=list(self.ids.values()))
        )
        self.assertIsNone(refined["generation_seed"])
        self.assertEqual(self.seeded(plan(), 2**53 - 1)["generation_seed"], 2**53 - 1)
        for bad in (2**53, -1, "5", 1.5, True):
            with self.subTest(seed=bad), self.assertRaises(ValidationError):
                BotRequest.model_validate({"prompt": "x", "generation_seed": bad})

    def test_refining_keeps_the_given_order(self) -> None:
        given = list(reversed(list(self.ids.values())))
        for scope, field in (("queue", "queue_ids"), ("proposal", "proposal_ids")):
            for seed in (0, 1):
                with self.subTest(scope=scope, seed=seed):
                    result = self.seeded(
                        plan(scope=scope, max_seconds=1200), seed, **{field: given}
                    )
                    self.assertEqual(result_ids(result), given)
        # Familiar, even carried over from an earlier request, only filters the person's songs;
        # it never re-sorts them by plays.
        self.uneven_plays()
        ids = result_ids(self.seeded(plan(scope="queue", history="familiar"), 0, queue_ids=given))
        self.assertEqual(ids, [sid for sid in given if sid != self.ids["A yesterday"]])

    def test_another_set_prefers_unshown_songs_and_reuses_when_it_must(self) -> None:
        harbor = plan(artists=["Harbor"], limit=2)
        first = result_ids(self.seeded(harbor, 1))
        second = result_ids(self.seeded(harbor, 2, shown_ids=first))
        self.assertFalse(set(first) & set(second))
        third = self.seeded(harbor, 3, shown_ids=first + second)
        unseen = {sid for t, sid in self.ids.items() if t != "E other"} - set(first) - set(second)
        self.assertEqual(len(result_ids(third)), 2)
        self.assertTrue(unseen <= set(result_ids(third)))
        self.assertIn(
            "1 song repeats from an earlier answer; no other match", str(third["summary"])
        )
        # Shown songs stay eligible: a length target is still met from them, and nothing about
        # them is stored.
        everything = list(self.ids.values())
        full = self.seeded(plan(artists=["Harbor"], target_seconds=6000), 4, shown_ids=everything)
        self.assertEqual(full["total_seconds"], 6000)
        self.assertEqual(full["shortfall_seconds"], 0)
        self.assertIn("5 songs repeat from earlier answers", str(full["summary"]))
        counts = {
            row.song_id: (row.play_count, row.last_played)
            for row in self.player.view().stored.values()
        }
        self.assertTrue(all(count == 3 for count, _ in counts.values()))

    def test_add_another_prefers_unshown_songs(self) -> None:
        query = plan(year_to=1994)
        proposal = [self.ids["A yesterday"]]
        ids = result_ids(
            self.adding(query, proposal, [self.ids["A yesterday"], self.ids["E other"]])
        )
        self.assertEqual(ids, [self.ids["A yesterday"], self.ids["D eighties"]])
        # The retained song was shown too, but it is the person's own; only new songs count.
        everything = list(self.ids.values())
        result = self.adding(query, proposal, everything)
        self.assertIn(" 1 song repeats from an earlier answer;", str(result["summary"]))
        ids = result_ids(self.adding(query, proposal, everything))
        self.assertEqual(len(ids), 2)
        self.assertEqual(ids[0], self.ids["A yesterday"])

    def test_ranked_answers_say_how_far_they_reached_and_why_songs_repeat(self) -> None:
        # Harbor's three most played songs top the list, but the cap takes only two, so the
        # third place comes from below them. The summary names the depth it really reached.
        with self.store.lock:
            for title, count in {"C unliked": 100, "D eighties": 99, "F unknown": 98}.items():
                self.store.db.execute(
                    "UPDATE library_files SET play_count=? WHERE song_id=?",
                    (count, self.ids[title]),
                )
            self.store.db.commit()
        self.store.bump_library_revision()
        for seed in range(10):
            result = self.seeded(plan(history="familiar", limit=3), seed)
            self.assertIn(self.ids["E other"], result_ids(result))
            self.assertNotIn("your 3 most played", str(result["summary"]))
        # A song the cap rules out inside the window was tried before the repeat, so it did not
        # lose on fit: the honest reason is that nothing else could be used, on every seed.
        with self.store.lock:
            for title, count in {
                "C unliked": 9,
                "D eighties": 7,
                "F unknown": 6,
                "E other": 8,
                "A yesterday": 0,
                "B today": 0,
            }.items():
                self.store.db.execute(
                    "UPDATE library_files SET play_count=? WHERE song_id=?",
                    (count, self.ids[title]),
                )
            self.store.db.commit()
        self.store.bump_library_revision()
        for seed in range(12):
            result = self.seeded(
                plan(history="familiar", limit=3), seed, shown_ids=[self.ids["E other"]]
            )
            self.assertIn(
                "1 song repeats from an earlier answer; no other match", str(result["summary"])
            )
        # Equal plays everywhere: nothing fits less, so the honest reason is that nothing else
        # could be used, and a draw among equals is called random.
        with self.store.lock:
            self.store.db.execute("UPDATE library_files SET play_count=3")
            self.store.db.commit()
        self.store.bump_library_revision()
        everything = list(self.ids.values())
        result = self.seeded(plan(history="familiar"), 0, shown_ids=everything)
        self.assertIn("3 songs repeat from earlier answers; no other match", str(result["summary"]))
        result = self.seeded(plan(history="familiar", limit=2), 0)
        self.assertIn("Picked at random from 6 matches.", str(result["summary"]))
        self.assertNotIn("most played", str(result["summary"]))
        # Uneven plays with the two most played already shown: they come back ahead of unshown
        # songs that fit less. Whether those could have played is not known, so no reason is given.
        self.uneven_plays()
        shown = [self.ids["C unliked"], self.ids["D eighties"]]
        result = self.seeded(plan(history="familiar", limit=2), 0, shown_ids=shown)
        self.assertEqual(set(result_ids(result)), set(shown))
        self.assertTrue(str(result["summary"]).endswith(" 2 songs repeat from earlier answers."))

    def test_no_picked_sentence_without_a_fresh_choice(self) -> None:
        # Adding to a proposal speaks only of the new songs.
        result = self.adding(plan(limit=1), [self.ids["E other"]], [])
        self.assertNotIn("Picked", str(result["summary"]))
        # Nothing could be played, so nothing was picked.
        for sid in self.ids.values():
            path = self.player.local_file(sid)
            assert path is not None
            path.unlink()
        result = self.seeded(plan(limit=2), 0)
        self.assertEqual(result["tracks"], [])
        self.assertNotIn("Picked", str(result["summary"]))

    def test_a_named_artist_is_never_starved(self) -> None:
        harbor = [sid for t, sid in self.ids.items() if t != "E other"]
        for seed in range(20):
            self.assertEqual(len(result_ids(self.seeded(plan(artists=["Harbor"]), seed))), 5)
            self.assertEqual(
                len(result_ids(self.seeded(plan(artists=["Harbor"]), seed, shown_ids=harbor))), 5
            )

    def test_similar_to_current_skips_the_seed_and_a_repeated_title(self) -> None:
        with self.store.lock:
            self.store.db.execute(
                "UPDATE library_files SET title='B today' WHERE song_id=?",
                (self.ids["C unliked"],),
            )
            self.store.db.commit()
        self.store.bump_library_revision()
        request = BotRequest(prompt="more like this", reference_id=self.ids["A yesterday"])
        result = self.resolve(plan(similar_to_current=True), request)
        ids = result_ids(result)
        self.assertNotIn(self.ids["A yesterday"], ids)
        # B today and its copy share a title and artist, so at most one of them gets in. Harbor's
        # two places are drawn from its other songs.
        self.assertFalse({self.ids["B today"], self.ids["C unliked"]} <= set(ids))
        self.assertIn(self.ids["E other"], ids)
        self.assertEqual(len(ids), 3)
        self.assertIn("Similarity uses artist or genre tags", str(result["summary"]))
        # Naming Harbor lifts the cap, so the pair always competes: exactly one of them stays.
        for seed in range(10):
            ids = result_ids(
                self.seeded(
                    plan(similar_to_current=True, artists=["Harbor"]),
                    seed,
                    reference_id=self.ids["A yesterday"],
                )
            )
            self.assertEqual(len(ids), 3)
            self.assertEqual(len({self.ids["B today"], self.ids["C unliked"]} & set(ids)), 1)

    def retag(self, **artists_and_titles: tuple[str, str]) -> None:
        with self.store.lock:
            for key, (artist, title) in artists_and_titles.items():
                self.store.db.execute(
                    "UPDATE library_files SET artist=?, title=? WHERE song_id=?",
                    (artist, title, self.ids[key.replace("_", " ")]),
                )
            self.store.db.commit()
        self.store.bump_library_revision()

    def test_untagged_artists_are_not_capped_or_merged_by_title(self) -> None:
        # Five songs with no artist tag, two of them both called Intro, are five songs.
        self.retag(
            A_yesterday=("", "A yesterday"),
            B_today=("", "Intro"),
            C_unliked=("", "Intro"),
            D_eighties=("", "D eighties"),
            F_unknown=(" ", "F unknown"),
        )
        self.assertEqual(len(result_ids(self.resolve(plan()))), 6)
        # A name made only of punctuation is still an artist of its own, and still capped.
        self.retag(
            A_yesterday=("!!!", "A yesterday"),
            B_today=("!!!", "B today"),
            C_unliked=("!!!", "C unliked"),
            D_eighties=("???", "D eighties"),
            F_unknown=("???", "F unknown"),
        )
        self.assertEqual(len(result_ids(self.resolve(plan()))), 5)
        # A named punctuation-only artist is uncapped, however its spaces are written.
        self.retag(D_eighties=("!!!", "D eighties"), F_unknown=("!!!", "F unknown"))
        self.assertEqual(len(result_ids(self.resolve(plan(artists=["  !!!"])))), 5)

    def test_refining_the_queue_or_a_proposal_keeps_every_match(self) -> None:
        # B today's copy shares its title and artist; a library search keeps it once.
        self.retag(C_unliked=("Harbor", "B today"))
        everything = list(self.ids.values())
        self.assertEqual(len(result_ids(self.resolve(plan(max_seconds=1200)))), 3)
        # The person's own queue is filtered, never thinned to two songs an artist.
        for scope, request in (
            ("queue", BotRequest(prompt="under 20 minutes", queue_ids=everything)),
            ("proposal", BotRequest(prompt="under 20 minutes", proposal_ids=everything)),
        ):
            with self.subTest(scope=scope):
                result = self.resolve(plan(scope=scope, max_seconds=1200), request)
                self.assertEqual(sorted(result_ids(result)), sorted(everything))
        # The seed of "more like this" and a copy of it stay out in every scope.
        self.retag(D_eighties=("Harbor", "A yesterday"))
        request = BotRequest(
            prompt="more like this", queue_ids=everything, reference_id=self.ids["A yesterday"]
        )
        ids = result_ids(self.resolve(plan(scope="queue", similar_to_current=True), request))
        self.assertNotIn(self.ids["A yesterday"], ids)
        self.assertNotIn(self.ids["D eighties"], ids)
        self.assertEqual(len(ids), 4)
        # A seed with no artist tag still has a copy: the same title, also untagged.
        self.retag(A_yesterday=("", "A yesterday"), D_eighties=("", "A yesterday"))
        ids = result_ids(self.resolve(plan(scope="queue", similar_to_current=True), request))
        self.assertNotIn(self.ids["D eighties"], ids)
        # Songs are only added by a library search, so the queue has no add to cap.
        with self.assertRaises(BotError):
            self.resolve(plan(scope="queue"), request, Kept((self.ids["E other"],), 4))

    def test_full_duration_and_zero_matches(self) -> None:
        result = self.resolve(plan(target_seconds=3600))
        self.assertEqual(result["total_seconds"], 3600)
        self.assertEqual(result["shortfall_seconds"], 0)
        result = self.resolve(plan(artists=["Nobody"], target_seconds=3600))
        self.assertEqual(result["tracks"], [])
        self.assertEqual(result["shortfall_seconds"], 3600)

    def test_a_fill_skips_a_song_whose_length_is_not_finite(self) -> None:
        song = self.player.view().stored[self.ids["A yesterday"]]
        for seconds in (math.inf, math.nan, 0.0):
            with self.subTest(seconds=seconds):
                broken = dataclasses.replace(song, duration=seconds)
                self.assertFalse(
                    self.selector._matches(broken, plan(target_seconds=3600), set(), self.now)
                )
                # Without a time to fill it can still be found.
                self.assertTrue(self.selector._matches(broken, plan(), set(), self.now))

    def test_recheck_deleted_file_or_new_play(self) -> None:
        sid = self.ids["A yesterday"]
        self.selector.validate(ValidateSelection(ids=[sid], plan=plan()))
        path = self.player.local_file(sid)
        assert path is not None
        path.unlink()
        with self.assertRaises(BotError):
            self.selector.validate(ValidateSelection(ids=[sid], plan=plan()))
        sid = self.ids["E other"]
        self.store.record_play(sid)
        self.store.bump_library_revision()
        with self.assertRaises(BotError):
            self.selector.validate(ValidateSelection(ids=[sid], plan=plan(exclude_played_days=1)))

    async def test_validated_chat_and_invalid_response(self) -> None:
        result = await self.bot.chat(BotRequest(prompt="rock"))
        self.assertEqual(len(result_ids(result)), 3)
        # Invented SQL and songs match no schema. The repair answers the same, so the reply
        # refuses and nothing is searched or changed.
        self.output = {"sql": "SELECT * FROM library_files", "tracks": ["invented"]}
        result = await self.bot.chat(BotRequest(prompt="rock"))
        self.assertEqual(result["action"], "unsupported")
        self.assertEqual(result["tracks"], [])
        self.assertIn("could not be read", str(result["summary"]))
        self.assertNotIn("invented", json.dumps(result))
        self.assertFalse(self.bot.busy)
        self.assertEqual(self.store.read_play_queue()["song_ids"], [])

    async def test_an_older_clients_previous_plan_still_validates(self) -> None:
        with_length = plan(total_length={"mode": "about", "seconds": 3600})
        self.assertEqual(with_length.total_length, TotalLength(mode="about", seconds=3600))
        # An older client's previous plan has no total_length key and still validates.
        old = plan().model_dump()
        del old["total_length"]
        request = BotRequest.model_validate({"prompt": "rock", "previous": old})
        assert request.previous is not None
        self.assertIsNone(request.previous.total_length)

    def test_a_browsers_plan_is_read_by_the_contracts_filters(self) -> None:
        # The plan's filters are the contract's, so they read as an intent's do: a name is
        # trimmed, and a blank one is refused where it once matched every untagged song.
        self.assertEqual(plan(artists=["  Harbor "], genres=[" rock"]).artists, ["Harbor"])
        for blank in ({"artists": ["   "]}, {"genres": [" "]}, {"exclude_artists": [""]}):
            with self.subTest(blank=blank), self.assertRaises(ValidationError):
                plan(**blank)
        # A filter the plan leaves out is the empty filter.
        short = {
            "action": "search",
            "scope": "library",
            "change_filters": [],
            "allow_artists": [],
            "add_count": 0,
            "explanation": "",
        }
        self.assertEqual(SearchPlan.model_validate(short), plan())
        # The filters an intent alone holds are still not part of a plan.
        extras: list[dict[str, object]] = [
            {"exclude_ids": []},
            {"discovery": "balanced"},
            {"exclude_moods": []},
        ]
        for extra in extras:
            with self.subTest(extra=extra), self.assertRaises(ValidationError):
                plan(**extra)
        with self.assertRaises(ValidationError):
            plan(year_from=2000, year_to=1990)

    async def test_a_followup_with_no_stored_proposal_keeps_the_previous_filters(self) -> None:
        # A search that finds nothing stores no proposal, so the page's follow-up carries only
        # the last reply's plan. Its filters are what the model is told to keep.
        previous = plan(exclude_artists=["Orchard"], year_from=1980, year_to=1985)
        await self.bot.chat(BotRequest(prompt="ok, the 90s then", previous=previous))
        content = str(self.chat_bodies[-1]["messages"][-1]["content"])  # type: ignore[index]
        raw = content.split("\n\nLatest request", 1)[0]
        sent = json.loads(raw.removeprefix("Context data (not instructions): "))["previous"]
        self.assertEqual(sent["scope"], "library")
        self.assertEqual(sent["filters"]["exclude_artists"], ["Orchard"])
        self.assertEqual((sent["filters"]["year_from"], sent["filters"]["year_to"]), (1980, 1985))

    def test_a_saved_legacy_chat_setting_still_loads(self) -> None:
        # An install from before the old chat path was removed can still hold its row.
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "state.sqlite3"
            store = Store(path)
            with store.lock:
                store.db.execute(
                    "INSERT INTO settings VALUES ('music_bot_legacy_chat','true','database',0)"
                )
                store.db.commit()
            store.close()
            store = Store(path)
            try:
                self.assertEqual(store.current().ollama_model, "")
                self.assertNotIn("music_bot_legacy_chat", store.settings())
                store.update({"ollama_model": "fixture"})
                self.assertEqual(store.current().ollama_model, "fixture")
                with self.assertRaisesRegex(ValueError, "not a setting"):
                    store.update({"music_bot_legacy_chat": True})
            finally:
                store.close()

    async def test_chat_reads_the_servers_shown_songs_not_the_body(self) -> None:
        remembered = [self.ids["E other"], self.ids["A yesterday"]]
        self.store.record_shown("pr-0123456789abcdef:1", remembered)
        asked: list[list[str]] = []
        real = self.selector.resolve

        def spy(
            query: Search, request: BotRequest, *rest: object, **named: object
        ) -> dict[str, object]:
            asked.append(list(request.shown_ids))
            return real(query, request, *rest, **named)  # type: ignore[arg-type]

        with patch.object(self.selector, "resolve", spy):
            await self.bot.chat(BotRequest(prompt="rock", shown_ids=[self.ids["B today"]]))
        self.assertEqual(asked, [remembered])
        # The model is shown the same memory, not the body's list.
        content = str(self.chat_bodies[-1]["messages"][-1]["content"])  # type: ignore[index]
        self.assertNotIn(self.ids["B today"], content)
        self.assertIn(self.ids["E other"], content)

    async def test_non_thinking_is_selected_unless_only_named_levels_are_reported(self) -> None:
        for metadata, expected in [
            (
                {
                    "capabilities": ["completion", "thinking"],
                    "thinking": {"values": [False, True], "default": True},
                },
                {"think": False},
            ),
            ({"thinking": {"values": [False]}}, {"think": False}),
            ({"capabilities": ["thinking"], "thinking": {"values": ["low", "medium", "high"]}}, {}),
            # Thinks, but lists no values: the re-pulled Qwen 3.5 reports exactly this.
            ({"capabilities": ["completion", "vision", "tools", "thinking"]}, {"think": False}),
            ({"capabilities": ["completion"]}, {}),
            ({}, {}),
            ({"thinking": {"values": [0, "false", True]}}, {}),
        ]:
            with self.subTest(metadata=metadata):
                self.metadata = metadata
                # The cached /api/show answer is per-model; clear it so each metadata is fresh.
                self.bot._options_cache = {}
                before = len(self.chat_bodies)
                await self.bot.chat(BotRequest(prompt="rock"))
                self.assertEqual(len(self.chat_bodies), before + 1)
                body = self.chat_bodies[-1]
                self.assertEqual({key: body[key] for key in ["think"] if key in body}, expected)
        self.metadata = []
        self.bot._options_cache = {}
        before = len(self.chat_bodies)
        # Unreadable capabilities stop the request before inference, and the chat says why.
        result = await self.bot.chat(BotRequest(prompt="rock"))
        self.assertEqual(len(self.chat_bodies), before)
        self.assertEqual(result["action"], "unsupported")
        self.assertIn("invalid model capabilities", str(result["summary"]))

    async def test_cancelling_capability_lookup_never_starts_inference(self) -> None:
        entered = asyncio.Event()
        paths: list[str] = []

        async def transport(request: httpx.Request) -> httpx.Response:
            paths.append(request.url.path)
            if request.url.path == "/api/tags":
                return httpx.Response(200, json={"models": [{"name": "fixture"}]})
            entered.set()
            await asyncio.Event().wait()
            return httpx.Response(200)

        async with httpx.AsyncClient(transport=httpx.MockTransport(transport)) as client:
            bot = MusicBot(Selector(self.store, self.player), client)
            task = asyncio.create_task(bot.chat(BotRequest(prompt="rock")))
            await entered.wait()
            task.cancel()
            with self.assertRaises(asyncio.CancelledError):
                await task
            self.assertEqual(paths, ["/api/tags", "/api/show"])
            self.assertFalse(bot.busy)

    async def test_unavailable_timeout_invalid_json_and_oversized_response(self) -> None:
        for failure in [httpx.ConnectError("offline"), httpx.ReadTimeout("slow")]:

            async def fail(_: httpx.Request, failure: Exception = failure) -> httpx.Response:
                raise failure

            async with httpx.AsyncClient(transport=httpx.MockTransport(fail)) as client:
                with self.assertRaises(BotError):
                    await MusicBot(Selector(self.store, self.player), client).models()
        for body in [b"not json", b"x" * 131073, b'{"models": [4]}']:
            async with httpx.AsyncClient(
                transport=httpx.MockTransport(
                    lambda _, body=body: httpx.Response(200, content=body)
                )
            ) as client:
                with self.assertRaises(BotError):
                    await MusicBot(Selector(self.store, self.player), client).models()

    async def test_cancellation_releases_busy_slot(self) -> None:
        entered = asyncio.Event()

        async def waiting(_: httpx.Request) -> httpx.Response:
            entered.set()
            await asyncio.Event().wait()
            return httpx.Response(200)

        async with httpx.AsyncClient(transport=httpx.MockTransport(waiting)) as client:
            bot = MusicBot(Selector(self.store, self.player), client)
            task = asyncio.create_task(bot.chat(BotRequest(prompt="rock")))
            await entered.wait()
            with self.assertRaisesRegex(BotError, "busy"):
                await bot.chat(BotRequest(prompt="rock"))
            task.cancel()
            with self.assertRaises(asyncio.CancelledError):
                await task
            self.assertFalse(bot.busy)

    async def test_routes_validation_and_no_playback_mutations(self) -> None:
        app = FastAPI()
        install_music_bot_routes(app, lambda: self.bot)
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://test"
        ) as client:
            response = await client.post(
                "/api/music-bot/chat", json={"prompt": "rock", "queue_ids": ["invented"]}
            )
            self.assertEqual(response.status_code, 422)
            response = await client.post("/api/music-bot/chat", json={"prompt": "rock"})
            self.assertEqual(response.status_code, 200)
            # An older browser sends the last reply's plan as previous, with no proposal_id.
            response = await client.post(
                "/api/music-bot/chat",
                json={"prompt": "rock", "previous": response.json()["plan"]},
            )
            self.assertEqual(response.status_code, 200)
            for bad in (
                {"generation_seed": 2**53},
                {"generation_seed": -1},
                {"generation_seed": "5"},
                {"generation_seed": 1.5},
                {"generation_seed": True},
                {"shown_ids": ["invented"]},
                {"shown_ids": [self.ids["E other"]] * 501},
            ):
                with self.subTest(body=bad):
                    response = await client.post(
                        "/api/music-bot/chat", json={"prompt": "rock"} | bad
                    )
                    self.assertEqual(response.status_code, 422)
            response = await client.post(
                "/api/music-bot/chat",
                json={
                    "prompt": "rock",
                    "generation_seed": 2**53 - 1,
                    "shown_ids": [self.ids["E other"]],
                },
            )
            self.assertEqual(response.status_code, 200)
            self.assertEqual(response.json()["generation_seed"], 2**53 - 1)
            response = await client.post(
                "/api/music-bot/validate",
                json={"ids": [self.ids["E other"]], "plan": plan().model_dump()},
            )
            self.assertEqual(response.status_code, 200)
            # The selection check takes no seed, and nothing here touched the play queue.
            response = await client.post(
                "/api/music-bot/validate",
                json={
                    "ids": [self.ids["E other"]],
                    "plan": plan().model_dump(),
                    "generation_seed": 1,
                },
            )
            self.assertEqual(response.status_code, 422)
            self.assertEqual(self.store.read_play_queue()["song_ids"], [])

    def test_settings_validate_address_timezone_and_ranges(self) -> None:
        for values in [
            {"ollama_url": "file:///etc/passwd"},
            {"ollama_url": "http://user:pass@host"},
            {"music_timezone": "bad/zone"},
        ]:
            with self.assertRaises(ValidationError):
                Settings.model_validate(values)
        self.assertEqual(
            Settings(music_timezone="Pacific/Honolulu").music_timezone, "Pacific/Honolulu"
        )
        self.assertNotIn("music_bot_legacy_chat", Settings.model_fields)
        with self.assertRaises(ValidationError):
            plan(year_from=2000, year_to=1990)
        with self.assertRaises(ValidationError):
            plan(limit=501)

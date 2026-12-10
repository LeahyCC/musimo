"""The default chat path: Interpretation, one repair, the engine. Nothing is played."""

import asyncio
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import httpx
from test_music_bot import plan
from test_player import tag, write_wav

from backend.core.audio_recipes import SCALAR_RECIPE, Recipe, registered
from backend.core.store import Store
from backend.library.bot_error import BotError
from backend.library.bot_plan import MISSING_REFERENCE_QUESTION, BotRequest
from backend.library.bot_prompts import CHECK_NOTE, interpretation_prompt
from backend.library.bot_select import Selector
from backend.library.engine_contract import CONTRACT_VERSION, Filters, Intent
from backend.library.index import Library
from backend.library.music_bot import MusicBot
from backend.library.player import Player
from backend.library.proposals import Proposals


def songs() -> list[tuple[str, str, str, str, int]]:
    # Titles the card and the dev set ask for, plus one Indie Rock neighbour of Night Bus.
    return [
        ("Rock Bottom", "Ada Vance", "Rock Bottom", "Soul & Funk", 1981),
        ("Night Bus", "Orchard", "Paper Rooms", "Indie Rock", 2008),
        ("Night Bus", "Harbor Static", "Low Tide", "Liquid Drum and Bass", 2019),
        ("Paper Lantern", "Marrow", "Paper Rooms", "Indie Rock", 2009),
    ]


class ChatInterpreterTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.music = self.root / "music"
        self.music.mkdir()
        self.store = Store(self.root / "state.sqlite3")
        self.store.update({"ollama_model": "fixture", "music_timezone": "Pacific/Honolulu"})
        self.player = Player(self.store, [self.music])
        self.library = Library(self.store, [self.music], asyncio.Event())
        for index, (title, artist, album, genre, year) in enumerate(songs()):
            path = self.music / f"{index}.wav"
            write_wav(path)
            tag(path, title=title, artist=artist, album=album, year=year, genres=[genre])
        self.library.scan()
        self.ids = {
            f"{track['title']} {track['artist']}": str(track["id"])
            for track in self.player.view().tracks
        }
        with self.store.lock:
            self.store.db.execute("UPDATE library_files SET duration=200")
            self.store.db.commit()
        self.store.bump_library_revision()
        self.output: object = {
            "action": "search",
            "scope": "library",
            "filters": {"genres": ["Soul & Funk"]},
            "named_songs": [],
            "edit": None,
            "question": "",
            "reason": "",
        }
        self.metadata: object = {"capabilities": ["completion"]}
        self.names = ["fixture"]
        self.outage = ""
        self.paths: list[str] = []
        self.chat_bodies: list[dict[str, object]] = []
        self.check_bodies: list[dict[str, object]] = []
        self.checked: object = None
        self.check_done_reason = "stop"
        self.outputs: list[object] = []
        self.done_reason = "stop"

        async def transport(request: httpx.Request) -> httpx.Response:
            self.paths.append(request.url.path)
            if self.outage == "timeout":
                raise httpx.ReadTimeout("slow")
            if self.outage == "offline":
                raise httpx.ConnectError("offline")
            if request.url.path == "/api/tags":
                return httpx.Response(200, json={"models": [{"name": name} for name in self.names]})
            if request.url.path == "/api/show":
                return httpx.Response(200, json=self.metadata)
            body = json.loads(request.content)
            if body["messages"][-1]["content"] == CHECK_NOTE:
                # The check call. With no `checked` answer set, the model finds nothing wrong
                # and hands its answer back.
                self.check_bodies.append(body)
                if self.checked is None:
                    content = str(body["messages"][-2]["content"])
                elif isinstance(self.checked, str):
                    content = self.checked
                else:
                    content = json.dumps(self.checked)
                return httpx.Response(
                    200,
                    json={
                        "done": True,
                        "done_reason": self.check_done_reason,
                        "message": {"content": content},
                    },
                )
            self.chat_bodies.append(body)
            # `outputs` answers the calls in order. Once it is empty, every call gets `output`.
            answer = self.outputs.pop(0) if self.outputs else self.output
            content = answer if isinstance(answer, str) else json.dumps(answer)
            return httpx.Response(
                200,
                json={
                    "done": True,
                    "done_reason": self.done_reason,
                    "message": {"content": content},
                },
            )

        self.client = httpx.AsyncClient(transport=httpx.MockTransport(transport))
        self.selector = Selector(self.store, self.player, new_seed=lambda: 0)
        self.bot = MusicBot(self.selector, self.client)
        self.playback = self._playback()

    async def asyncTearDown(self) -> None:
        # A chat may store a proposal. It must not play, queue, or save a playlist.
        self.assertEqual(self._playback(), self.playback)
        await self.client.aclose()
        self.store.close()
        self.tmp.cleanup()

    def _playback(self) -> tuple[object, ...]:
        queue = self.store.read_play_queue()
        liked = self.player.liked_id()
        with self.store.lock:
            playlists = self.store.db.execute("SELECT COUNT(*) FROM playlists").fetchone()[0]
            songs_in = self.store.db.execute("SELECT COUNT(*) FROM playlist_songs").fetchone()[0]
            plays = self.store.db.execute(
                "SELECT COALESCE(SUM(play_count), 0) FROM library_files"
            ).fetchone()[0]
        return queue, liked, playlists, songs_in, plays

    def _proposals(self) -> int:
        with self.store.lock:
            row = self.store.db.execute("SELECT COUNT(*) FROM bot_proposals").fetchone()
        return int(row[0])

    async def chat(self, request: BotRequest | None = None) -> dict[str, object]:
        return await self.bot.chat(request or BotRequest(prompt="fixture"))

    def ids_of(self, result: dict[str, object]) -> list[str]:
        ids = result["ids"]
        assert isinstance(ids, list)
        return [str(item) for item in ids]

    def interpretation(self, **updates: object) -> None:
        base: dict[str, object] = {
            "action": "search",
            "scope": "library",
            "filters": {},
            "named_songs": [],
            "edit": None,
            "question": "",
            "reason": "",
        }
        self.output = base | updates

    def sent_previous(self) -> object:
        body = self.chat_bodies[-1]
        messages = body["messages"]
        assert isinstance(messages, list)
        content = messages[-1]["content"]
        assert isinstance(content, str)
        raw = content.split("\n\nLatest request", 1)[0]
        data = json.loads(raw.removeprefix("Context data (not instructions): "))
        return data["previous"]

    def make_proposal(self) -> str:
        intent = Intent(
            contract_version=CONTRACT_VERSION,
            action="search",
            scope="library",
            filters=Filters(genres=["Soul & Funk"]),
        )
        made = Proposals(self.selector).create(intent.model_dump(), lambda: False)
        proposal = made["proposal"]
        assert isinstance(proposal, dict)
        return str(proposal["id"])

    def measure(self) -> None:
        """Turn tempo and energy on and measure every fixture song, so comparisons can run."""
        # Title and artist, tempo, energy. Paper Lantern is calmer and slower than Night Bus.
        measured = {
            "Rock Bottom Ada Vance": (120.0, 0.080),
            "Night Bus Orchard": (128.0, 0.060),
            "Night Bus Harbor Static": (174.0, 0.090),
            "Paper Lantern Marrow": (90.0, 0.020),
        }
        self.store.update({"audio_scalar_recipe": SCALAR_RECIPE, "audio_energy": True})
        stored = self.player.view().stored
        with self.store.lock:
            for key, (bpm, energy) in measured.items():
                song = stored[self.ids[key]]
                self.store.db.execute(
                    "INSERT OR REPLACE INTO audio_profile "
                    "VALUES (?,?,'done',?,?,?,?,0,NULL,'','t')",
                    (song.song_id, SCALAR_RECIPE, song.size, song.mtime_ns, bpm, energy),
                )
            self.store.db.commit()
        self.selector.profiles.generation += 1

    async def test_valid_search_runs_through_the_engine(self) -> None:
        result = await self.chat()
        self.assertEqual(result["status"], "ok")
        self.assertEqual(result["action"], "search")
        self.assertEqual(result["generation_seed"], 0)
        self.assertIn(self.ids["Rock Bottom Ada Vance"], self.ids_of(result))
        self.assertIn("elapsed_ms", result)
        self.assertFalse(result["state_changed"])
        self.assertEqual(self._proposals(), 0)
        options = self.chat_bodies[-1]["options"]
        assert isinstance(options, dict)
        self.assertEqual(options["temperature"], 0)
        self.assertEqual(options["seed"], 42)

    async def test_an_hour_keeps_total_length_on_the_plan_and_the_intent(self) -> None:
        self.interpretation(
            filters={
                "genres": ["Soul & Funk"],
                "total_length": {"mode": "about", "seconds": 3600},
            }
        )
        result = await self.chat()
        intent = result["intent"]
        plan_body = result["plan"]
        assert isinstance(intent, dict) and isinstance(plan_body, dict)
        filters = intent["filters"]
        assert isinstance(filters, dict)
        self.assertEqual(filters["total_length"], {"mode": "about", "seconds": 3600})
        self.assertEqual(plan_body["total_length"], {"mode": "about", "seconds": 3600})
        self.assertIn(self.ids["Rock Bottom Ada Vance"], self.ids_of(result))

    async def test_play_rock_bottom_is_a_preview_of_that_song(self) -> None:
        self.interpretation(named_songs=[{"title": "Rock Bottom"}])
        result = await self.chat()
        self.assertEqual(result["ids"], [self.ids["Rock Bottom Ada Vance"]])
        self.assertEqual(result["scope"], "proposal")
        self.assertFalse(result["state_changed"])
        self.assertEqual(self._proposals(), 0)

    async def test_songs_like_night_bus_use_the_orchard_recording(self) -> None:
        self.interpretation(
            filters={"similar_to_current": True},
            named_songs=[{"title": "Night Bus", "artist": "Orchard"}],
        )
        result = await self.chat()
        self.assertEqual(result["reference_id"], self.ids["Night Bus Orchard"])
        found = self.ids_of(result)
        self.assertIn(self.ids["Paper Lantern Marrow"], found)
        self.assertNotIn(self.ids["Night Bus Orchard"], found)
        self.assertNotIn(self.ids["Rock Bottom Ada Vance"], found)
        self.assertEqual(self._proposals(), 0)

    async def test_more_like_this_with_nothing_playing_asks_for_a_song(self) -> None:
        self.interpretation(filters={"similar_to_current": True})
        result = await self.chat()
        self.assertEqual(result["action"], "clarify")
        self.assertEqual(result["summary"], MISSING_REFERENCE_QUESTION)
        self.assertEqual(result["ids"], [])
        self.assertEqual(self._proposals(), 0)
        self.assertEqual(self._playback(), self.playback)

    async def test_calmer_with_nothing_playing_asks_for_a_song(self) -> None:
        self.measure()
        self.interpretation(filters={"energy_compared": "calmer"})
        result = await self.chat()
        self.assertEqual(result["action"], "clarify")
        self.assertEqual(result["summary"], MISSING_REFERENCE_QUESTION)
        self.assertEqual(result["ids"], [])
        self.assertEqual(self._proposals(), 0)
        self.assertEqual(self._playback(), self.playback)

    async def test_faster_with_nothing_playing_asks_for_a_song(self) -> None:
        self.measure()
        self.interpretation(filters={"tempo_compared": "faster"})
        result = await self.chat()
        self.assertEqual(result["action"], "clarify")
        self.assertEqual(result["summary"], MISSING_REFERENCE_QUESTION)
        self.assertEqual(result["ids"], [])
        self.assertEqual(self._proposals(), 0)
        self.assertEqual(self._playback(), self.playback)

    async def test_calmer_than_a_named_song_uses_it_as_the_reference(self) -> None:
        # The answer to the question above: naming the song must not ask again.
        self.measure()
        self.interpretation(
            filters={"energy_compared": "calmer"},
            named_songs=[{"title": "Night Bus", "artist": "Orchard"}],
        )
        result = await self.chat()
        self.assertEqual(result["action"], "search")
        self.assertEqual(result["reference_id"], self.ids["Night Bus Orchard"])
        found = self.ids_of(result)
        self.assertIn(self.ids["Paper Lantern Marrow"], found)
        self.assertNotIn(self.ids["Night Bus Harbor Static"], found)
        self.assertEqual(self._playback(), self.playback)

    async def test_faster_than_a_named_song_uses_it_as_the_reference(self) -> None:
        self.measure()
        self.interpretation(
            filters={"tempo_compared": "faster"},
            named_songs=[{"title": "Paper Lantern"}],
        )
        result = await self.chat()
        self.assertEqual(result["action"], "search")
        self.assertEqual(result["reference_id"], self.ids["Paper Lantern Marrow"])
        found = self.ids_of(result)
        self.assertIn(self.ids["Night Bus Orchard"], found)
        self.assertNotIn(self.ids["Paper Lantern Marrow"], found)
        self.assertEqual(self._playback(), self.playback)

    async def test_other_engine_refusals_stay_unsupported(self) -> None:
        # Only a missing reference becomes a question. A filter the engine cannot enforce is
        # still refused, even on a comparison.
        text_recipe = Recipe("embed-engine", "embedding", dim=3, text_aligned=True)
        playing = self.ids["Night Bus Orchard"]
        with registered(text_recipe, lambda phrase: [1.0, 0.0, 0.0]):
            self.store.update({"audio_embedding_recipe": text_recipe.id})
            self.interpretation(filters={"similar_to_current": True, "sound": "no vocals"})
            result = await self.chat(BotRequest(prompt="fixture", current_id=playing))
        self.assertEqual(result["action"], "unsupported")
        self.assertIn("vocals", str(result["summary"]).casefold())
        self.assertEqual(result["ids"], [])
        self.assertEqual(self._proposals(), 0)
        self.assertEqual(self._playback(), self.playback)

    async def test_more_like_this_with_a_song_playing_still_searches(self) -> None:
        self.interpretation(filters={"similar_to_current": True})
        playing = self.ids["Night Bus Orchard"]
        result = await self.chat(BotRequest(prompt="fixture", current_id=playing))
        self.assertEqual(result["action"], "search")
        intent = result["intent"]
        assert isinstance(intent, dict)
        self.assertEqual(intent["context"]["current_id"], playing)
        found = self.ids_of(result)
        self.assertIn(self.ids["Paper Lantern Marrow"], found)
        self.assertNotIn(playing, found)

    async def test_two_night_buses_ask_which_one(self) -> None:
        self.interpretation(named_songs=[{"title": "Night Bus"}])
        result = await self.chat()
        self.assertEqual(result["action"], "clarify")
        self.assertIn("Which version", str(result["summary"]))
        self.assertEqual(result["ids"], [])

    async def test_malformed_output_is_repaired_once(self) -> None:
        called: list[str] = []

        async def repair_once(
            messages: list[dict[str, str]], text: str, schema: dict[str, object]
        ) -> str:
            called.append(text)
            return json.dumps(
                {
                    "action": "search",
                    "scope": "library",
                    "filters": {"genres": ["Soul & Funk"]},
                    "named_songs": [],
                    "edit": None,
                    "question": "",
                    "reason": "",
                }
            )

        self.output = "not json"
        with patch.object(self.bot, "_repair", repair_once):
            result = await self.chat()
        self.assertEqual(called, ["not json"])
        self.assertEqual(result["action"], "search")
        self.assertIn(self.ids["Rock Bottom Ada Vance"], self.ids_of(result))

    async def test_schema_wrong_output_is_an_unsupported_reply(self) -> None:
        self.output = {"action": "dance"}
        result = await self.chat()
        self.assertEqual(result["action"], "unsupported")
        self.assertIn("could not be read", str(result["summary"]))
        self.assertEqual(len(self.chat_bodies), 2)
        self.assertEqual(result["ids"], [])

    async def test_truncated_output_is_an_unsupported_reply(self) -> None:
        self.output = '{"action": "search", "scope": "library"'
        result = await self.chat()
        self.assertEqual(result["action"], "unsupported")
        self.assertEqual(result["ids"], [])

    async def test_offline_stays_an_http_error(self) -> None:
        self.outage = "offline"
        with self.assertRaises(BotError) as caught:
            await self.chat()
        self.assertEqual(caught.exception.status, 503)
        self.assertIn("Cannot reach Ollama", caught.exception.detail)
        self.assertEqual(self._proposals(), 0)

    async def test_offline_transport_commands_still_answer(self) -> None:
        self.outage = "offline"
        for prompt, action in (
            ("pause", "pause"),
            ("skip", "skip"),
            ("resume", "resume"),
            ("stop", "pause"),
            ("carry on", "resume"),
            ("Skip this.", "skip"),
        ):
            with self.subTest(prompt=prompt):
                self.paths.clear()
                result = await self.chat(BotRequest(prompt=prompt))
                self.assertEqual(result["status"], "ok")
                self.assertEqual(result["action"], action)
                self.assertEqual(result["ids"], [])
                self.assertFalse(result["state_changed"])
                self.assertNotIn("/api/chat", self.paths)
                self.assertEqual(self.paths, [])
                self.assertEqual(self._playback(), self.playback)
        self.assertEqual(self.chat_bodies, [])
        self.assertEqual(self._proposals(), 0)

    async def test_a_bare_pause_matches_the_model_reply(self) -> None:
        self.interpretation(action="pause")
        from_model = await self.chat()
        self.outage = "offline"
        offline = await self.chat(BotRequest(prompt="pause"))
        from_model.pop("elapsed_ms")
        offline.pop("elapsed_ms")
        self.assertEqual(offline, from_model)

    async def test_offline_longer_transport_wording_stays_an_http_error(self) -> None:
        self.outage = "offline"
        for prompt in ("pause the hip hop", "skip three songs", "stop and play jazz"):
            with self.subTest(prompt=prompt):
                with self.assertRaises(BotError) as caught:
                    await self.chat(BotRequest(prompt=prompt))
                self.assertEqual(caught.exception.status, 503)
                self.assertIn("Cannot reach Ollama", caught.exception.detail)
        self.assertEqual(self._proposals(), 0)

    async def test_timeout_is_a_plain_reply(self) -> None:
        self.outage = "timeout"
        result = await self.chat()
        self.assertEqual(result["action"], "unsupported")
        self.assertIn("timed out", str(result["summary"]))
        self.assertEqual(result["ids"], [])

    async def test_a_failed_trip_is_not_served_from_the_cache(self) -> None:
        await self.chat()
        self.outage = "timeout"
        await self.chat()
        self.outage = ""
        self.paths.clear()
        await self.chat()
        self.assertIn("/api/tags", self.paths)
        self.assertIn("/api/show", self.paths)

    async def test_tags_and_show_are_cached_for_the_next_chat(self) -> None:
        await self.chat()
        self.paths.clear()
        await self.chat()
        # The interpreter call and its check: no new /api/tags or /api/show trip.
        self.assertEqual(self.paths, ["/api/chat", "/api/chat"])

    async def test_no_model_stays_an_http_error(self) -> None:
        self.store.update({"ollama_model": ""})
        with self.assertRaises(BotError) as caught:
            await self.chat()
        self.assertEqual(caught.exception.status, 422)
        self.assertIn("Choose an installed Ollama model first.", caught.exception.detail)

    async def test_a_missing_model_stays_an_http_error(self) -> None:
        self.names = ["other"]
        with self.assertRaises(BotError) as caught:
            await self.chat()
        self.assertEqual(caught.exception.status, 422)
        self.assertIn("no longer installed", caught.exception.detail)

    async def test_the_bot_stays_busy_as_an_http_error(self) -> None:
        self.bot.busy = True
        with self.assertRaises(BotError) as caught:
            await self.chat()
        self.assertEqual(caught.exception.status, 429)

    async def test_invented_song_is_a_clarification(self) -> None:
        self.interpretation(named_songs=[{"title": "Missing Track", "artist": "No One"}])
        result = await self.chat()
        self.assertEqual(result["action"], "clarify")
        self.assertIn("Missing Track", str(result["summary"]))
        self.assertEqual(result["ids"], [])

    async def test_energy_with_the_recipe_off_is_refused(self) -> None:
        self.interpretation(filters={"energy": "high"})
        result = await self.chat()
        self.assertEqual(result["action"], "unsupported")
        self.assertIn("energy", str(result["summary"]))
        self.assertEqual(result["ids"], [])

    async def test_no_vocals_with_an_embedding_is_refused(self) -> None:
        text_recipe = Recipe("embed-engine", "embedding", dim=3, text_aligned=True)
        with registered(text_recipe, lambda phrase: [1.0, 0.0, 0.0]):
            self.store.update({"audio_embedding_recipe": text_recipe.id})
            self.interpretation(filters={"sound": "no vocals"})
            result = await self.chat()
        self.assertEqual(result["action"], "unsupported")
        self.assertIn("vocals", str(result["summary"]).casefold())
        self.assertEqual(result["ids"], [])

    def sent_filter_set(self) -> dict[str, object]:
        """FilterSet's definition from the last schema sent to the model."""
        schema = self.chat_bodies[-1]["format"]
        assert isinstance(schema, dict)
        filter_set = schema["$defs"]["FilterSet"]
        assert isinstance(filter_set, dict)
        return filter_set

    def sent_filter_keys(self) -> set[str]:
        properties = self.sent_filter_set()["properties"]
        assert isinstance(properties, dict)
        return set(properties)

    async def test_the_sent_schema_leaves_out_off_filters_when_no_recipe_is_on(self) -> None:
        await self.chat()
        keys = self.sent_filter_keys()
        for name in ("tempo", "tempo_min", "tempo_max", "tempo_compared", "energy", "sound"):
            self.assertNotIn(name, keys)
        self.assertNotIn("energy_compared", keys)
        self.assertIn("exclude_artists", keys)
        # Every filter left is required, so the model decides each one in the schema's order.
        sent = self.sent_filter_set()
        properties = sent["properties"]
        assert isinstance(properties, dict)
        self.assertEqual(sent["required"], list(properties))
        self.assertNotIn("filters.sound", str(self.chat_bodies[-1]["messages"]))

    async def test_the_sent_schema_offers_tempo_and_energy_with_a_scalar_recipe(self) -> None:
        self.measure()
        await self.chat()
        keys = self.sent_filter_keys()
        self.assertLessEqual({"tempo_min", "tempo_max", "tempo_compared", "energy"}, keys)
        self.assertIn("energy_compared", keys)
        self.assertNotIn("sound", keys)

    async def test_the_sent_schema_offers_sound_with_a_text_recipe(self) -> None:
        text_recipe = Recipe("embed-engine", "embedding", dim=3, text_aligned=True)
        with registered(text_recipe, lambda phrase: [1.0, 0.0, 0.0]):
            self.store.update({"audio_embedding_recipe": text_recipe.id})
            await self.chat()
        self.assertIn("sound", self.sent_filter_keys())

    async def test_an_embedding_that_is_not_text_aligned_has_no_sound(self) -> None:
        plain = Recipe("embed-plain", "embedding", dim=3, text_aligned=False)
        with registered(plain, None):
            self.store.update({"audio_embedding_recipe": plain.id})
            await self.chat()
        self.assertNotIn("sound", self.sent_filter_keys())
        # The key is gone, so only the prompt line steers a sound request to unsupported.
        messages = str(self.chat_bodies[-1]["messages"])
        self.assertIn("Descriptions of how music sounds are unsupported.", messages)
        self.assertNotIn("filters.sound", messages)

    async def test_the_repair_call_is_held_to_the_schema_and_a_smaller_limit(self) -> None:
        self.output = "not json"
        await self.chat()
        first, repair = self.chat_bodies[-2], self.chat_bodies[-1]
        self.assertEqual(repair["format"], first["format"])
        first_options, repair_options = first["options"], repair["options"]
        assert isinstance(first_options, dict) and isinstance(repair_options, dict)
        self.assertEqual(first_options["num_predict"], 1200)
        self.assertEqual(repair_options["num_predict"], 400)
        # Everything else is the first call's, so Ollama keeps the model and its prompt loaded.
        del first_options["num_predict"], repair_options["num_predict"]
        del first["messages"], repair["messages"]
        self.assertEqual(repair, first)

    async def test_the_repair_call_asks_the_request_again_with_the_broken_rule(self) -> None:
        self.output = {
            "action": "search",
            "filters": {"genres": ["Soul & Funk"], "year_from": 1999, "year_to": 1990},
        }
        await self.chat()
        first, repair = self.chat_bodies[-2]["messages"], self.chat_bodies[-1]["messages"]
        assert isinstance(first, list) and isinstance(repair, list)
        # The model sees the request again, not only its broken answer.
        self.assertEqual(repair[: len(first)], first)
        refused, note = repair[len(first) :]
        self.assertEqual(refused, {"role": "assistant", "content": json.dumps(self.output)})
        self.assertEqual(note["role"], "user")
        self.assertIn("filters: Value error, Year range is reversed", note["content"])
        # The rule, not pydantic's dump of the answer and its help link.
        self.assertNotIn("input_value", note["content"])
        self.assertNotIn("errors.pydantic.dev", note["content"])

    async def test_a_refused_range_is_fixed_by_the_repair_call(self) -> None:
        filters = {"genres": ["Soul & Funk"], "year_from": 1999, "year_to": 1980}
        self.outputs = [
            {"action": "search", "filters": filters},
            {"action": "search", "filters": filters | {"year_from": 1980, "year_to": 1999}},
        ]
        result = await self.chat()
        self.assertEqual(len(self.chat_bodies), 2)
        self.assertEqual(result["action"], "search")
        self.assertEqual(self.ids_of(result), [self.ids["Rock Bottom Ada Vance"]])

    async def test_a_repair_that_breaks_the_rule_again_is_not_asked_twice(self) -> None:
        self.output = {"action": "search", "filters": {"year_from": 1999, "year_to": 1980}}
        result = await self.chat()
        self.assertEqual(len(self.chat_bodies), 2)
        self.assertEqual(result["action"], "unsupported")
        self.assertIn("could not be read", str(result["summary"]))
        self.assertEqual(result["ids"], [])
        self.assertEqual(self._proposals(), 0)

    async def test_an_answer_cut_off_at_the_token_limit_is_not_repaired(self) -> None:
        self.output = '{"action": "search", "scope": "library"'
        self.done_reason = "length"
        result = await self.chat()
        self.assertEqual(len(self.chat_bodies), 1)
        self.assertEqual(result["action"], "unsupported")
        self.assertIn("could not be read", str(result["summary"]))
        self.assertEqual(result["ids"], [])

    async def test_a_valid_answer_is_checked_in_the_same_chat(self) -> None:
        await self.chat()
        self.assertEqual(len(self.chat_bodies), 1)
        self.assertEqual(len(self.check_bodies), 1)
        first, check = self.chat_bodies[0], self.check_bodies[0]
        sent, checking = first["messages"], check["messages"]
        assert isinstance(sent, list) and isinstance(checking, list)
        # The same messages go first, so Ollama reuses its cached work on them.
        self.assertEqual(checking[: len(sent)], sent)
        self.assertEqual(
            checking[len(sent) :],
            [
                {"role": "assistant", "content": json.dumps(self.output)},
                {"role": "user", "content": CHECK_NOTE},
            ],
        )
        first_options, check_options = first["options"], check["options"]
        assert isinstance(first_options, dict) and isinstance(check_options, dict)
        self.assertEqual(check_options["num_predict"], 400)
        del first_options["num_predict"], check_options["num_predict"]
        del first["messages"], check["messages"]
        self.assertEqual(check, first)

    async def test_the_checked_answer_is_the_one_used(self) -> None:
        self.checked = {
            "action": "search",
            "scope": "library",
            "filters": {"genres": ["Indie Rock"]},
        }
        result = await self.chat()
        self.assertEqual(
            sorted(self.ids_of(result)),
            sorted([self.ids["Night Bus Orchard"], self.ids["Paper Lantern Marrow"]]),
        )

    async def test_an_unusable_check_keeps_the_first_answer(self) -> None:
        unusable = [
            ("not json", "stop"),
            ({"action": "search", "filters": {"year_from": 1999, "year_to": 1980}}, "stop"),
            ({"action": "search", "filters": {"genres": ["Indie Rock"]}}, "length"),
        ]
        for checked, done_reason in unusable:
            with self.subTest(checked=checked, done_reason=done_reason):
                self.checked, self.check_done_reason = checked, done_reason
                result = await self.chat()
                self.assertEqual(result["action"], "search")
                self.assertEqual(self.ids_of(result), [self.ids["Rock Bottom Ada Vance"]])

    async def test_a_check_that_fails_keeps_the_first_answer(self) -> None:
        calls: list[int] = []
        original = self.bot._json

        async def json_once(method: str, path: str, payload: object = None) -> object:
            if path == "/api/chat":
                calls.append(1)
                if len(calls) == 2:
                    raise BotError("Ollama timed out. Retry or choose a smaller model.", 504)
            return await original(method, path, payload)

        with patch.object(self.bot, "_json", json_once):
            result = await self.chat()
        self.assertEqual(len(calls), 2)
        self.assertEqual(self.ids_of(result), [self.ids["Rock Bottom Ada Vance"]])

    async def test_a_repaired_answer_is_not_checked(self) -> None:
        self.outputs = ["not json", self.output]
        result = await self.chat()
        self.assertEqual(len(self.chat_bodies), 2)
        self.assertEqual(self.check_bodies, [])
        self.assertEqual(result["action"], "search")

    async def test_the_check_can_be_turned_off(self) -> None:
        self.bot.check_pass = False
        self.checked = "not reached"
        await self.chat()
        self.assertEqual(len(self.chat_bodies), 1)
        self.assertEqual(self.check_bodies, [])

    async def test_a_long_refused_answer_is_cut_before_it_is_sent_back(self) -> None:
        self.output = "x" * 5000
        await self.chat()
        refused = self.chat_bodies[-1]["messages"][-2]  # type: ignore[index]
        self.assertEqual(refused, {"role": "assistant", "content": "x" * 1500})

    async def test_pause_is_reported_and_not_played(self) -> None:
        self.interpretation(action="pause")
        result = await self.chat()
        self.assertEqual(result["action"], "pause")
        self.assertEqual(result["ids"], [])
        self.assertFalse(result["state_changed"])

    async def test_a_named_proposal_beats_the_browser_plan(self) -> None:
        proposal_id = self.make_proposal()
        await self.chat(
            BotRequest(prompt="fixture", proposal_id=proposal_id, previous=plan(genres=["Jazz"]))
        )
        previous = self.sent_previous()
        assert isinstance(previous, dict)
        filters = previous["filters"]
        assert isinstance(filters, dict)
        self.assertEqual(filters["genres"], ["Soul & Funk"])
        self.assertNotIn("Jazz", filters["genres"])

    async def test_latest_proposal_beats_an_older_pages_card_plan(self) -> None:
        # An older page names no proposal. It sends its card's songs and plan.
        self.make_proposal()
        await self.chat(
            BotRequest(
                prompt="fixture",
                previous=plan(genres=["Jazz"]),
                proposal_ids=[self.ids["Rock Bottom Ada Vance"]],
            )
        )
        previous = self.sent_previous()
        assert isinstance(previous, dict)
        filters = previous["filters"]
        assert isinstance(filters, dict)
        self.assertEqual(filters["genres"], ["Soul & Funk"])

    async def search_then_nothing(self, **second: object) -> tuple[str, dict[str, object]]:
        """A search that finds songs and is stored as the page stores it, then a follow-up
        to that card that finds none. Returns the proposal id and the empty answer."""
        self.interpretation(filters={"genres": ["Soul & Funk"], "year_from": 1980})
        first = await self.chat(BotRequest(prompt="80s soul"))
        made = Proposals(self.selector).create(first["intent"], lambda: False)
        proposal = made["proposal"]
        assert isinstance(proposal, dict)
        proposal_id = str(proposal["id"])
        self.interpretation(**second)
        empty = await self.chat(
            BotRequest.model_validate(
                {
                    "prompt": "jazz from 1920, not Orchard",
                    "previous": first["plan"],
                    "proposal_ids": self.ids_of(first),
                    "proposal_id": proposal_id,
                }
            )
        )
        self.assertEqual(empty["action"], "search")
        self.assertEqual(empty["tracks"], [])
        return proposal_id, empty

    def after_nothing(self, prompt: str, empty: dict[str, object]) -> BotRequest:
        # An empty result stores no proposal, so the page has no id and no songs to send.
        return BotRequest.model_validate(
            {"prompt": prompt, "previous": empty["plan"], "proposal_ids": []}
        )

    async def test_a_followup_keeps_the_filters_of_a_search_that_found_nothing(self) -> None:
        jazz = {"genres": ["Jazz"], "year_from": 1920, "exclude_artists": ["Orchard"]}
        _, empty = await self.search_then_nothing(filters=jazz)
        self.interpretation(filters=jazz | {"year_from": 1930})
        await self.chat(self.after_nothing("ok, the 1930s then", empty))
        previous = self.sent_previous()
        assert isinstance(previous, dict)
        self.assertNotIn("proposal_id", previous)
        filters = previous["filters"]
        assert isinstance(filters, dict)
        self.assertEqual(filters["genres"], ["Jazz"])
        self.assertEqual(filters["year_from"], 1920)
        self.assertEqual(filters["exclude_artists"], ["Orchard"])

    async def test_an_edit_after_a_search_that_found_nothing_leaves_the_older_list(self) -> None:
        proposal_id, empty = await self.search_then_nothing(filters={"genres": ["Jazz"]})
        self.interpretation(action="edit", edit={"kind": "add", "count": 1})
        result = await self.chat(self.after_nothing("add one", empty))
        self.assertEqual(result["action"], "clarify")
        self.assertNotIn("stored", result)
        latest = self.store.proposal_revision(proposal_id, None)
        assert latest is not None
        self.assertEqual(latest["revision"], 1)

    async def test_a_refinement_that_found_nothing_can_still_narrow_the_same_list(self) -> None:
        _, empty = await self.search_then_nothing(scope="proposal", filters={"genres": ["Jazz"]})
        self.interpretation(scope="proposal", filters={"genres": ["Soul & Funk"]})
        result = await self.chat(self.after_nothing("only the soul then", empty))
        # The model is told about the empty refinement, and the list it narrowed is still used.
        previous = self.sent_previous()
        assert isinstance(previous, dict)
        self.assertEqual(previous["scope"], "proposal")
        filters = previous["filters"]
        assert isinstance(filters, dict)
        self.assertEqual(filters["genres"], ["Jazz"])
        self.assertEqual(result["action"], "search")
        self.assertEqual(self.ids_of(result), [self.ids["Rock Bottom Ada Vance"]])

    async def test_a_followup_keeps_the_length_of_a_search_that_found_nothing(self) -> None:
        length = {"mode": "about", "seconds": 3600}
        _, empty = await self.search_then_nothing(
            filters={"genres": ["Jazz"], "total_length": length}
        )
        await self.chat(self.after_nothing("ok, soul then", empty))
        previous = self.sent_previous()
        assert isinstance(previous, dict)
        filters = previous["filters"]
        assert isinstance(filters, dict)
        self.assertEqual(filters["total_length"], length)

    async def test_no_card_does_not_pull_the_latest_proposal(self) -> None:
        self.make_proposal()
        await self.chat()
        self.assertIsNone(self.sent_previous())

    async def test_another_set_stores_the_next_revision(self) -> None:
        proposal_id = self.make_proposal()
        self.interpretation(action="edit", edit={"kind": "another", "pinned": []})
        result = await self.chat(BotRequest(prompt="another", proposal_id=proposal_id))
        stored = result["stored"]
        assert isinstance(stored, dict)
        proposal = stored["proposal"]
        assert isinstance(proposal, dict)
        self.assertEqual(proposal["revision"], 2)
        self.assertEqual(result["action"], "search")
        self.assertIsInstance(result["tracks"], list)
        self.assertIsInstance(result["plan"], dict)
        self.assertFalse(result["state_changed"])
        self.assertEqual(self._proposals(), 1)

    async def test_an_edit_with_no_proposal_asks_what_to_edit(self) -> None:
        self.interpretation(action="edit", edit={"kind": "another", "pinned": []})
        result = await self.chat()
        self.assertEqual(result["action"], "clarify")
        self.assertIn("edit", str(result["summary"]).casefold())
        self.assertEqual(self._proposals(), 0)

    def test_prompt_states_the_rules_the_cases_stand_for(self) -> None:
        text = " ".join(interpretation_prompt(None, None).split())
        self.assertIn('{"mode": "about", "seconds": 3000}', text)
        self.assertIn('"everything apart from country" -> search, exclude_genres', text)
        self.assertIn('"stop" means pause', text)
        self.assertIn("carry on", text)
        self.assertIn("Never ask what kind of music the person wants", text)

    async def test_a_skip_that_names_a_scope_is_still_a_skip(self) -> None:
        # Both local models answered "skip this one" with scope queue. The queue's songs then
        # went on the intent and the engine refused a skip the person had asked for.
        self.interpretation(action="skip", scope="queue")
        queue = [self.ids["Rock Bottom Ada Vance"]]
        result = await self.chat(BotRequest(prompt="skip this one", queue_ids=queue))
        self.assertEqual(result["action"], "skip")
        self.assertEqual(result["ids"], [])
        self.assertFalse(result["state_changed"])

    async def test_a_refusal_that_names_an_empty_queue_is_still_a_refusal(self) -> None:
        # A refusal runs no search, so its scope means nothing. The empty-queue check ran first
        # and turned a right refusal into "There is no upcoming queue".
        self.interpretation(action="unsupported", scope="queue", reason="Use the card's button.")
        result = await self.chat()
        self.assertEqual(result["action"], "unsupported")
        self.assertIn("button", str(result["summary"]))

    async def test_a_question_that_names_no_open_list_is_still_that_question(self) -> None:
        self.interpretation(action="clarify", scope="proposal", question="Which decade?")
        result = await self.chat()
        self.assertEqual(result["action"], "clarify")
        self.assertIn("Which decade?", str(result["summary"]))

    async def test_a_search_of_an_empty_queue_still_asks_for_a_search_first(self) -> None:
        # The neighbour that must not move: a search does use its scope.
        self.interpretation(scope="queue", filters={"genres": ["Jazz"]})
        result = await self.chat()
        self.assertEqual(result["action"], "clarify")
        self.assertIn("no upcoming queue", str(result["summary"]))

    async def test_a_refinement_with_no_open_list_still_asks_for_a_search_first(self) -> None:
        self.interpretation(scope="proposal", filters={"genres": ["Jazz"]})
        result = await self.chat()
        self.assertEqual(result["action"], "clarify")
        self.assertIn("Start with a search first", str(result["summary"]))

    async def test_a_pause_that_names_the_open_list_is_still_a_pause(self) -> None:
        self.interpretation(action="pause", scope="proposal")
        result = await self.chat(BotRequest(prompt="pause it"))
        self.assertEqual(result["action"], "pause")

    async def test_a_bare_name_that_is_an_artist_is_searched_as_that_artist(self) -> None:
        # The model cannot see the library, so "play Marrow" comes back as a song title.
        self.interpretation(named_songs=[{"title": "marrow"}])
        result = await self.chat()
        self.assertEqual(result["action"], "search")
        self.assertEqual(result["scope"], "library")
        self.assertEqual(self.ids_of(result), [self.ids["Paper Lantern Marrow"]])
        intent = result["intent"]
        assert isinstance(intent, dict)
        self.assertEqual(intent["filters"]["artists"], ["marrow"])

    async def test_a_song_length_is_turned_into_inclusive_seconds(self) -> None:
        self.interpretation(filters={"song_length": [{"mode": "under", "seconds": 240}]})
        result = await self.chat()
        intent = result["intent"]
        assert isinstance(intent, dict)
        self.assertEqual(intent["filters"]["max_seconds"], 239)
        self.assertEqual(intent["filters"]["min_seconds"], 0)
        self.assertNotIn("song_length", intent["filters"])

    async def test_a_follow_up_is_shown_each_song_length_in_the_shape_it_writes(self) -> None:
        intent = Intent(
            contract_version=CONTRACT_VERSION,
            action="search",
            scope="library",
            filters=Filters(genres=["Soul & Funk"], min_seconds=61, max_seconds=239),
        )
        made = Proposals(self.selector).create(intent.model_dump(), lambda: False)
        proposal = made["proposal"]
        assert isinstance(proposal, dict)
        await self.chat(BotRequest(prompt="fixture", proposal_id=str(proposal["id"])))
        previous = self.sent_previous()
        assert isinstance(previous, dict)
        filters = previous["filters"]
        assert isinstance(filters, dict)
        self.assertEqual(
            filters["song_length"],
            [{"mode": "at_least", "seconds": 61}, {"mode": "at_most", "seconds": 239}],
        )
        self.assertNotIn("min_seconds", filters)
        self.assertNotIn("max_seconds", filters)
        # A browser's plan is shown the same way. It is read only with no proposal stored.
        with self.store.lock:
            self.store.db.execute("DELETE FROM bot_proposal_revisions")
            self.store.db.execute("DELETE FROM bot_proposals")
            self.store.db.commit()
        await self.chat(BotRequest(prompt="fixture", previous=plan(max_seconds=180)))
        previous = self.sent_previous()
        assert isinstance(previous, dict)
        filters = previous["filters"]
        assert isinstance(filters, dict)
        self.assertEqual(filters["song_length"], [{"mode": "at_most", "seconds": 180}])
        self.assertNotIn("max_seconds", filters)

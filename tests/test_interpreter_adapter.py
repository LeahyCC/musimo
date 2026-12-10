"""Tests for the model-output adapter in `backend.library.interpreter`."""

import json
import re
import unittest
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from backend.library.bot_prompts import interpretation_prompt
from backend.library.engine_contract import (
    Capability,
    Intent,
    registry,
)
from backend.library.interpreter import (
    AddEdit,
    AnotherEdit,
    FilterSet,
    Interpretation,
    NamedSong,
    RemoveEdit,
    Reply,
    TotalLengthModel,
    broken_rules,
    model_schema,
    parse_model_output,
    shown_filters,
    to_intent,
    validation_error,
)


@dataclass
class FakeSong:
    title: str
    artist: str
    song_id: str


CATALOGUE = [
    FakeSong("Night Bus", "Orchard", "tr-0000000000000001"),
    FakeSong("Night Bus", "Harbor Static", "tr-0000000000000002"),
    FakeSong("Rock Bottom", "Ada Vance", "tr-0000000000000003"),
    FakeSong("Tidal", "Kestrel Run", "tr-0000000000000004"),
]


EMPTY_REGISTRY = [
    Capability("search", "action", False, ""),
    Capability("library", "scope", False, ""),
    Capability("pause", "action", False, ""),
    Capability("resume", "action", False, ""),
    Capability("skip", "action", False, ""),
]


def fake_registry(
    scalar: bool = False, energy: bool = False, sound: bool = False
) -> list[Capability]:
    """A registry where scalar and sound are off unless asked."""
    from backend.core.audio_recipes import Recipe

    scalar_recipe: Recipe | None = None
    if scalar:
        scalar_recipe = Recipe("scalar", "scalar", energy=energy)
    embedding_recipe: Recipe | None = None
    if sound:
        embedding_recipe = Recipe("embed", "embedding", dim=3, text_aligned=True)
    return registry(scalar_recipe, embedding_recipe)


class ParseModelOutputTests(unittest.TestCase):
    def test_valid_json_returns_interpretation(self) -> None:
        text = json.dumps(
            {
                "action": "search",
                "scope": "library",
                "filters": {"genres": ["jazz"]},
                "named_songs": [],
                "question": "",
                "reason": "",
            }
        )
        result = parse_model_output(text)
        self.assertIsInstance(result, Interpretation)
        assert isinstance(result, Interpretation)
        self.assertEqual(result.action, "search")
        self.assertEqual(result.filters.genres, ["jazz"])

    def test_json_with_surrounding_text_is_extracted(self) -> None:
        text = 'Sure! Here you go: {"action": "pause"} something else'
        result = parse_model_output(text)
        self.assertIsInstance(result, Interpretation)
        self.assertEqual(result.action, "pause")

    def test_malformed_json_returns_reply(self) -> None:
        result = parse_model_output("not json at all")
        self.assertIsInstance(result, Reply)
        self.assertEqual(result.action, "unsupported")

    def test_schema_wrong_json_returns_reply(self) -> None:
        result = parse_model_output('{"action": "dance"}')
        self.assertIsInstance(result, Reply)
        self.assertEqual(result.action, "unsupported")

    def test_truncated_json_returns_reply(self) -> None:
        text = '{"action": "search", "scope": "library"'
        result = parse_model_output(text)
        self.assertIsInstance(result, Reply)
        self.assertEqual(result.action, "unsupported")

    def test_empty_text_returns_reply(self) -> None:
        result = parse_model_output("")
        self.assertIsInstance(result, Reply)
        self.assertEqual(result.action, "unsupported")

    def test_invented_id_in_named_songs_is_rejected_by_schema(self) -> None:
        text = json.dumps(
            {
                "action": "search",
                "named_songs": [{"title": "Night Bus", "artist": "Orchard", "id": "s99"}],
            }
        )
        result = parse_model_output(text)
        self.assertIsInstance(result, Reply)
        self.assertEqual(result.action, "unsupported")

    def test_repair_can_fix_malformed_json(self) -> None:
        def repair(text: str) -> str:
            return '{"action": "search", "scope": "library"}'

        result = parse_model_output("broken", repair=repair)
        self.assertIsInstance(result, Interpretation)
        self.assertEqual(result.action, "search")

    def test_repair_failure_returns_reply(self) -> None:
        def repair(text: str) -> str:
            return "still broken"

        result = parse_model_output("broken", repair=repair)
        self.assertIsInstance(result, Reply)
        self.assertEqual(result.action, "unsupported")

    def test_repair_that_times_out_still_returns_reply(self) -> None:
        def repair(text: str) -> str:
            raise TimeoutError("the model host did not answer")

        result = parse_model_output("broken", repair=repair)
        self.assertIsInstance(result, Reply)

    def test_broken_rules_names_the_fault_in_one_short_line(self) -> None:
        cases = [
            ('{"action": "pause"}', ""),
            ("not json at all", "Invalid JSON: expected ident at line 1 column 2"),
            ("", "No JSON object found"),
            (
                '{"action": "search", "filters": {"year_from": 1999, "year_to": 1990}}',
                "filters: Value error, Year range is reversed",
            ),
            (
                '{"action": "pause", "mood": "happy"}',
                "mood: Extra inputs are not permitted",
            ),
            ('{"action": "edit"}', "Value error, edit needs an edit block"),
        ]
        for text, expected in cases:
            with self.subTest(text=text):
                self.assertEqual(broken_rules(text), expected)

    def test_broken_rules_never_quotes_the_answer_and_stays_short(self) -> None:
        songs = [{"title": "Private Words", "id": str(index)} for index in range(10)]
        rules = broken_rules(json.dumps({"action": "search", "named_songs": songs}))
        self.assertNotIn("Private Words", rules)
        self.assertEqual(rules.count("Extra inputs are not permitted"), 3)
        self.assertLessEqual(len(rules), 300)

    def test_brace_inside_a_string_is_not_cut_short(self) -> None:
        text = '{"action": "clarify", "question": "Which one} do you mean?"}'
        result = parse_model_output(text)
        assert isinstance(result, Interpretation)
        self.assertEqual(result.question, "Which one} do you mean?")


class ToIntentTests(unittest.TestCase):
    def test_named_song_becomes_a_preview_in_scope_proposal(self) -> None:
        # The engine rejects proposal_ids outside scope proposal, so "play Rock Bottom"
        # must arrive as a one-song preview.
        interp = Interpretation(
            action="search",
            named_songs=[NamedSong(title="Rock Bottom", artist="Ada Vance")],
        )
        result = to_intent(interp, CATALOGUE, fake_registry())
        assert isinstance(result, Intent)
        self.assertEqual(result.action, "search")
        self.assertEqual(result.scope, "proposal")
        self.assertEqual(result.context.proposal_ids, ["tr-0000000000000003"])

    def test_named_song_to_compare_with_becomes_the_reference(self) -> None:
        interp = Interpretation(
            action="search",
            filters=FilterSet(similar_to_current=True),
            named_songs=[NamedSong(title="Night Bus", artist="Orchard")],
        )
        result = to_intent(interp, CATALOGUE, fake_registry())
        assert isinstance(result, Intent)
        self.assertEqual(result.scope, "library")
        self.assertEqual(result.context.reference_id, "tr-0000000000000001")
        self.assertEqual(result.context.proposal_ids, [])

    def test_two_songs_to_compare_with_asks_which(self) -> None:
        interp = Interpretation(
            action="search",
            filters=FilterSet(similar_to_current=True),
            named_songs=[
                NamedSong(title="Night Bus", artist="Orchard"),
                NamedSong(title="Tidal", artist="Kestrel Run"),
            ],
        )
        result = to_intent(interp, CATALOGUE, fake_registry())
        assert isinstance(result, Reply)
        self.assertEqual(result.action, "clarify")

    def test_named_song_inside_a_refinement_is_refused(self) -> None:
        interp = Interpretation(
            action="search",
            scope="queue",
            named_songs=[NamedSong(title="Tidal", artist="Kestrel Run")],
        )
        result = to_intent(interp, CATALOGUE, fake_registry())
        assert isinstance(result, Reply)
        self.assertEqual(result.action, "unsupported")

    def test_unknown_song_returns_clarify(self) -> None:
        interp = Interpretation(
            action="search",
            named_songs=[NamedSong(title="Missing Track", artist="No One")],
        )
        reg = fake_registry()
        result = to_intent(interp, CATALOGUE, reg)
        self.assertIsInstance(result, Reply)
        self.assertEqual(result.action, "clarify")
        self.assertIn("Missing Track", result.explanation)

    def test_ambiguous_title_returns_clarify(self) -> None:
        interp = Interpretation(
            action="search",
            named_songs=[NamedSong(title="Night Bus")],
        )
        reg = fake_registry()
        result = to_intent(interp, CATALOGUE, reg)
        self.assertIsInstance(result, Reply)
        self.assertEqual(result.action, "clarify")
        self.assertIn("Which version", result.explanation)

    def test_unsupported_filter_returns_reply(self) -> None:
        interp = Interpretation(
            action="search",
            filters=FilterSet(energy="high"),
        )
        reg = fake_registry(scalar=False)
        result = to_intent(interp, CATALOGUE, reg)
        self.assertIsInstance(result, Reply)
        self.assertEqual(result.action, "unsupported")
        self.assertIn("energy", result.explanation)

    def test_supported_scalar_filter_becomes_intent(self) -> None:
        interp = Interpretation(
            action="search",
            filters=FilterSet(tempo="fast"),
        )
        reg = fake_registry(scalar=True)
        result = to_intent(interp, CATALOGUE, reg)
        self.assertIsInstance(result, Intent)
        assert isinstance(result, Intent)
        self.assertEqual(result.filters.tempo, "fast")

    def test_unsupported_total_length_without_capability(self) -> None:
        interp = Interpretation(
            action="search",
            filters=FilterSet(total_length=TotalLengthModel(mode="about", seconds=3600)),
        )
        reg = [
            Capability("search", "action", True, ""),
            Capability("library", "scope", True, ""),
        ]
        result = to_intent(interp, CATALOGUE, reg)
        self.assertIsInstance(result, Reply)
        self.assertEqual(result.action, "unsupported")

    def test_transport_action_needs_no_catalogue(self) -> None:
        interp = Interpretation(action="pause")
        reg = fake_registry()
        result = to_intent(interp, [], reg)
        self.assertIsInstance(result, Intent)
        assert isinstance(result, Intent)
        self.assertEqual(result.action, "pause")

    def test_clarify_returns_clarify_reply(self) -> None:
        interp = Interpretation(action="clarify", question="Which one?")
        reg = fake_registry()
        result = to_intent(interp, CATALOGUE, reg)
        self.assertIsInstance(result, Reply)
        self.assertEqual(result.action, "clarify")
        self.assertEqual(result.explanation, "Which one?")

    def test_unsupported_action_returns_reply(self) -> None:
        interp = Interpretation(action="unsupported", reason="Can't do that.")
        reg = fake_registry()
        result = to_intent(interp, CATALOGUE, reg)
        self.assertIsInstance(result, Reply)
        self.assertEqual(result.action, "unsupported")
        self.assertEqual(result.explanation, "Can't do that.")

    def test_search_unavailable_returns_reply(self) -> None:
        interp = Interpretation(action="search", filters=FilterSet(artists=["Orchard"]))
        result = to_intent(interp, CATALOGUE, EMPTY_REGISTRY)
        self.assertIsInstance(result, Reply)
        self.assertEqual(result.action, "unsupported")

    def test_a_bare_name_that_is_only_an_artist_becomes_the_artist_filter(self) -> None:
        # The model cannot see the catalogue, so "play Kestrel Run" arrives as a title.
        interp = Interpretation(
            action="search",
            filters=FilterSet(artists=["Ada Vance"], year_from=2020),
            named_songs=[NamedSong(title="kestrel run")],
        )
        result = to_intent(interp, CATALOGUE, fake_registry())
        assert isinstance(result, Intent)
        self.assertEqual(result.scope, "library")
        self.assertEqual(result.filters.artists, ["Ada Vance", "kestrel run"])
        self.assertEqual(result.filters.year_from, 2020)
        self.assertEqual(result.context.proposal_ids, [])

    def test_a_title_wins_over_an_artist_of_the_same_name(self) -> None:
        catalogue = [*CATALOGUE, FakeSong("Tidal Songs", "Tidal", "tr-0000000000000005")]
        interp = Interpretation(action="search", named_songs=[NamedSong(title="Tidal")])
        result = to_intent(interp, catalogue, fake_registry())
        assert isinstance(result, Intent)
        self.assertEqual(result.filters.artists, [])
        self.assertEqual(result.context.proposal_ids, ["tr-0000000000000004"])

    def test_a_name_with_an_artist_given_is_never_read_as_an_artist(self) -> None:
        interp = Interpretation(
            action="search", named_songs=[NamedSong(title="Kestrel Run", artist="Orchard")]
        )
        result = to_intent(interp, CATALOGUE, fake_registry())
        assert isinstance(result, Reply)
        self.assertEqual(result.action, "clarify")

    def test_an_artist_name_is_not_a_song_to_compare_with(self) -> None:
        interp = Interpretation(
            action="search",
            filters=FilterSet(similar_to_current=True),
            named_songs=[NamedSong(title="Kestrel Run")],
        )
        result = to_intent(interp, CATALOGUE, fake_registry())
        assert isinstance(result, Reply)
        self.assertEqual(result.action, "clarify")
        self.assertIn("Kestrel Run", result.explanation)

    def test_too_many_artists_leaves_the_name_as_a_title(self) -> None:
        interp = Interpretation(
            action="search",
            filters=FilterSet(artists=[f"Artist {number}" for number in range(10)]),
            named_songs=[NamedSong(title="Kestrel Run")],
        )
        result = to_intent(interp, CATALOGUE, fake_registry())
        assert isinstance(result, Reply)
        self.assertEqual(result.action, "clarify")


@dataclass
class AlbumSong:
    title: str
    artist: str
    song_id: str
    album: str
    album_artist: str = ""


ALBUMS = [
    AlbumSong("Night Bus", "Harbor Static", "tr-0000000000000011", "Low Tide"),
    AlbumSong("Intro", "Harbor Static", "tr-0000000000000012", "Low Tide"),
    AlbumSong("Paper Rooms", "Orchard", "tr-0000000000000013", "Paper Rooms"),
    AlbumSong("Episode 1", "The Long Hour", "tr-0000000000000014", "The Long Hour"),
    AlbumSong("Opener", "Ada Vance", "tr-0000000000000015", "Greatest Hits"),
    AlbumSong("Closer", "Mae Corrigan", "tr-0000000000000016", "Greatest Hits"),
]


class AlbumAndGenreExclusionTests(unittest.TestCase):
    def test_a_bare_name_that_is_only_an_album_becomes_the_album_filter(self) -> None:
        interp = Interpretation(action="search", named_songs=[NamedSong(title="low tide")])
        result = to_intent(interp, ALBUMS, fake_registry())
        assert isinstance(result, Intent)
        self.assertEqual(result.scope, "library")
        self.assertEqual(result.filters.albums, ["low tide"])
        self.assertEqual(result.filters.artists, [])
        self.assertEqual(result.context.proposal_ids, [])

    def test_an_album_filed_under_artists_is_moved_to_albums(self) -> None:
        # "play the one from Low Tide": the model never sees which names are albums.
        interp = Interpretation(action="search", filters=FilterSet(artists=["Low Tide"]))
        result = to_intent(interp, ALBUMS, fake_registry())
        assert isinstance(result, Intent)
        self.assertEqual(result.filters.artists, [])
        self.assertEqual(result.filters.albums, ["Low Tide"])

    def test_an_artist_wins_over_an_album_of_the_same_name(self) -> None:
        under_artists = Interpretation(
            action="search", filters=FilterSet(artists=["The Long Hour"])
        )
        bare = Interpretation(action="search", named_songs=[NamedSong(title="The Long Hour")])
        for interp in (under_artists, bare):
            result = to_intent(interp, ALBUMS, fake_registry())
            assert isinstance(result, Intent)
            self.assertEqual(result.filters.artists, ["The Long Hour"])
            self.assertEqual(result.filters.albums, [])

    def test_a_title_wins_over_an_album_of_the_same_name(self) -> None:
        interp = Interpretation(action="search", named_songs=[NamedSong(title="Paper Rooms")])
        result = to_intent(interp, ALBUMS, fake_registry())
        assert isinstance(result, Intent)
        self.assertEqual(result.filters.albums, [])
        self.assertEqual(result.context.proposal_ids, ["tr-0000000000000013"])

    def test_a_name_that_is_several_albums_asks_which(self) -> None:
        for interp in (
            Interpretation(action="search", named_songs=[NamedSong(title="Greatest Hits")]),
            Interpretation(action="search", filters=FilterSet(artists=["Greatest Hits"])),
        ):
            result = to_intent(interp, ALBUMS, fake_registry())
            assert isinstance(result, Reply)
            self.assertEqual(result.action, "clarify")
            self.assertIn("Ada Vance", result.explanation)
            self.assertIn("Mae Corrigan", result.explanation)

    def test_a_leading_the_is_dropped_only_when_the_album_has_none(self) -> None:
        # "the Low Tide album" came back with the "the" kept, and found nothing.
        interp = Interpretation(
            action="search", filters=FilterSet(albums=["the Low Tide", "The Long Hour"])
        )
        result = to_intent(interp, ALBUMS, fake_registry())
        assert isinstance(result, Intent)
        self.assertEqual(result.filters.albums, ["Low Tide", "The Long Hour"])

    def test_an_artist_filter_loses_a_leading_the_the_artist_does_not_have(self) -> None:
        # "the Harbor Static album Low Tide": models keep the "the", and the artist filter
        # then matched nothing, so the search came back empty.
        interp = Interpretation(
            action="search",
            filters=FilterSet(artists=["the Harbor Static"], albums=["Low Tide"]),
        )
        result = to_intent(interp, ALBUMS, fake_registry())
        assert isinstance(result, Intent)
        self.assertEqual(result.filters.artists, ["Harbor Static"])
        self.assertEqual(result.filters.albums, ["Low Tide"])

    def test_a_named_songs_artist_loses_a_leading_the_the_artist_does_not_have(self) -> None:
        # "Intro by the Harbor Static" came back as "I couldn't find Intro by the Harbor Static".
        interp = Interpretation(
            action="search", named_songs=[NamedSong(title="Intro", artist="the Harbor Static")]
        )
        result = to_intent(interp, ALBUMS, fake_registry())
        assert isinstance(result, Intent)
        self.assertEqual(result.scope, "proposal")
        self.assertEqual(result.context.proposal_ids, ["tr-0000000000000012"])

    def test_a_leading_the_picks_one_of_two_songs_with_the_same_title(self) -> None:
        interp = Interpretation(
            action="search", named_songs=[NamedSong(title="Night Bus", artist="The Orchard")]
        )
        result = to_intent(interp, CATALOGUE, fake_registry())
        assert isinstance(result, Intent)
        self.assertEqual(result.context.proposal_ids, ["tr-0000000000000001"])

    def test_an_artist_whose_name_starts_with_the_keeps_it(self) -> None:
        catalogue = [*ALBUMS, AlbumSong("Episode 2", "Long Hour", "tr-0000000000000018", "Two")]
        filtered = Interpretation(action="search", filters=FilterSet(artists=["the Long Hour"]))
        result = to_intent(filtered, catalogue, fake_registry())
        assert isinstance(result, Intent)
        self.assertEqual(result.filters.artists, ["the Long Hour"])
        # A real artist with no song of that title still gets the question, not the other one.
        named = Interpretation(
            action="search", named_songs=[NamedSong(title="Episode 2", artist="The Long Hour")]
        )
        reply = to_intent(named, catalogue, fake_registry())
        assert isinstance(reply, Reply)
        self.assertIn("couldn't find", reply.explanation)

    def test_a_bare_name_with_a_leading_the_is_the_artist(self) -> None:
        # "play the Orchard" filed as a title: no song, artist or album has that name.
        interp = Interpretation(action="search", named_songs=[NamedSong(title="the Orchard")])
        result = to_intent(interp, ALBUMS, fake_registry())
        assert isinstance(result, Intent)
        self.assertEqual(result.filters.artists, ["Orchard"])
        self.assertEqual(result.context.proposal_ids, [])

    def test_a_leading_the_on_an_artist_that_is_also_part_of_a_title(self) -> None:
        # "Orchard" is an artist and a word of a title. Without the "the" it is the artist, so
        # no "which do you mean" question.
        catalogue = [
            *ALBUMS,
            AlbumSong("Orchard Lights", "Mae Corrigan", "tr-0000000000000019", "X"),
        ]
        for interp in (
            Interpretation(action="search", filters=FilterSet(artists=["the Orchard"])),
            Interpretation(action="search", named_songs=[NamedSong(title="the Orchard")]),
        ):
            result = to_intent(interp, catalogue, fake_registry())
            assert isinstance(result, Intent)
            self.assertEqual(result.filters.artists, ["Orchard"])

    def test_a_the_name_that_is_an_album_as_written_still_moves_to_albums(self) -> None:
        catalogue = [
            *ALBUMS,
            AlbumSong("Hush", "Mae Corrigan", "tr-0000000000000020", "The Quiet"),
            AlbumSong("Loud", "Quiet", "tr-0000000000000021", "Noise"),
        ]
        interp = Interpretation(action="search", filters=FilterSet(artists=["The Quiet"]))
        result = to_intent(interp, catalogue, fake_registry())
        assert isinstance(result, Intent)
        self.assertEqual(result.filters.artists, [])
        self.assertEqual(result.filters.albums, ["The Quiet"])

    def test_a_left_out_artist_loses_a_leading_the_too(self) -> None:
        interp = Interpretation(action="search", filters=FilterSet(exclude_artists=["the Orchard"]))
        result = to_intent(interp, ALBUMS, fake_registry())
        assert isinstance(result, Intent)
        self.assertEqual(result.filters.exclude_artists, ["Orchard"])
        both = Interpretation(
            action="search",
            filters=FilterSet(artists=["Orchard"], exclude_artists=["the Orchard"]),
        )
        reply = to_intent(both, ALBUMS, fake_registry())
        assert isinstance(reply, Reply)
        self.assertIn("in or out", reply.explanation)

    def test_a_comparison_with_a_named_song_by_the_artist(self) -> None:
        interp = Interpretation(
            action="search",
            named_songs=[NamedSong(title="Intro", artist="the Harbor Static")],
            filters=FilterSet(similar_to_current=True),
        )
        result = to_intent(interp, ALBUMS, fake_registry(sound=True))
        assert isinstance(result, Intent)
        self.assertEqual(result.context.reference_id, "tr-0000000000000012")

    def test_a_follow_up_on_the_open_list_with_a_leading_the(self) -> None:
        interp = Interpretation(
            action="search", scope="proposal", filters=FilterSet(artists=["the Orchard"])
        )
        result = to_intent(interp, ALBUMS, fake_registry())
        assert isinstance(result, Intent)
        self.assertEqual(result.scope, "proposal")
        self.assertEqual(result.filters.artists, ["Orchard"])

    def test_a_leading_the_on_a_name_that_matches_nothing_changes_nothing(self) -> None:
        interp = Interpretation(action="search", filters=FilterSet(artists=["the Nobody Here"]))
        result = to_intent(interp, ALBUMS, fake_registry())
        assert isinstance(result, Intent)
        self.assertEqual(result.filters.artists, ["the Nobody Here"])
        named = Interpretation(
            action="search", named_songs=[NamedSong(title="Intro", artist="the Nobody Here")]
        )
        reply = to_intent(named, ALBUMS, fake_registry())
        assert isinstance(reply, Reply)
        self.assertIn("by the Nobody Here", reply.explanation)

    def test_a_name_that_is_neither_stays_where_the_model_put_it(self) -> None:
        interp = Interpretation(action="search", filters=FilterSet(artists=["Nobody Here"]))
        result = to_intent(interp, ALBUMS, fake_registry())
        assert isinstance(result, Intent)
        self.assertEqual(result.filters.artists, ["Nobody Here"])

    def test_a_name_that_is_only_part_of_names_asks_which(self) -> None:
        # "Static" is no artist, title or album, but it is a word of an artist's name and of a
        # title. The model never sees the library, so the server asks which one was meant.
        catalogue = [
            *ALBUMS,
            AlbumSong("Static Rain", "Mae Corrigan", "tr-0000000000000017", "Weather"),
        ]
        for interp in (
            Interpretation(action="search", filters=FilterSet(artists=["static"])),
            Interpretation(action="search", named_songs=[NamedSong(title="static")]),
        ):
            result = to_intent(interp, catalogue, fake_registry())
            assert isinstance(result, Reply)
            self.assertEqual(result.action, "clarify")
            self.assertIn("Harbor Static (artist)", result.explanation)
            self.assertIn("Static Rain (song)", result.explanation)

    def test_part_of_a_word_is_not_a_partial_match(self) -> None:
        interp = Interpretation(action="search", filters=FilterSet(artists=["Orch"]))
        result = to_intent(interp, ALBUMS, fake_registry())
        assert isinstance(result, Intent)
        self.assertEqual(result.filters.artists, ["Orch"])

    def test_albums_and_left_out_genres_reach_the_intent(self) -> None:
        interp = Interpretation(
            action="search",
            filters=FilterSet(
                artists=["Harbor Static"], albums=["Low Tide"], exclude_genres=["podcast"]
            ),
        )
        result = to_intent(interp, ALBUMS, fake_registry())
        assert isinstance(result, Intent)
        self.assertEqual(result.filters.artists, ["Harbor Static"])
        self.assertEqual(result.filters.albums, ["Low Tide"])
        self.assertEqual(result.filters.exclude_genres, ["podcast"])

    def test_a_name_both_asked_for_and_left_out_is_a_question(self) -> None:
        for filters in (
            FilterSet(genres=["Rock"], exclude_genres=["rock"]),
            FilterSet(artists=["Orchard"], exclude_artists=[" orchard"]),
        ):
            result = to_intent(
                Interpretation(action="search", filters=filters), ALBUMS, fake_registry()
            )
            assert isinstance(result, Reply)
            self.assertEqual(result.action, "clarify")
            self.assertIn("in or out", result.explanation)

    def test_an_answer_without_the_new_keys_still_reads(self) -> None:
        # An answer written before albums and exclude_genres existed leaves them out.
        parsed = parse_model_output('{"action": "search", "filters": {"genres": ["jazz"]}}')
        assert isinstance(parsed, Interpretation)
        self.assertEqual(parsed.filters.albums, [])
        self.assertEqual(parsed.filters.exclude_genres, [])


SHELVES = [
    AlbumSong("Lantern", "Glass Harbor", "tr-0000000000000021", "Shoreline"),
    AlbumSong("Lantern", "Copper Fields", "tr-0000000000000022", "Dry Season"),
    AlbumSong("Morning Wire", "Copper Fields", "tr-0000000000000023", "Dry Season"),
    AlbumSong("Ninefold", "Glass Harbor", "tr-0000000000000024", "Shoreline"),
    AlbumSong("Stray Light", "Juniper Ross", "tr-0000000000000025", "Stray Light"),
    AlbumSong("Opening", "Juniper Ross", "tr-0000000000000026", "Quiet Rooms"),
]


class NameFilingTests(unittest.TestCase):
    """Every place a model can file a name, against what the name turns out to be.

    The table is in `to_intent`. These cover the cells that used to go wrong and the cells
    beside them that must not move."""

    def intent(self, interp: Interpretation) -> Intent:
        result = to_intent(interp, SHELVES, fake_registry())
        assert isinstance(result, Intent), result
        return result

    def question(self, interp: Interpretation) -> str:
        result = to_intent(interp, SHELVES, fake_registry())
        assert isinstance(result, Reply), result
        self.assertEqual(result.action, "clarify")
        return result.explanation

    def assert_preview(self, result: Intent, song_id: str) -> None:
        self.assertEqual(result.scope, "proposal")
        self.assertEqual(result.context.proposal_ids, [song_id])
        self.assertEqual(result.filters.artists, [])
        self.assertEqual(result.filters.albums, [])

    def test_an_artist_beside_a_shared_title_picks_that_version(self) -> None:
        # The answer named the title and, beside it, the artist. It asked which version anyway.
        interp = Interpretation(
            action="search",
            named_songs=[NamedSong(title="lantern")],
            filters=FilterSet(artists=["the Copper Fields"]),
        )
        self.assert_preview(self.intent(interp), "tr-0000000000000022")

    def test_an_album_beside_a_shared_title_picks_that_version(self) -> None:
        interp = Interpretation(
            action="search",
            named_songs=[NamedSong(title="Lantern")],
            filters=FilterSet(albums=["Shoreline"]),
        )
        self.assert_preview(self.intent(interp), "tr-0000000000000021")

    def test_a_filter_that_fits_no_version_still_asks_which(self) -> None:
        interp = Interpretation(
            action="search",
            named_songs=[NamedSong(title="Lantern")],
            filters=FilterSet(artists=["Juniper Ross"]),
        )
        self.assertIn("Which version", self.question(interp))

    def test_a_filter_that_fits_both_versions_still_asks_which(self) -> None:
        interp = Interpretation(
            action="search",
            named_songs=[NamedSong(title="Lantern")],
            filters=FilterSet(artists=["Glass Harbor", "Copper Fields"]),
        )
        self.assertIn("Which version", self.question(interp))

    def test_a_bare_artist_name_beside_a_shared_title_does_not_pick_its_version(self) -> None:
        # Two bare names: the artist is asked for as well, not as the title's version.
        interp = Interpretation(
            action="search",
            named_songs=[NamedSong(title="Lantern"), NamedSong(title="Copper Fields")],
        )
        self.assertIn("Which version", self.question(interp))

    def test_a_comparison_does_not_take_its_version_from_an_artist_filter(self) -> None:
        # Under a comparison the artist filter limits the songs found, so it stays a filter.
        interp = Interpretation(
            action="search",
            named_songs=[NamedSong(title="Lantern")],
            filters=FilterSet(artists=["Copper Fields"], similar_to_current=True),
        )
        self.assertIn("Which version", self.question(interp))

    def test_a_title_filed_under_artists_is_that_song(self) -> None:
        interp = Interpretation(action="search", filters=FilterSet(artists=["ninefold"]))
        self.assert_preview(self.intent(interp), "tr-0000000000000024")

    def test_a_title_filed_under_albums_is_that_song(self) -> None:
        interp = Interpretation(action="search", filters=FilterSet(albums=["Morning Wire"]))
        self.assert_preview(self.intent(interp), "tr-0000000000000023")

    def test_a_shared_title_filed_under_artists_asks_which_version(self) -> None:
        # Not the one-choice "which do you mean" question the part-of-a-name check gave.
        interp = Interpretation(action="search", filters=FilterSet(artists=["Lantern"]))
        question = self.question(interp)
        self.assertIn("Which version", question)
        self.assertIn("Copper Fields", question)

    def test_a_title_under_artists_beside_an_artist_picks_that_version(self) -> None:
        interp = Interpretation(
            action="search", filters=FilterSet(artists=["Glass Harbor", "Lantern"])
        )
        self.assert_preview(self.intent(interp), "tr-0000000000000021")

    def test_an_album_under_artists_stays_an_album_even_when_it_is_a_title(self) -> None:
        # A filter is a cue for many songs, so the album wins over its title song here.
        interp = Interpretation(action="search", filters=FilterSet(artists=["Stray Light"]))
        result = self.intent(interp)
        self.assertEqual(result.scope, "library")
        self.assertEqual(result.filters.albums, ["Stray Light"])
        self.assertEqual(result.context.proposal_ids, [])

    def test_an_album_under_albums_stays_even_when_it_is_a_title(self) -> None:
        interp = Interpretation(action="search", filters=FilterSet(albums=["Stray Light"]))
        result = self.intent(interp)
        self.assertEqual(result.filters.albums, ["Stray Light"])
        self.assertEqual(result.context.proposal_ids, [])

    def test_an_artist_filed_under_albums_becomes_the_artist(self) -> None:
        for name in ("Glass Harbor", "the Glass Harbor"):
            interp = Interpretation(action="search", filters=FilterSet(albums=[name]))
            result = self.intent(interp)
            self.assertEqual(result.filters.artists, ["Glass Harbor"])
            self.assertEqual(result.filters.albums, [])

    def test_an_unknown_name_stays_where_it_was_filed(self) -> None:
        interp = Interpretation(
            action="search", filters=FilterSet(albums=["Velvet Hours"], artists=["Copper Fields"])
        )
        result = self.intent(interp)
        self.assertEqual(result.filters.albums, ["Velvet Hours"])
        self.assertEqual(result.filters.artists, ["Copper Fields"])

    def test_a_left_out_title_is_not_moved(self) -> None:
        # There is no way to leave out one song, so an excluded name stays an artist.
        interp = Interpretation(action="search", filters=FilterSet(exclude_artists=["Ninefold"]))
        self.assertEqual(self.intent(interp).filters.exclude_artists, ["Ninefold"])

    def test_a_title_under_artists_in_a_comparison_is_not_moved(self) -> None:
        interp = Interpretation(
            action="search", filters=FilterSet(artists=["Ninefold"], similar_to_current=True)
        )
        result = to_intent(interp, SHELVES, fake_registry())
        self.assertFalse(isinstance(result, Intent) and result.context.reference_id)

    def test_a_named_song_that_is_its_artists_album_becomes_the_album(self) -> None:
        interp = Interpretation(
            action="search",
            named_songs=[NamedSong(title="Quiet Rooms", artist="the Juniper Ross")],
        )
        result = self.intent(interp)
        self.assertEqual(result.scope, "library")
        self.assertEqual(result.filters.albums, ["Quiet Rooms"])

    def test_a_named_song_that_is_someone_elses_album_is_still_not_found(self) -> None:
        interp = Interpretation(
            action="search", named_songs=[NamedSong(title="Quiet Rooms", artist="Glass Harbor")]
        )
        self.assertIn("couldn't find", self.question(interp))

    def test_a_bare_named_album_loses_a_leading_the(self) -> None:
        interp = Interpretation(action="search", named_songs=[NamedSong(title="the Quiet Rooms")])
        self.assertEqual(self.intent(interp).filters.albums, ["Quiet Rooms"])


class SongLengthTests(unittest.TestCase):
    """`song_length` is the word and the round number. The adapter does the sum."""

    def filters(self, *bounds: tuple[str, int], **others: object) -> FilterSet:
        answer = {
            "action": "search",
            "filters": {
                "song_length": [{"mode": mode, "seconds": seconds} for mode, seconds in bounds],
                **others,
            },
        }
        parsed = parse_model_output(json.dumps(answer))
        assert isinstance(parsed, Interpretation), parsed
        return parsed.filters

    def test_each_word_becomes_its_inclusive_second(self) -> None:
        expected = {
            "under": (0, 239),
            "at_most": (0, 240),
            "at_least": (240, None),
            "over": (241, None),
        }
        for mode, (shortest, longest) in expected.items():
            with self.subTest(mode=mode):
                filters = self.filters((mode, 240))
                self.assertEqual((filters.min_seconds, filters.max_seconds), (shortest, longest))
                self.assertEqual(filters.song_length, [])

    def test_two_bounds_make_a_range(self) -> None:
        filters = self.filters(("over", 180), ("under", 300))
        self.assertEqual((filters.min_seconds, filters.max_seconds), (181, 299))

    def test_a_bound_given_twice_is_refused(self) -> None:
        for bounds in (
            (("under", 240), ("at_most", 300)),
            (("over", 240), ("at_least", 300)),
        ):
            with self.subTest(bounds=bounds):
                answer = {
                    "action": "search",
                    "filters": {"song_length": [{"mode": m, "seconds": s} for m, s in bounds]},
                }
                self.assertIsInstance(parse_model_output(json.dumps(answer)), Reply)

    def test_a_bound_beside_its_own_seconds_is_refused(self) -> None:
        for extra in ({"max_seconds": 500}, {"min_seconds": 60}):
            with self.subTest(extra=extra):
                bound = ("under", 240) if "max_seconds" in extra else ("over", 240)
                answer = {
                    "action": "search",
                    "filters": {"song_length": [{"mode": bound[0], "seconds": bound[1]}], **extra},
                }
                self.assertIsInstance(parse_model_output(json.dumps(answer)), Reply)

    def test_a_reversed_range_and_an_empty_one_are_refused(self) -> None:
        for bounds in ((("over", 300), ("under", 180)), (("under", 1),)):
            with self.subTest(bounds=bounds):
                answer = {
                    "action": "search",
                    "filters": {"song_length": [{"mode": m, "seconds": s} for m, s in bounds]},
                }
                self.assertIsInstance(parse_model_output(json.dumps(answer)), Reply)

    def test_the_old_keys_are_still_read(self) -> None:
        parsed = parse_model_output('{"action": "search", "filters": {"max_seconds": 239}}')
        assert isinstance(parsed, Interpretation)
        self.assertEqual(parsed.filters.max_seconds, 239)

    def test_shown_filters_round_trip_through_the_model_shape(self) -> None:
        contract = {"genres": ["jazz"], "min_seconds": 301, "max_seconds": 599, "limit": 500}
        shown = shown_filters(contract)
        self.assertEqual(list(shown), ["genres", "song_length", "limit"])
        back = FilterSet.model_validate(shown)
        self.assertEqual((back.min_seconds, back.max_seconds), (301, 599))
        self.assertEqual(shown_filters({"min_seconds": 0, "max_seconds": None})["song_length"], [])

    def test_a_null_limit_is_no_limit(self) -> None:
        parsed = parse_model_output('{"action": "search", "filters": {"limit": null}}')
        assert isinstance(parsed, Interpretation)
        self.assertEqual(parsed.filters.limit, FilterSet().limit)
        parsed = parse_model_output('{"action": "search", "filters": {"limit": 20}}')
        assert isinstance(parsed, Interpretation)
        self.assertEqual(parsed.filters.limit, 20)


def fake_model(answer: dict[str, object]) -> str:
    """A stand-in for the local model: the raw text it would send back for one answer."""
    return "Here is the plan: " + json.dumps(answer)


class PromptExampleTests(unittest.TestCase):
    """The prompt tells the model how to answer, and those answers survive the adapter.

    The local models answered "unsupported" for artist exclusions, ambiguous titles and
    lengths because the prompt never said how. These pin the rules and their examples.
    """

    def setUp(self) -> None:
        # Line breaks fall where the prompt wraps, so the rules are matched on one line.
        self.prompt = " ".join(interpretation_prompt(None, None).split())

    def adapt(self, answer: dict[str, object]) -> Intent | Reply:
        parsed = parse_model_output(fake_model(answer))
        assert isinstance(parsed, Interpretation), parsed
        return to_intent(parsed, CATALOGUE, fake_registry())

    def test_prompt_names_both_exclusions_and_albums(self) -> None:
        self.assertIn(
            '"nothing by X" or "not by X" for an artist puts X here and never in artists',
            self.prompt,
        )
        self.assertIn("exclude_artists []", self.prompt)
        self.assertIn("exclude_genres []", self.prompt)
        self.assertIn("albums []", self.prompt)
        # Leaving out a genre is a search now, so the old refusal and its example are gone.
        self.assertNotIn("leaving out a genre", self.prompt.casefold())
        self.assertNotIn("There is no genre exclusion", self.prompt)

    def test_artist_exclusion_example_becomes_a_search(self) -> None:
        self.assertIn('"deep house without Tin Lantern"', self.prompt)
        result = self.adapt(
            {
                "action": "search",
                "scope": "library",
                "filters": {
                    "genres": ["deep house"],
                    "exclude_artists": ["Tin Lantern"],
                    "artists": [],
                },
            }
        )
        assert isinstance(result, Intent)
        self.assertEqual(result.filters.exclude_artists, ["Tin Lantern"])

    def test_bare_title_goes_in_named_songs_and_the_server_asks(self) -> None:
        self.assertIn("the server asks which version", self.prompt)
        self.assertNotIn("The same title by two artists", self.prompt)
        result = self.adapt(
            {"action": "search", "scope": "library", "named_songs": [{"title": "Night Bus"}]}
        )
        assert isinstance(result, Reply)
        self.assertEqual(result.action, "clarify")
        self.assertIn("Which version", result.explanation)

    def test_clarify_examples_are_in_the_prompt_and_accepted(self) -> None:
        self.assertIn("current and reference empty and no song named", self.prompt)
        self.assertIn("lengthen or shorten the playlist with no amount", self.prompt)
        for question in ("Which song should I match?", "How long should it be?"):
            with self.subTest(question=question):
                self.assertIn(question, self.prompt)
                result = self.adapt({"action": "clarify", "question": question})
                assert isinstance(result, Reply)
                self.assertEqual(result.action, "clarify")
                self.assertEqual(result.explanation, question)

    def test_total_length_keeps_target_seconds_at_zero(self) -> None:
        self.assertIn("target_seconds MUST be 0 whenever filters.total_length is set", self.prompt)
        self.assertNotIn("every field required", self.prompt)
        result = self.adapt(
            {
                "action": "search",
                "scope": "library",
                "filters": {
                    "total_length": {"mode": "about", "seconds": 3600},
                    "max_seconds": 239,
                    "target_seconds": 0,
                },
            }
        )
        assert isinstance(result, Intent)
        self.assertEqual(result.filters.max_seconds, 239)
        assert result.filters.total_length is not None
        self.assertEqual(result.filters.total_length.seconds, 3600)

    def test_filling_both_lengths_is_still_refused(self) -> None:
        # The reason the prompt insists on 0: the adapter rejects the pair outright.
        parsed = parse_model_output(
            fake_model(
                {
                    "action": "search",
                    "filters": {
                        "total_length": {"mode": "about", "seconds": 3600},
                        "target_seconds": 3600,
                    },
                }
            )
        )
        self.assertIsInstance(parsed, Reply)

    def test_each_song_length_example_survives_the_adapter(self) -> None:
        self.assertIn('song_length [{"mode": "over", "seconds": 480}]', self.prompt)
        result = self.adapt(
            {
                "action": "search",
                "scope": "library",
                "filters": {
                    "genres": ["ambient"],
                    "song_length": [{"mode": "over", "seconds": 480}],
                    "total_length": {"mode": "about", "seconds": 7200},
                },
            }
        )
        assert isinstance(result, Intent)
        self.assertEqual(result.filters.min_seconds, 481)

    def test_the_prompt_has_not_seen_the_eval(self) -> None:
        # The held-out cases ask the same rules in other words, against the same invented
        # library. An example lifted from a development case or naming one of that library's
        # artists, songs or albums would score well there without the model having learned it.
        # Only dev.json and library.json are read. Since suite version 2, dev.json holds version
        # 1's opened held-out cases too (h001 to h056), so they are checked here. A new sealed
        # heldout.json is never read by this test.
        suite = Path(__file__).resolve().parent.parent / "evals" / "interpreter"
        cases = json.loads((suite / "dev.json").read_text(encoding="utf-8"))["cases"]
        songs = json.loads((suite / "library.json").read_text(encoding="utf-8"))["songs"]
        from backend.core.audio_recipes import Recipe

        scalar = Recipe("scalar", "scalar", energy=True)
        sound = Recipe("embed", "embedding", dim=3, text_aligned=True)
        prompts = [interpretation_prompt(None, None), interpretation_prompt(scalar, sound)]
        text = " ".join(" ".join(prompts).casefold().split())
        # A request of one or two words ("pause", "carry on") is the rule's own vocabulary.
        long_enough = 3
        for case in cases:
            wording = " ".join(str(case["prompt"]).casefold().split())
            if len(wording.split()) >= long_enough:
                with self.subTest(case=case["id"]):
                    self.assertNotIn(wording, text)
        for song in songs:
            for name in (str(song["artist"]), str(song["title"]), str(song["album"])):
                with self.subTest(name=name):
                    self.assertNotRegex(text, rf"\b{re.escape(name.casefold())}\b")

    def test_the_prompt_has_not_seen_the_held_out_set(self) -> None:
        # The sealed heldout.json judges a frozen prompt, so the prompt must never hold the
        # whole wording of one of its cases. Kept apart from the test above, which reads only
        # dev.json by design. A failure names the case id and nothing else: no prompt text and
        # no case may reach the output.
        suite = Path(__file__).resolve().parent.parent / "evals" / "interpreter"
        if not (suite / "heldout.json").exists():
            self.skipTest("There is no heldout.json.")
        cases = json.loads((suite / "heldout.json").read_text(encoding="utf-8"))["cases"]
        from backend.core.audio_recipes import Recipe

        scalar = Recipe("scalar", "scalar", energy=True)
        sound = Recipe("embed", "embedding", dim=3, text_aligned=True)
        prompts = [interpretation_prompt(None, None), interpretation_prompt(scalar, sound)]
        text = " ".join(" ".join(prompts).casefold().split())
        # A request of one or two words is the rule's own vocabulary, as in the test above.
        long_enough = 3
        seen = []
        for case in cases:
            wording = " ".join(str(case["prompt"]).casefold().split())
            if len(wording.split()) >= long_enough and wording in text:
                seen.append(case["id"])
        self.assertEqual(seen, [])

    def test_the_prompt_has_not_seen_the_practice_set(self) -> None:
        # practice.json predicts the held-out score on requests prompt work never read, so the
        # prompt must never hold the whole wording of one of its cases either. A failure names
        # the case id and nothing else, as for the held-out set.
        suite = Path(__file__).resolve().parent.parent / "evals" / "interpreter"
        if not (suite / "practice.json").exists():
            self.skipTest("There is no practice.json.")
        cases = json.loads((suite / "practice.json").read_text(encoding="utf-8"))["cases"]
        from backend.core.audio_recipes import Recipe

        scalar = Recipe("scalar", "scalar", energy=True)
        sound = Recipe("embed", "embedding", dim=3, text_aligned=True)
        prompts = [interpretation_prompt(None, None), interpretation_prompt(scalar, sound)]
        text = " ".join(" ".join(prompts).casefold().split())
        # A request of one or two words is the rule's own vocabulary, as in the tests above.
        long_enough = 3
        seen = []
        for case in cases:
            wording = " ".join(str(case["prompt"]).casefold().split())
            if len(wording.split()) >= long_enough and wording in text:
                seen.append(case["id"])
        self.assertEqual(seen, [])


class DevCasesInterpretationTests(unittest.TestCase):
    def test_every_expected_meaning_builds_an_interpretation(self) -> None:
        suite = Path(__file__).resolve().parent.parent / "evals" / "interpreter"
        with (suite / "dev.json").open(encoding="utf-8") as handle:
            data = json.load(handle)
        with (suite / "library.json").open(encoding="utf-8") as handle:
            library = json.load(handle)

        songs = {song["key"]: song for song in library["songs"]}

        for case in data["cases"]:
            with self.subTest(case=case["id"]):
                expect = case["expect"]
                if "action" not in expect:
                    continue
                interp = _interpretation_from_expect(expect, songs)
                self.assertIsInstance(interp, Interpretation)
                self.assertEqual(interp.action, expect["action"])


def _interpretation_from_expect(
    expect: dict[str, Any], songs: dict[str, dict[str, Any]]
) -> Interpretation:
    """Build an adapter interpretation from a dev case's expected meaning."""
    raw_filters = expect.get("filters", {})
    filters: dict[str, Any] = dict(raw_filters)
    if "total_length" in filters:
        tl = filters["total_length"]
        filters["total_length"] = TotalLengthModel(mode=tl["mode"], seconds=tl["seconds"])

    named: list[NamedSong] = []
    for key in expect.get("songs", []):
        song = songs[key]
        named.append(NamedSong(title=song["title"], artist=song["artist"]))

    edit: Any = None
    if "edit" in expect:
        edit_raw = expect["edit"]
        kind = edit_raw["kind"]
        if kind == "another":
            pinned = [
                NamedSong(title=songs[k]["title"], artist=songs[k]["artist"])
                for k in edit_raw.get("pinned", [])
            ]
            edit = AnotherEdit(kind="another", pinned=pinned)
        elif kind == "add":
            edit = AddEdit(kind="add", count=edit_raw["count"])
        elif kind == "remove":
            removed = [
                NamedSong(title=songs[k]["title"], artist=songs[k]["artist"])
                for k in edit_raw["ids"]
            ]
            edit = RemoveEdit(kind="remove", songs=removed)

    return Interpretation(
        action=expect["action"],
        scope=expect.get("scope", "library"),
        filters=FilterSet(**filters),
        named_songs=named,
        edit=edit,
        question=expect.get("note", "") if expect.get("action") == "clarify" else "",
        reason=expect.get("note", "") if expect.get("action") == "unsupported" else "",
    )


class ModelSchemaTests(unittest.TestCase):
    """The schema sent to the model, which leaves out the filters whose capability is off."""

    TEMPO_KEYS = {"tempo", "tempo_min", "tempo_max", "tempo_compared"}
    ENERGY_KEYS = {"energy", "energy_compared"}

    @staticmethod
    def filter_set(schema: dict[str, object]) -> dict[str, object]:
        """FilterSet's definition from a schema sent to the model."""
        defs = schema["$defs"]
        assert isinstance(defs, dict)
        filter_set = defs["FilterSet"]
        assert isinstance(filter_set, dict)
        return filter_set

    def keys(self, capabilities: list[Capability]) -> set[str]:
        properties = self.filter_set(model_schema(capabilities))["properties"]
        assert isinstance(properties, dict)
        return set(properties)

    def test_every_recipe_off_leaves_out_tempo_energy_and_sound(self) -> None:
        keys = self.keys(fake_registry())
        self.assertFalse(keys & (self.TEMPO_KEYS | self.ENERGY_KEYS | {"sound"}))
        self.assertIn("exclude_artists", keys)
        self.assertIn("similar_to_current", keys)

    def test_scalar_on_without_energy_offers_tempo_only(self) -> None:
        keys = self.keys(fake_registry(scalar=True, energy=False))
        self.assertLessEqual(self.TEMPO_KEYS, keys)
        self.assertFalse(keys & self.ENERGY_KEYS)

    def test_scalar_on_with_energy_offers_tempo_and_energy(self) -> None:
        keys = self.keys(fake_registry(scalar=True, energy=True))
        self.assertLessEqual(self.TEMPO_KEYS | self.ENERGY_KEYS, keys)
        self.assertNotIn("sound", keys)

    def test_sound_needs_a_text_aligned_embedding(self) -> None:
        from backend.core.audio_recipes import Recipe

        plain = Recipe("embed", "embedding", dim=3, text_aligned=False)
        self.assertNotIn("sound", self.keys(registry(None, plain)))
        self.assertIn("sound", self.keys(fake_registry(sound=True)))

    def test_every_recipe_on_keeps_every_filter(self) -> None:
        keys = self.keys(fake_registry(scalar=True, energy=True, sound=True))
        # `song_length` is how the model writes the two fields left out.
        self.assertEqual(keys, set(FilterSet.model_fields) - {"min_seconds", "max_seconds"})

    def test_every_filter_key_is_required(self) -> None:
        # Ollama keeps the answer to the schema's key order. A model that may skip a key writes
        # them in the order the request says them and cannot go back for an earlier one.
        for capabilities in (fake_registry(), fake_registry(scalar=True, energy=True, sound=True)):
            with self.subTest():
                filter_set = self.filter_set(model_schema(capabilities))
                properties = filter_set["properties"]
                assert isinstance(properties, dict)
                self.assertEqual(filter_set["required"], list(properties))

    def test_the_version_seven_filters_come_last_and_the_rest_keep_their_place(self) -> None:
        # Placed beside artists and genres they cost qwen3.5:9b genres it had kept before.
        required = self.filter_set(model_schema(fake_registry()))["required"]
        assert isinstance(required, list)
        self.assertEqual(required[:3], ["artists", "exclude_artists", "genres"])
        self.assertEqual(required[-2:], ["exclude_genres", "albums"])

    def test_scope_is_required_and_the_rest_of_the_answer_is_not(self) -> None:
        self.assertEqual(model_schema(fake_registry())["required"], ["action", "scope"])

    def test_song_length_stands_where_the_two_seconds_fields_were(self) -> None:
        properties = self.filter_set(model_schema(fake_registry()))["properties"]
        assert isinstance(properties, dict)
        names = list(properties)
        self.assertNotIn("min_seconds", names)
        self.assertNotIn("max_seconds", names)
        self.assertEqual(names.index("song_length"), names.index("exclude_played_days") + 1)
        self.assertLess(names.index("song_length"), names.index("total_length"))

    def test_the_model_may_answer_null_for_limit(self) -> None:
        properties = self.filter_set(model_schema(fake_registry()))["properties"]
        assert isinstance(properties, dict)
        limit = properties["limit"]
        assert isinstance(limit, dict)
        self.assertEqual(limit["anyOf"][1], {"type": "null"})
        self.assertEqual(limit["anyOf"][0]["maximum"], FilterSet().limit)

    def test_validation_keeps_its_own_schema(self) -> None:
        model_schema(fake_registry())
        defs = Interpretation.model_json_schema()["$defs"]
        self.assertIn("sound", defs["FilterSet"]["properties"])
        self.assertIn("tempo_min", defs["FilterSet"]["properties"])
        self.assertNotIn("required", defs["FilterSet"])

    def test_an_off_filter_sent_anyway_is_still_refused(self) -> None:
        sent = {
            "tempo_min": '{"tempo_min": 110, "tempo_max": 130}',
            "tempo_compared": '{"tempo_compared": "faster"}',
            "energy": '{"energy": "high"}',
            "energy_compared": '{"energy_compared": "calmer"}',
            "sound": '{"sound": "mellow piano"}',
        }
        capabilities = fake_registry()
        for name, filters in sent.items():
            with self.subTest(name=name):
                parsed = parse_model_output(f'{{"action": "search", "filters": {filters}}}')
                assert isinstance(parsed, Interpretation)
                result = to_intent(parsed, [], capabilities)
                assert isinstance(result, Reply)
                self.assertEqual(result.action, "unsupported")
                self.assertIn(name, result.explanation)

    def test_validation_still_accepts_omitted_keys_and_sound(self) -> None:
        result = parse_model_output('{"action": "search", "filters": {"genres": ["Rock"]}}')
        assert isinstance(result, Interpretation)
        self.assertEqual(result.filters.exclude_artists, [])
        self.assertIsNone(result.filters.max_seconds)
        result = parse_model_output('{"action": "search", "filters": {"sound": "mellow piano"}}')
        assert isinstance(result, Interpretation)
        self.assertEqual(result.filters.sound, "mellow piano")

    def test_a_failed_reply_logs_its_validation_error_at_debug(self) -> None:
        with self.assertLogs("uvicorn.error", level="DEBUG") as logs:
            result = parse_model_output('{"action": "dance"}')
        self.assertIsInstance(result, Reply)
        self.assertEqual(len(logs.records), 1)
        self.assertEqual(logs.records[0].levelname, "DEBUG")
        self.assertIn("action", logs.output[0])

    def test_validation_error_text(self) -> None:
        self.assertIsNone(validation_error('{"action": "pause"}'))
        error = validation_error('{"action": "dance"}')
        assert error is not None
        self.assertIn("action", error)
        self.assertIn("json_invalid", str(validation_error("not json")))
        self.assertEqual(validation_error("  "), "No JSON object found")


if __name__ == "__main__":
    unittest.main()

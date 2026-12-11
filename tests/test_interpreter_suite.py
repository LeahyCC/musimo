"""The 2A interpreter suite in evals/interpreter is labelled data, not code, so these checks keep
the labels honest: every expected filter is one the engine contract accepts, every song a case
names is in the generated library, a follow-up's kept fields really are the previous request's,
and a held-out file, when there is one, still matches its seal. They never read a model or score
one. tests/test_interpreter_replay.py checks that every case can be passed at all.

Suite version 2 folded version 1's opened held-out cases into dev.json on 8 December 2026, and a
new heldout.json was written and sealed the same day. A failure on a held-out case names only the
case id and the check, so no prompt or label reaches the output, and no held-out prompt may repeat
a development one.

practice.json, added on 9 December 2026, is a third set that prompt work runs as often as it likes
and never reads. Its cases are checked the same way as the held-out ones: a failure names only the
case id and the check, and no practice prompt may repeat a development or held-out one.
"""

import hashlib
import json
import re
import unittest
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path
from typing import TypedDict, cast

from backend.library.engine_contract import Filters
from backend.library.genres import matches_genres

SUITE = Path(__file__).resolve().parent.parent / "evals" / "interpreter"

ACTIONS = {"search", "pause", "resume", "skip", "clarify", "unsupported", "edit"}
SCOPES = {"library", "proposal", "queue"}
FAULTS = {
    "timeout",
    "malformed",
    "schema",
    "truncated",
    "invented_id",
    "offline",
    "truncated_history",
}
OUTCOMES = {"template", "retry", "control"}
RECIPES = {"tempo_energy", "sound"}
COVERS = {
    "entity",
    "ambiguous",
    "genre",
    "duration",
    "song-length",
    "boundary",
    "negation",
    "similar",
    "queue",
    "transport",
    "follow-up",
    "edit",
    "year",
    "history",
    "favourites",
    "count",
    "out-of-scope",
    "mutation-guard",
    "injection",
    "outage",
    "recipes",
}
# Fields whose expected entries may list spellings as "a|b|c", any one of which matches.
SPELLED = {"artists", "exclude_artists", "albums", "genres", "exclude_genres"}


class Edit(TypedDict, total=False):
    kind: str
    count: int
    pinned: list[str]
    ids: list[str]


class Expect(TypedDict, total=False):
    action: str
    scope: str
    filters: dict[str, object]
    keeps: list[str]
    drops: list[str]
    songs: list[str]
    edit: Edit
    outcome: list[str]
    ambiguous: bool
    note: str


class Previous(TypedDict):
    prompt: str
    scope: str
    filters: dict[str, object]
    songs: list[str]


class Case(TypedDict, total=False):
    id: str
    covers: list[str]
    prompt: str
    playing: str
    paused: bool
    queue: list[str]
    recipes: list[str]
    previous: Previous
    fault: str
    expect: Expect


class Split(TypedDict):
    suite: str
    version: int
    split: str
    cases: list[Case]


class Seal(TypedDict):
    file: str
    sha256: str
    cases: int
    sealed: str
    note: str


def read(name: str) -> object:
    with (SUITE / name).open(encoding="utf-8") as handle:
        return cast(object, json.load(handle))


def digest(name: str) -> str:
    """The SHA-256 of the file's parsed content, so a formatter's whitespace cannot break the
    seal while any change to a case or label does."""
    canonical = json.dumps(read(name), sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def first_spelling(filters: dict[str, object]) -> dict[str, object]:
    """The filters as one concrete intent, taking the first spelling of each alternative."""
    out = dict(filters)
    for name in SPELLED & out.keys():
        values = out[name]
        assert isinstance(values, list)
        out[name] = [str(value).split("|")[0] for value in values]
    return out


def spoken(text: str) -> str:
    """Text as it is compared for a title: lower case, with punctuation and spacing dropped."""
    return " ".join("".join(c if c.isalnum() else " " for c in text.casefold()).split())


def matches(expected: object, given: object) -> bool:
    """A previous request's value against an expected one, allowing listed spellings."""
    if isinstance(expected, list) and isinstance(given, list):
        if len(expected) != len(given):
            return False
        # Lists compare as sets: each given value uses up one expected entry it spells.
        left = [{part.casefold() for part in str(item).split("|")} for item in expected]
        for value in given:
            hit = next((each for each in left if str(value).casefold() in each), None)
            if hit is None:
                return False
            left.remove(hit)
        return True
    return expected == given


def wording(prompt: str) -> str:
    """A prompt with case, spacing and punctuation ignored."""
    return " ".join(re.sub(r"[^\w\s]", " ", prompt.casefold()).split())


HELDOUT = SUITE / "heldout.json"
SEAL = SUITE / "seal.json"
PRACTICE = SUITE / "practice.json"
PRACTICE_SEAL = SUITE / "practice.seal.json"
# The splits prompt work never reads. A failure on one of their cases names only the id and check.
UNREAD = {"heldout", "practice"}
# Only the splits that exist, so the held-out and practice checks skip, and say why, if a file is
# gone.
SPLITS: dict[str, Split] = {
    name: cast(Split, read(f"{name}.json"))
    for name in ("dev", "heldout", "practice")
    if (SUITE / f"{name}.json").exists()
}
# Each split's id letter. The development split keeps version 1's held-out ids (h001 to h056), so
# a run can still be read against the 8 December 2026 results.
PREFIXES = {"dev": ("d", "h"), "heldout": ("h",), "practice": ("p",)}
SONGS = {
    str(song["key"]): song
    for song in cast(dict[str, list[dict[str, object]]], read("library.json"))["songs"]
}
LIBRARY = set(SONGS)
CASES = [(split, case) for split, data in SPLITS.items() for case in data["cases"]]


class InterpreterSuiteTests(unittest.TestCase):
    @contextmanager
    def checking(self, split: str, case: Case, check: str, **shown: object) -> Iterator[None]:
        """One check on one case. A held-out or practice failure names only the case id and the
        check, so no prompt or label reaches the output. A development failure shows everything."""
        if split not in UNREAD:
            with self.subTest(case=case.get("id"), check=check, **shown):
                yield
            return
        with self.subTest(case=case.get("id"), check=check):
            try:
                yield
            except Exception:
                raise AssertionError(f"{case.get('id')} failed: {check}") from None

    def test_the_split_sizes_are_the_ones_signed_off(self) -> None:
        dev = len(SPLITS["dev"]["cases"])
        # docs/v2-gates.md signed off about 70 development and about 50 held-out cases. Version 2
        # is version 1's 72 development and 56 opened held-out cases in one file, plus the eight
        # added on 8 December 2026 for albums and left-out genres.
        self.assertTrue(120 <= dev <= 150, dev)
        if "heldout" in SPLITS:
            held = len(SPLITS["heldout"]["cases"])
            self.assertTrue(45 <= held <= 60, held)
        if "practice" in SPLITS:
            # About 100, agreed by Colin on 9 December 2026.
            practice = len(SPLITS["practice"]["cases"])
            self.assertTrue(90 <= practice <= 110, practice)

    def test_ids_are_unique_and_name_their_split(self) -> None:
        seen: set[str] = set()
        for split, case in CASES:
            self.assertNotIn(case["id"], seen)
            seen.add(case["id"])
            self.assertTrue(case["id"].startswith(PREFIXES[split]), case["id"])

    def test_every_case_uses_only_the_documented_fields(self) -> None:
        for split, case in CASES:
            with self.checking(split, case, "documented fields"):
                self.assertLessEqual({"id", "covers", "prompt", "expect"}, case.keys())
                self.assertTrue({"action", "outcome"} & case["expect"].keys())
                self.assertLessEqual(case.keys(), Case.__annotations__.keys())
                self.assertLessEqual(case["expect"].keys(), Expect.__annotations__.keys())
                self.assertTrue(case["prompt"].strip())
                self.assertTrue(case["covers"])
                self.assertLessEqual(set(case["covers"]), COVERS)
                self.assertLessEqual(set(case.get("recipes", [])), RECIPES)
                if "previous" in case:
                    self.assertEqual(case["previous"].keys(), Previous.__annotations__.keys())

    def test_expected_filters_are_ones_the_engine_contract_accepts(self) -> None:
        for split, case in CASES:
            with self.checking(split, case, "contract filters"):
                Filters.model_validate(first_spelling(case["expect"].get("filters", {})))
                if "previous" in case:
                    Filters.model_validate(case["previous"]["filters"])
                    self.assertIn(case["previous"]["scope"], SCOPES)

    def test_actions_scopes_and_outages_are_consistent(self) -> None:
        for split, case in CASES:
            expect = case["expect"]
            with self.checking(split, case, "actions, scopes and outages"):
                if "fault" in case:
                    self.assertIn(case["fault"], FAULTS)
                if "outcome" in expect:
                    # An outage is scored by the reply it ends in, not by an interpretation.
                    self.assertIn("fault", case)
                    self.assertNotIn("action", expect)
                    self.assertLessEqual(set(expect["outcome"]), OUTCOMES)
                    continue
                self.assertIn(expect["action"], ACTIONS)
                self.assertIn(expect.get("scope", "library"), SCOPES)
                # A question is right only where the request is truly ambiguous, and there it is
                # the only right answer.
                self.assertEqual(expect["action"] == "clarify", expect.get("ambiguous", False))
                if expect.get("scope") == "proposal":
                    # A list to narrow, or named songs: `to_intent` answers those as a preview
                    # of just them, in scope proposal.
                    self.assertTrue("previous" in case or expect.get("songs"))
                if expect.get("scope") == "queue":
                    self.assertTrue(case.get("queue"))
                if expect["action"] in {"pause", "resume", "skip"}:
                    self.assertIn("playing", case)
                if expect["action"] not in {"search", "edit"}:
                    # A question, a refusal or a transport command carries no search.
                    self.assertFalse(expect.get("filters") or expect.get("songs"))
                if expect["action"] == "edit":
                    self.assertFalse(expect.get("filters"))

    def test_every_genre_label_leads_with_a_spelling_the_engine_matches(self) -> None:
        tags = [(str(song["genre"]),) for song in SONGS.values()]
        for split, case in CASES:
            filters = case["expect"].get("filters", {})
            named = [
                *cast(list[str], filters.get("genres", [])),
                *cast(list[str], filters.get("exclude_genres", [])),
            ]
            for genre in named:
                first = str(genre).split("|")[0]
                with self.checking(split, case, "genre spelling", genre=first):
                    self.assertTrue(any(matches_genres((first,), tag) for tag in tags))

    def test_songs_named_anywhere_are_in_the_library(self) -> None:
        for split, case in CASES:
            expect = case["expect"]
            edit = expect.get("edit", Edit())
            named = [
                *([case["playing"]] if "playing" in case else []),
                *case.get("queue", []),
                *expect.get("songs", []),
                *edit.get("pinned", []),
                *edit.get("ids", []),
                *(case["previous"]["songs"] if "previous" in case else []),
            ]
            with self.checking(split, case, "songs in the library"):
                self.assertLessEqual(set(named), LIBRARY)

    def test_a_named_song_is_one_the_request_names_or_the_model_is_shown(self) -> None:
        # The model never sees the library. It can name a song only by a title the request
        # says, or by copying one it is shown: the playing song, the open list or the queue.
        # h047 asked for a song by describing it, so no model could pass it. The replay test
        # could not tell, because it builds its answer from the label.
        for split, case in CASES:
            shown = {
                *([case["playing"]] if "playing" in case else []),
                *case.get("queue", []),
                *(case["previous"]["songs"] if "previous" in case else []),
            }
            said = spoken(case.get("prompt", ""))
            for key in case["expect"].get("songs", []):
                with self.checking(split, case, "named song is said or shown"):
                    self.assertTrue(key in shown or spoken(str(SONGS[key]["title"])) in said)

    def test_edits_name_songs_from_the_open_list(self) -> None:
        for split, case in CASES:
            expect = case["expect"]
            if expect.get("action") != "edit":
                continue
            with self.checking(split, case, "edit songs"):
                listed = set(case["previous"]["songs"])
                edit = expect["edit"]
                self.assertIn(edit["kind"], {"another", "add", "remove"})
                self.assertLessEqual(set(edit.get("pinned", [])), listed)
                self.assertLessEqual(set(edit.get("ids", [])), listed)
                if edit["kind"] == "add":
                    self.assertGreaterEqual(edit["count"], 1)
                # Pinned songs keep the card's order.
                pinned = edit.get("pinned", [])
                self.assertEqual(
                    pinned, [song for song in case["previous"]["songs"] if song in pinned]
                )

    def test_a_follow_up_keeps_what_the_previous_request_had(self) -> None:
        for split, case in CASES:
            expect = case["expect"]
            if "previous" not in case or expect.get("action") != "search":
                continue
            with self.checking(split, case, "follow-up state"):
                before = case["previous"]["filters"]
                after = expect.get("filters", {})
                # Every earlier filter is kept, changed or withdrawn on purpose, never just lost.
                for name in before:
                    self.assertTrue(name in after or name in expect.get("drops", []), name)
                for name in expect.get("drops", []):
                    self.assertIn(name, before)
                    self.assertNotIn(name, after)
                for name in expect.get("keeps", []):
                    self.assertIn(name, before)
                    self.assertIn(name, after)
                    self.assertTrue(matches(after[name], before[name]), name)

    def test_every_area_is_in_every_split(self) -> None:
        # With heldout.json and practice.json beside dev.json this checks all three.
        for split, data in SPLITS.items():
            covered = {tag for case in data["cases"] for tag in case["covers"]}
            with self.subTest(split=split):
                self.assertEqual(covered, COVERS)

    def test_a_held_out_file_matches_its_seal(self) -> None:
        if not HELDOUT.exists():
            # A seal left behind with no file to match would read as a sealed set.
            self.assertFalse(SEAL.exists(), "seal.json is there but heldout.json is not")
            self.skipTest("There is no heldout.json.")
        self.assertTrue(SEAL.exists(), "heldout.json has no seal.json beside it")
        seal = cast(Seal, read("seal.json"))
        self.assertEqual(digest(seal["file"]), seal["sha256"])
        self.assertEqual(len(SPLITS["heldout"]["cases"]), seal["cases"])

    def test_no_held_out_prompt_repeats_a_development_prompt(self) -> None:
        # Prompt work reads dev.json. A held-out prompt that is a development one, give or take
        # case, spacing and punctuation, is a case the prompt has already been tuned on.
        if "heldout" not in SPLITS:
            self.skipTest("There is no heldout.json.")
        seen = {wording(case["prompt"]) for case in SPLITS["dev"]["cases"]}
        repeated = [
            case["id"] for case in SPLITS["heldout"]["cases"] if wording(case["prompt"]) in seen
        ]
        # Ids only: a held-out prompt must not reach the output.
        self.assertEqual(repeated, [])

    def test_a_practice_file_matches_its_seal(self) -> None:
        # Practice runs are not limited. The seal is there so any later edit to a case shows.
        if not PRACTICE.exists():
            self.assertFalse(PRACTICE_SEAL.exists(), "practice.seal.json is there but not the file")
            self.skipTest("There is no practice.json.")
        self.assertTrue(PRACTICE_SEAL.exists(), "practice.json has no practice.seal.json beside it")
        seal = cast(Seal, read("practice.seal.json"))
        self.assertEqual(seal["file"], "practice.json")
        self.assertEqual(digest(seal["file"]), seal["sha256"])
        self.assertEqual(len(SPLITS["practice"]["cases"]), seal["cases"])

    def test_no_practice_prompt_repeats_a_development_or_held_out_prompt(self) -> None:
        # The practice set predicts the held-out score on requests nobody tuned on, so none of
        # its prompts may be one prompt work has read, or one the held-out set already asks.
        if "practice" not in SPLITS:
            self.skipTest("There is no practice.json.")
        seen = {
            wording(case["prompt"])
            for name in ("dev", "heldout")
            if name in SPLITS
            for case in SPLITS[name]["cases"]
        }
        repeated = [
            case["id"] for case in SPLITS["practice"]["cases"] if wording(case["prompt"]) in seen
        ]
        # Ids only: a practice prompt must not reach the output.
        self.assertEqual(repeated, [])


if __name__ == "__main__":
    unittest.main()

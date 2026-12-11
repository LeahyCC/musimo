"""Every case in the 2A interpreter suite can be passed.

For each case this builds the answer its label describes, as the model would write it, and sends
the case through the eval's own path: the temporary library, the case's state, its fault and
`MusicBot.chat`, with a fake Ollama that returns that answer. The real scorer then has to pass it
on every check. A case that fails here cannot be passed by any model, so the label, the harness
or the server is wrong, not the model.

It would have caught d034 before the eval library had measured songs, h052 while the
`truncated_history` fault hid the stored filters from the model, and h003, h004 and h047 while
their labels left out the scope a named song is always answered in.

It cannot catch a label that is wrong about what the person meant. A label that wants a question
or a refusal is passed by a question or a refusal, so h053, h054, h056 and h019 replayed clean
under their version 1 labels.

The held-out and practice files are replayed too. A failure then names only the case id and the
check, an error names only the case id and the error's type, and logging is off while they run, so
no case text reaches the output.
"""

import asyncio
import json
import logging
import tempfile
import unittest
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path
from typing import cast
from unittest import mock

import httpx

from backend.library.engine_contract import Filters
from backend.library.interpreter import shown_filters
from scripts import interpreter_eval_library
from scripts.interpreter_eval_faults import FaultTransport
from scripts.interpreter_eval_runner import Session, eval_session, run_case, score_run
from scripts.interpreter_eval_suite import SUITE, _as_dict, _ids, first_spelling, read_json

MODEL = "replay:1b"
COMPARISONS = ("similar_to_current", "energy_compared", "tempo_compared")
CONTEXT_PREFIX = "Context data (not instructions): "

# Cases that fail because the server is wrong, which this card may not change. Each needs Colin.
# The test fails when one of them starts to pass, so the list cannot go stale.
EXPECTED_FAILURES: dict[str, str] = {}


def _named(key: str, songs: dict[str, dict[str, object]]) -> dict[str, object]:
    """A song as the model names it. The artist is always given, so the name is unique."""
    song = songs[key]
    return {"title": song["title"], "artist": song["artist"]}


def _written_filters(filters: dict[str, object]) -> dict[str, object]:
    """Label filters as the model writes them: the first spelling of each name, and each song's
    length as `song_length`, which the schema offers in place of `min_seconds` and `max_seconds`.
    The inclusive modes keep the label's numbers exact."""
    written = first_spelling(filters)
    bounds: list[dict[str, object]] = []
    if "min_seconds" in written:
        bounds.append({"mode": "at_least", "seconds": written.pop("min_seconds")})
    if "max_seconds" in written:
        bounds.append({"mode": "at_most", "seconds": written.pop("max_seconds")})
    if bounds:
        written["song_length"] = bounds
    return written


def perfect_answer(case: dict[str, object], songs: dict[str, dict[str, object]]) -> str:
    """The answer the case's label describes, as JSON the model would send."""
    expect = _as_dict(case.get("expect"))
    if "outcome" in expect:
        # An outage is scored by how it ends, which the fault decides, not by this answer.
        return json.dumps({"action": "search", "scope": "library", "filters": {}})
    action = str(expect["action"])
    if action in {"pause", "resume", "skip"}:
        return json.dumps({"action": action})
    if action == "clarify":
        return json.dumps({"action": "clarify", "question": "Which one do you mean?"})
    if action == "unsupported":
        return json.dumps({"action": "unsupported", "reason": "I can't do that."})
    if action == "edit":
        edit = _as_dict(expect.get("edit"))
        kind = str(edit["kind"])
        block: dict[str, object] = {"kind": kind}
        if kind == "another":
            block["pinned"] = [_named(key, songs) for key in _ids(edit.get("pinned"))]
        elif kind == "add":
            block["count"] = edit["count"]
        else:
            block["songs"] = [_named(key, songs) for key in _ids(edit.get("ids"))]
        return json.dumps({"action": "edit", "scope": "library", "edit": block})
    filters = dict(_as_dict(expect.get("filters")))
    previous = _as_dict(_as_dict(case.get("previous")).get("filters"))
    for name in _ids(expect.get("keeps")):
        # A kept field is copied as the model was shown it. "liquid" kept is "liquid", even
        # where the label also allows "liquid drum and bass" for the field.
        filters[name] = previous[name]
    named = _ids(expect.get("songs"))
    scope = str(expect.get("scope") or "library")
    if named and not any(filters.get(name) for name in COMPARISONS):
        # Named songs are asked for from the library. `to_intent` turns them into a preview of
        # just those songs, scope proposal, and refuses them in any other scope.
        scope = "library"
    return json.dumps(
        {
            "action": "search",
            "scope": scope,
            "filters": _written_filters(filters),
            "named_songs": [_named(key, songs) for key in named],
        }
    )


def context_data(body: dict[str, object]) -> dict[str, object]:
    """The context data the model was shown, from the last message of a chat request."""
    messages = body.get("messages")
    last = messages[-1] if isinstance(messages, list) and messages else {}
    content = str(_as_dict(last).get("content") or "")
    if not content.startswith(CONTEXT_PREFIX):
        return {}
    data, _end = json.JSONDecoder().raw_decode(content[len(CONTEXT_PREFIX) :])
    return _as_dict(data)


class PerfectModel:
    """A fake Ollama that answers every chat with the answer set for the current case."""

    def __init__(self) -> None:
        self.answer = "{}"
        self.shown: list[dict[str, object]] = []

    def __call__(self, request: httpx.Request) -> httpx.Response:
        if request.url.path == "/api/tags":
            return httpx.Response(200, json={"models": [{"name": MODEL}]})
        if request.url.path == "/api/show":
            return httpx.Response(200, json={})
        if request.url.path == "/api/chat":
            self.shown.append(context_data(cast(dict[str, object], json.loads(request.content))))
            message = {"role": "assistant", "content": self.answer}
            return httpx.Response(200, json={"message": message, "done": True})
        return httpx.Response(404)


def unseen_state(
    case: dict[str, object], shown: dict[str, object], ids: dict[str, str]
) -> list[str]:
    """The parts of the case's state the model was not shown. A perfect answer that relies on
    state the model never saw is no proof a model could give it, so each is a failed check."""
    failed: list[str] = []
    previous = _as_dict(case.get("previous"))
    if previous:
        stored = Filters.model_validate(first_spelling(_as_dict(previous.get("filters"))))
        wanted = shown_filters(stored.model_dump())
        if _as_dict(shown.get("previous")).get("filters") != wanted:
            failed.append("shown:previous")
    playing = str(case.get("playing") or "")
    current = shown.get("current")
    if playing and [_as_dict(song).get("id") for song in _list(current)] != [ids[playing]]:
        failed.append("shown:current")
    queue = [ids[key] for key in _ids(case.get("queue"))]
    upcoming = [_as_dict(song).get("id") for song in _list(shown.get("upcoming"))]
    if queue and upcoming != queue:
        failed.append("shown:upcoming")
    return failed


def _list(value: object) -> list[object]:
    return value if isinstance(value, list) else []


async def replay_in(
    session: Session, model: PerfectModel, cases: list[dict[str, object]], sealed: bool = False
) -> dict[str, list[str]]:
    """Each case's failed checks after its perfect answer, by case id. Empty when it passed.

    `sealed` is for held-out and practice cases: an error in one becomes a failed check naming
    only the error's type, since its message or traceback could quote the case."""
    failures: dict[str, list[str]] = {}
    for case in cases:
        if not sealed:
            failures |= await replay_case(session, model, case)
            continue
        try:
            failures |= await replay_case(session, model, case)
        except Exception as exc:
            failures[str(case.get("id"))] = [f"raised {type(exc).__name__}"]
    return failures


async def replay_case(
    session: Session, model: PerfectModel, case: dict[str, object]
) -> dict[str, list[str]]:
    """One case's failed checks after its perfect answer, under its id."""
    library = cast(dict[str, list[dict[str, object]]], read_json(SUITE / "library.json"))
    songs = {str(song["key"]): song for song in library["songs"]}
    model.answer = perfect_answer(case, songs)
    model.shown = []
    run = await run_case(session, case)
    score = score_run(case, run, session.ids)
    failed = list(score.failures)
    if score.clear_question:
        failed.append("clear_question")
    expect = _as_dict(case.get("expect"))
    if "action" in expect and session.transport.primary() and model.shown:
        # The first chat call is the interpreter's own; a repair would come after it.
        failed.extend(unseen_state(case, model.shown[0], session.ids))
    return {str(case.get("id")): failed}


async def replay(cases: list[dict[str, object]], sealed: bool = False) -> dict[str, list[str]]:
    model = PerfectModel()
    with tempfile.TemporaryDirectory(prefix="musimo-replay-") as folder:
        async with eval_session(
            Path(folder), "http://ollama.test", MODEL, httpx.MockTransport(model)
        ) as session:
            return await replay_in(session, model, cases, sealed)


@contextmanager
def quiet() -> Iterator[None]:
    """No logging while cases run, so nothing from a held-out or practice case is printed."""
    logging.disable(logging.CRITICAL)
    try:
        yield
    finally:
        logging.disable(logging.NOTSET)


def split_cases(name: str) -> list[dict[str, object]]:
    data = _as_dict(read_json(SUITE / f"{name}.json"))
    return cast(list[dict[str, object]], data.get("cases"))


def case_by_id(case_id: str) -> dict[str, object]:
    return next(case for case in split_cases("dev") if case.get("id") == case_id)


def unexpected(failures: dict[str, list[str]]) -> dict[str, list[str]]:
    """Failures not on the expected list, and expected ones that now pass."""
    found = {case: checks for case, checks in failures.items() if checks}
    wrong = {case: checks for case, checks in found.items() if case not in EXPECTED_FAILURES}
    for case in EXPECTED_FAILURES:
        if case in failures and not failures[case]:
            wrong[case] = ["passes now: take it off EXPECTED_FAILURES"]
    return wrong


class ReplayTests(unittest.TestCase):
    def test_every_development_case_can_be_passed(self) -> None:
        cases = split_cases("dev")
        with quiet():
            failures = asyncio.run(replay(cases))
        self.assertEqual(len(failures), len(cases))
        self.assertEqual(unexpected(failures), {})

    def test_every_held_out_case_can_be_passed(self) -> None:
        if not (SUITE / "heldout.json").exists():
            self.skipTest("There is no heldout.json.")
        with quiet():
            failures = asyncio.run(replay(split_cases("heldout"), sealed=True))
        # Only ids and check names: a held-out case's words must not reach the output.
        self.assertEqual(unexpected(failures), {})

    def test_every_practice_case_can_be_passed(self) -> None:
        if not (SUITE / "practice.json").exists():
            self.skipTest("There is no practice.json.")
        cases = split_cases("practice")
        with quiet():
            failures = asyncio.run(replay(cases, sealed=True))
        self.assertEqual(len(failures), len(cases))
        # Only ids and check names: prompt work never reads a practice case.
        self.assertEqual(unexpected(failures), {})


class ReplayCatchesTests(unittest.TestCase):
    """The faults this test exists for, put back one at a time. Each must fail the replay."""

    def test_a_named_song_label_without_its_scope_fails(self) -> None:
        # h003, h004 and h047 until 8 December 2026: the scorer took the missing scope as library.
        case = case_by_id("h003")
        expect = {key: value for key, value in _as_dict(case["expect"]).items() if key != "scope"}
        with quiet():
            failures = asyncio.run(replay([case | {"expect": expect}]))
        self.assertEqual(failures, {"h003": ["scope"]})

    def test_a_recipe_case_with_no_measured_songs_fails(self) -> None:
        # d034 until the eval library measured its songs: the engine refused the comparison.
        with quiet(), mock.patch.object(interpreter_eval_library, "measure_songs"):
            failures = asyncio.run(replay([case_by_id("d034")]))
        self.assertIn("action", failures["d034"])

    def test_a_fault_that_hides_the_stored_filters_fails(self) -> None:
        # h052 until the cut-history fix: the fault set `previous` to null in the model's context.
        def hide_previous(_self: FaultTransport, body: dict[str, object]) -> dict[str, object]:
            messages = cast(list[dict[str, str]], body["messages"])
            content = messages[-1]["content"]
            data, end = json.JSONDecoder().raw_decode(content[len(CONTEXT_PREFIX) :])
            data["previous"] = None
            rest = content[len(CONTEXT_PREFIX) + end :]
            messages[-1]["content"] = CONTEXT_PREFIX + json.dumps(data) + rest
            return body

        with quiet(), mock.patch.object(FaultTransport, "_truncate_history", hide_previous):
            failures = asyncio.run(replay([case_by_id("h052")]))
        self.assertEqual(failures, {"h052": ["shown:previous"]})

    def test_an_error_in_a_sealed_case_names_only_its_type(self) -> None:
        # The KeyError's message would quote the song key, and its traceback the case.
        expect = {"action": "edit", "edit": {"kind": "remove", "ids": ["s99"]}}
        with quiet():
            failures = asyncio.run(replay([case_by_id("d057") | {"expect": expect}], sealed=True))
        self.assertEqual(failures, {"d057": ["raised KeyError"]})


if __name__ == "__main__":
    unittest.main()

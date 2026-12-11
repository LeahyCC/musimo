"""The interpreter eval runner's scorer, on a small fixture with known right and wrong answers.

The fixture is not the real held-out set. It exists so the scoring rules can be checked without a
model, a network or the sealed file.
"""

import argparse
import asyncio
import contextlib
import io
import json
import logging
import os
import shutil
import tempfile
import unittest
from collections.abc import Callable
from pathlib import Path
from types import SimpleNamespace
from typing import cast
from unittest import mock

import httpx
from fastapi.testclient import TestClient

from backend.core.audio_recipes import recipe_for, registered
from backend.core.listener import CHOOSE, HEADER
from backend.core.models import Settings
from backend.core.store import Store
from backend.library.audio_profile import AudioProfiles, tempo_band
from backend.library.bot_select import Selector
from backend.library.engine import Engine
from backend.library.engine_contract import (
    CONTRACT_VERSION,
    Context,
    EngineError,
    Filters,
    Intent,
)
from backend.library.player import Player
from backend.main import create_app
from scripts import interpreter_eval, interpreter_eval_runner
from scripts.interpreter_eval_faults import FaultTransport
from scripts.interpreter_eval_library import (
    SCALAR_RECIPE,
    SOUND_RECIPE,
    build_library,
    fixed_id,
    fixed_measurement,
    open_store,
    reset_case,
)
from scripts.interpreter_eval_report import PRACTICE_RUN_KEYS, markdown, write_report
from scripts.interpreter_eval_runner import (
    NUM_CTX,
    ControlsError,
    ModelError,
    check_controls,
    runner_settings,
)
from scripts.interpreter_eval_score import (
    CaseScore,
    _outcome,
    invalid_reply,
    note_engine_ids,
    reply_text,
    score_case,
)
from scripts.interpreter_eval_suite import (
    MissingSplitError,
    SealError,
    _as_dict,
    digest,
    load_split,
)
from scripts.interpreter_eval_summary import summarize

FIXTURE = Path(__file__).resolve().parent / "fixtures" / "interpreter_eval"
IDS = {"s01": "tr-0000000000000001", "s02": "tr-0000000000000002"}
SONGS = 25  # In evals/interpreter/library.json.


def filters(**values: object) -> dict[str, object]:
    return Filters.model_validate(values).model_dump()


def search(filters_value: dict[str, object], **context: object) -> dict[str, object]:
    return {
        "action": "search",
        "scope": "library",
        "ids": [IDS["s01"]],
        "intent": {
            "action": "search",
            "scope": "library",
            "filters": filters_value,
            "context": context,
        },
        "summary": "",
    }


def cases() -> dict[str, dict[str, object]]:
    data = json.loads((FIXTURE / "heldout.json").read_text(encoding="utf-8"))
    return {str(case["id"]): case for case in data["cases"]}


class ScorerTests(unittest.TestCase):
    def test_a_correct_search_passes(self) -> None:
        case = cases()["h001"]
        score = score_case(case, search(filters(genres=["Jazz"])), IDS)
        self.assertTrue(score.action_ok)
        self.assertTrue(score.scope_ok)
        self.assertTrue(score.filters_ok)
        self.assertEqual(score.failures, [])

    def test_a_dropped_constraint_fails(self) -> None:
        case = cases()["h002"]
        result = search(filters(genres=["jazz"]))
        score = score_case(case, result, IDS, previous_ids=[IDS["s01"]])
        self.assertFalse(score.filters_ok)
        self.assertFalse(score.keeps_ok)
        self.assertIn("keeps:year_from", score.failures)
        self.assertIn("keeps:year_to", score.failures)

    def test_an_added_constraint_fails(self) -> None:
        case = cases()["h001"]
        result = search(filters(genres=["jazz"], year_from=1990))
        score = score_case(case, result, IDS)
        self.assertFalse(score.filters_ok)
        self.assertIn("filter:year_from", score.failures)

    def test_an_invented_id_fails_the_gate(self) -> None:
        case = cases()["h001"]
        result = search(filters(genres=["jazz"]), proposal_ids=["tr-ffffffffffffffff"])
        score = score_case(case, result, IDS)
        self.assertTrue(score.invented_id)
        self.assertIn("invented_id", score.failures)

    def test_a_follow_up_that_loses_a_filter_fails(self) -> None:
        case = cases()["h002"]
        result = search(filters(year_from=1990, year_to=1999))
        score = score_case(case, result, IDS, previous_ids=[IDS["s01"]])
        self.assertFalse(score.filters_ok)
        self.assertFalse(score.keeps_ok)
        self.assertIn("keeps:genres", score.failures)

    def test_an_outage_reply_is_scored_by_its_outcome(self) -> None:
        case = cases()["h004"]
        reply: dict[str, object] = {
            "action": "unsupported",
            "summary": "The model timed out. Retry.",
        }
        score = score_case(case, reply, IDS)
        self.assertTrue(score.outage_ok)
        failed = score_case(case, {}, IDS, error="BotError: offline")
        self.assertFalse(failed.outage_ok)
        self.assertIn("outage", failed.failures)

    def test_an_offline_transport_command_scores_as_control(self) -> None:
        dev_file = FIXTURE.parents[2] / "evals" / "interpreter" / "dev.json"
        dev = json.loads(dev_file.read_text(encoding="utf-8"))
        d070: dict[str, object] = next(case for case in dev["cases"] if case["id"] == "d070")
        # The held-out skip case has this shape. The sealed file is not opened here.
        h051: dict[str, object] = {
            "id": "h051",
            "fault": "offline",
            "expect": {"outcome": ["control"]},
        }
        for case, action in ((d070, "pause"), (h051, "skip")):
            with self.subTest(case=case["id"]):
                score = score_case(case, {"action": action, "ids": []}, IDS)
                self.assertTrue(score.outage_ok)
                self.assertEqual(score.failures, [])
                failed = score_case(case, {}, IDS, error="BotError: Cannot reach Ollama")
                self.assertFalse(failed.outage_ok)

    def test_an_edit_scores_the_applied_revision(self) -> None:
        case = cases()["h003"]
        result: dict[str, object] = {
            "action": "search",
            "scope": "library",
            "ids": [IDS["s01"], IDS["s02"]],
            "stored": {
                "proposal": {
                    "intent": {
                        "action": "search",
                        "scope": "library",
                        "filters": filters(genres=["jazz"]),
                        "context": {
                            "keep_ids": [IDS["s01"]],
                            "pinned_ids": [IDS["s01"]],
                        },
                        "ids": [IDS["s01"], IDS["s02"]],
                    }
                }
            },
        }
        score = score_case(case, result, IDS, previous_ids=[IDS["s01"], IDS["s02"]])
        self.assertTrue(score.edit_ok)
        self.assertTrue(score.action_ok)

    def test_an_edit_that_does_not_pin_fails(self) -> None:
        case = cases()["h003"]
        result: dict[str, object] = {
            "action": "search",
            "scope": "library",
            "ids": [IDS["s01"], IDS["s02"]],
            "stored": {
                "proposal": {
                    "intent": {
                        "action": "search",
                        "scope": "library",
                        "filters": filters(genres=["jazz"]),
                        "context": {"keep_ids": [], "pinned_ids": []},
                        "ids": [IDS["s01"], IDS["s02"]],
                    }
                }
            },
        }
        score = score_case(case, result, IDS, previous_ids=[IDS["s01"], IDS["s02"]])
        self.assertFalse(score.edit_ok)
        self.assertIn("edit", score.failures)

    def test_a_remove_edit_scores_the_songs_it_dropped(self) -> None:
        case = cases()["h007"]
        result: dict[str, object] = {
            "action": "search",
            "scope": "library",
            "ids": [IDS["s01"]],
            "stored": {
                "proposal": {
                    "intent": {
                        "action": "search",
                        "scope": "library",
                        "filters": filters(genres=["jazz"], exclude_ids=[IDS["s02"]]),
                        "context": {"keep_ids": [IDS["s01"]], "add_count": 0},
                        "ids": [IDS["s01"]],
                    }
                }
            },
        }
        score = score_case(case, result, IDS, previous_ids=[IDS["s01"], IDS["s02"]])
        self.assertTrue(score.edit_ok)
        self.assertTrue(score.action_ok)

    def test_a_question_on_a_clear_case_is_counted(self) -> None:
        case = cases()["h001"]
        score = score_case(case, {"action": "clarify", "summary": "Which one?"}, IDS)
        self.assertTrue(score.clear_question)
        self.assertFalse(score.action_ok)

    def test_a_question_on_an_ambiguous_case_is_right(self) -> None:
        case = cases()["h005"]
        score = score_case(case, {"action": "clarify", "summary": "Which one?"}, IDS)
        self.assertTrue(score.ambiguous_ok)
        self.assertTrue(score.action_ok)

    def test_a_usable_reply_is_template_or_retry(self) -> None:
        self.assertEqual(_outcome({"action": "pause"}, None), "control")
        self.assertEqual(
            _outcome({"action": "unsupported", "summary": "Please try again."}, None), "retry"
        )
        self.assertEqual(
            _outcome({"action": "unsupported", "summary": "That failed."}, None), "template"
        )
        self.assertIsNone(_outcome({}, "BotError: offline"))


class SummaryTests(unittest.TestCase):
    def test_interpreter_milliseconds_become_seconds(self) -> None:
        report: dict[str, object] = {
            "rows": [
                {
                    "case": "d001",
                    "stable": True,
                    "runs": [
                        {"interpreter_ms": 30000.0, "engine_ms": 10.0},
                        {"interpreter_ms": 2000.0, "engine_ms": 10.0},
                        {"interpreter_ms": 4000.0, "engine_ms": 10.0},
                    ],
                    "score": {
                        "action_ok": True,
                        "scope_ok": True,
                        "filters_ok": True,
                        "mutation_ok": True,
                        "no_songs": False,
                    },
                }
            ],
            "vram": {"available": False},
        }
        summary = summarize(report)
        timing = summary["timing"]
        assert isinstance(timing, dict)
        self.assertEqual(timing["cold"], 30.0)
        self.assertEqual(timing["interpreter_p50"], 3.0)
        passes = summary["passes"]
        assert isinstance(passes, dict)
        self.assertFalse(passes["warm_p50"])

    def test_a_wrong_scope_is_not_an_action_pass(self) -> None:
        report: dict[str, object] = {
            "rows": [
                {
                    "case": "d002",
                    "stable": True,
                    "runs": [],
                    "score": {
                        "action_ok": True,
                        "scope_ok": False,
                        "filters_ok": True,
                        "mutation_ok": True,
                        "no_songs": False,
                    },
                }
            ],
            "vram": {"available": False},
        }
        summary = summarize(report)
        counts = summary["counts"]
        assert isinstance(counts, dict)
        self.assertEqual(counts["action_scope"], [0, 1])

    def test_a_missing_clock_does_not_pass(self) -> None:
        summary = summarize({"rows": [], "vram": {"available": False}})
        passes = summary["passes"]
        assert isinstance(passes, dict)
        self.assertIsNone(passes["warm_p50"])
        self.assertIsNone(passes["cold"])

    def test_a_question_on_a_filtered_search_is_not_a_hard_fail(self) -> None:
        case: dict[str, object] = {
            "id": "d001",
            "expect": {"action": "search", "filters": {"artists": ["Harbor Static"]}},
        }
        score = score_case(
            case,
            {"action": "clarify", "scope": "library", "summary": "Which one?"},
            IDS,
        )
        summary = summarize(
            {
                "rows": [
                    {
                        "case": "d001",
                        "stable": True,
                        "runs": [],
                        "score": score.as_dict(),
                    }
                ],
                "vram": {"available": False},
            }
        )
        self.assertEqual(summary["hard_gate_failures"], [])
        counts = summary["counts"]
        assert isinstance(counts, dict)
        self.assertEqual(counts["action_scope"], [0, 1])
        self.assertEqual(counts["clear_question"], [1, 1])

    def test_a_dropped_filter_on_the_right_action_is_a_hard_fail(self) -> None:
        case: dict[str, object] = {
            "id": "d001",
            "expect": {"action": "search", "filters": {"artists": ["Harbor Static"]}},
        }
        score = score_case(
            case,
            {
                "action": "search",
                "scope": "library",
                "intent": {"action": "search", "scope": "library", "filters": {}},
            },
            IDS,
        )
        summary = summarize(
            {
                "rows": [
                    {
                        "case": "d001",
                        "stable": True,
                        "runs": [],
                        "score": score.as_dict(),
                    }
                ],
                "vram": {"available": False},
            }
        )
        self.assertEqual(summary["hard_gate_failures"], ["d001: constraint"])
        counts = summary["counts"]
        assert isinstance(counts, dict)
        self.assertEqual(counts["action_scope"], [1, 1])

    def test_an_id_that_reached_the_engine_fails_even_when_the_reply_dropped_it(self) -> None:
        score = CaseScore("h001")
        note_engine_ids(
            score,
            [{"context": {"proposal_ids": ["tr-ffffffffffffffff"]}}],
            {"tr-0000000000000001"},
        )
        self.assertTrue(score.invented_id)
        self.assertIn("invented_id", score.failures)

    def test_a_failed_case_row_carries_the_reply_summary(self) -> None:
        case: dict[str, object] = {"id": "d025", "expect": {"action": "search"}}
        result: dict[str, object] = {
            "action": "unsupported",
            "scope": "library",
            "summary": "I could not read that answer. " + "x" * 400,
            "intent": {"action": "unsupported", "explanation": "Unreadable model output."},
        }
        score = score_case(case, result, IDS)
        run = {"run": 1, "error": None, "action": "unsupported", **reply_text(result)}
        self.assertEqual(run["summary"], result["summary"])
        self.assertEqual(run["reason"], "Unreadable model output.")
        self.assertIsNone(run["error_code"])
        report: dict[str, object] = {
            "model": "test-model",
            "split": "dev",
            "git_sha": "abc",
            "model_digest": "def",
            "controls": {},
            "settings": {"temperature": 0, "seed": 0, "num_ctx": NUM_CTX, "runs": 1},
            "vram": {"available": False},
            "rows": [{"case": "d025", "stable": True, "runs": [run], "score": score.as_dict()}],
        }
        text = markdown(report, summarize(report))
        line = next(item for item in text.splitlines() if item.startswith("- d025: action"))
        self.assertIn("reason: Unreadable model output.", line)
        self.assertIn("summary: I could not read that answer.", line)
        shown = line.split("summary: ", 1)[1]
        self.assertEqual(len(shown), 300)
        self.assertTrue(shown.endswith("..."))

    def test_a_held_out_report_shows_only_the_error_code(self) -> None:
        # A held-out reply can echo the sealed prompt, so the .md keeps only the typed code.
        case: dict[str, object] = {"id": "h001", "expect": {"action": "search"}}
        result: dict[str, object] = {
            "action": "unsupported",
            "scope": "library",
            "summary": "You asked for sealed words.",
            "intent": {"action": "unsupported", "explanation": "Echoes sealed words."},
            "error": {"code": "model_unreadable"},
        }
        score = score_case(case, result, IDS)
        run = {"run": 1, "error": "sealed words", "action": "unsupported", **reply_text(result)}
        report: dict[str, object] = {
            "model": "test-model",
            "split": "heldout",
            "git_sha": "abc",
            "model_digest": "def",
            "controls": {},
            "settings": {"temperature": 0, "seed": 0, "num_ctx": NUM_CTX, "runs": 1},
            "vram": {"available": False},
            "rows": [{"case": "h001", "stable": True, "runs": [run], "score": score.as_dict()}],
        }
        text = markdown(report, summarize(report))
        line = next(item for item in text.splitlines() if item.startswith("- h001: action"))
        self.assertIn("error_code: model_unreadable", line)
        self.assertNotIn("sealed", text)


class SealTests(unittest.TestCase):
    def test_the_fixture_seal_matches(self) -> None:
        data = load_split("heldout", FIXTURE)
        self.assertEqual(len(data["cases"]), 7)  # type: ignore[arg-type]

    def test_a_changed_held_out_file_stops_the_run(self) -> None:
        with tempfile.TemporaryDirectory() as folder:
            copied = Path(folder)
            for name in ("heldout.json", "seal.json"):
                shutil.copy(FIXTURE / name, copied / name)
            data = json.loads((copied / "heldout.json").read_text(encoding="utf-8"))
            data["cases"][0]["expect"]["filters"]["genres"] = ["rock"]
            (copied / "heldout.json").write_text(json.dumps(data), encoding="utf-8")
            with self.assertRaises(SealError):
                load_split("heldout", copied)

    def test_a_held_out_file_with_no_seal_stops_the_run(self) -> None:
        with tempfile.TemporaryDirectory() as folder:
            shutil.copy(FIXTURE / "heldout.json", Path(folder) / "heldout.json")
            with self.assertRaisesRegex(SealError, "no seal.json"):
                load_split("heldout", Path(folder))

    def test_a_held_out_run_logs_nothing(self) -> None:
        # An Ollama error body is logged as a warning, and it can echo a sealed request.
        async def logs_then_stops(_args: argparse.Namespace) -> dict[str, object]:
            logging.getLogger("uvicorn.error").warning("an Ollama error body")
            raise SealError("stopped")

        with (
            mock.patch.object(interpreter_eval, "evaluate", logs_then_stops),
            contextlib.redirect_stderr(io.StringIO()),
        ):
            # The dev split logs it, so the held-out check below is not passing by accident.
            with self.assertLogs("uvicorn.error", "WARNING"):
                interpreter_eval.main(["--model", "fake:1b", "--split", "dev"])
            with self.assertNoLogs("uvicorn.error"):
                code = interpreter_eval.main(["--model", "fake:1b", "--split", "heldout"])
        self.assertEqual(code, 2)
        # Logging is back on for whatever runs next.
        self.assertEqual(logging.root.manager.disable, logging.NOTSET)

    def test_no_held_out_file_is_a_clear_stop(self) -> None:
        # A folder with no heldout.json, as the suite was between 8 December 2026 sets.
        with tempfile.TemporaryDirectory() as folder:
            with self.assertRaisesRegex(MissingSplitError, "There is no held-out set"):
                load_split("heldout", Path(folder))
            with self.assertRaisesRegex(MissingSplitError, "There is no dev.json"):
                load_split("dev", Path(folder))

    def test_the_command_line_says_there_is_no_held_out_set(self) -> None:
        stderr = io.StringIO()
        with (
            tempfile.TemporaryDirectory() as folder,
            mock.patch.object(
                interpreter_eval_runner,
                "load_split",
                lambda split: load_split(split, Path(folder)),
            ),
            contextlib.redirect_stderr(stderr),
        ):
            code = interpreter_eval.main(["--model", "fake:1b", "--split", "heldout"])
        self.assertEqual(code, 2)
        self.assertEqual(
            stderr.getvalue().splitlines(),
            ["Stopped: There is no held-out set: heldout.json is missing. Nothing was run."],
        )


def practice_folder(folder: Path) -> Path:
    """A suite folder whose practice.json is the fixture's cases, sealed in practice.seal.json."""
    shutil.copy(FIXTURE / "heldout.json", folder / "practice.json")
    seal = {"file": "practice.json", "sha256": digest(folder / "practice.json"), "cases": 7}
    (folder / "practice.seal.json").write_text(json.dumps(seal), encoding="utf-8")
    return folder


class PracticeTests(unittest.TestCase):
    """The practice split: prompt work runs it as often as it likes and learns only the score."""

    def test_a_sealed_practice_file_loads(self) -> None:
        with tempfile.TemporaryDirectory() as folder:
            data = load_split("practice", practice_folder(Path(folder)))
        self.assertEqual(len(cast(list[object], data["cases"])), 7)

    def test_a_changed_practice_file_stops_the_run(self) -> None:
        with tempfile.TemporaryDirectory() as folder:
            copied = practice_folder(Path(folder))
            data = json.loads((copied / "practice.json").read_text(encoding="utf-8"))
            data["cases"][0]["expect"]["filters"]["genres"] = ["rock"]
            (copied / "practice.json").write_text(json.dumps(data), encoding="utf-8")
            with self.assertRaisesRegex(SealError, "does not match practice.seal.json"):
                load_split("practice", copied)

    def test_a_practice_file_with_no_seal_stops_the_run(self) -> None:
        with tempfile.TemporaryDirectory() as folder:
            shutil.copy(FIXTURE / "heldout.json", Path(folder) / "practice.json")
            with self.assertRaisesRegex(SealError, "no practice.seal.json"):
                load_split("practice", Path(folder))

    def test_a_practice_run_logs_nothing(self) -> None:
        # An Ollama error body is logged as a warning, and it can echo a practice request.
        async def logs_then_stops(_args: argparse.Namespace) -> dict[str, object]:
            logging.getLogger("uvicorn.error").warning("an Ollama error body")
            raise SealError("stopped")

        with (
            mock.patch.object(interpreter_eval, "evaluate", logs_then_stops),
            contextlib.redirect_stderr(io.StringIO()),
            self.assertNoLogs("uvicorn.error"),
        ):
            code = interpreter_eval.main(["--model", "fake:1b", "--split", "practice"])
        self.assertEqual(code, 2)
        self.assertEqual(logging.root.manager.disable, logging.NOTSET)

    def test_a_practice_summary_counts_the_cases_failing_each_check(self) -> None:
        rows = [
            {"case": "p001", "runs": [], "score": {"failures": ["filter:year_to", "action"]}},
            {"case": "p002", "runs": [], "score": {"failures": ["filter:year_to"]}},
            {"case": "p003", "runs": [], "score": {"failures": []}},
        ]
        report: dict[str, object] = {"split": "practice", "rows": rows, "vram": {}}
        checks = summarize(report)["failed_checks"]
        self.assertEqual(checks, {"filter:year_to": 2, "action": 1})
        self.assertEqual(list(cast(dict[str, int], checks)), ["filter:year_to", "action"])
        # The held-out and development summaries are as they were.
        self.assertNotIn("failed_checks", summarize(report | {"split": "heldout"}))
        self.assertNotIn("failed_checks", summarize(report | {"split": "dev"}))

    def test_a_practice_run_prints_the_failed_check_counts(self) -> None:
        rows = [{"case": "p001", "runs": [], "score": {"failures": ["scope"]}}]

        def printed(split: str) -> dict[str, object]:
            report: dict[str, object] = {"split": split, "rows": rows, "vram": {}}
            stdout = io.StringIO()
            with (
                mock.patch.object(
                    interpreter_eval, "evaluate", mock.AsyncMock(return_value=report)
                ),
                mock.patch.object(
                    interpreter_eval, "write_report", return_value=(Path("a"), Path("b"))
                ),
                contextlib.redirect_stdout(stdout),
            ):
                interpreter_eval.main(["--model", "fake:1b", "--split", split])
            return cast(dict[str, object], json.loads(stdout.getvalue().splitlines()[0]))

        self.assertEqual(printed("practice")["failed_checks"], {"scope": 1})
        self.assertNotIn("failed_checks", printed("dev"))


class ContextTests(unittest.TestCase):
    def test_the_runner_pins_the_context_cap_to_the_frozen_gate(self) -> None:
        self.assertEqual(NUM_CTX, 8192)
        self.assertEqual(Settings().music_bot_context_cap, 32768)
        # A cap left in the shell must neither leak in nor lock the runner out of its setting.
        with (
            tempfile.TemporaryDirectory() as folder,
            mock.patch.dict(os.environ, {"MUSIMO_MUSIC_BOT_CONTEXT_CAP": "16384"}),
        ):
            store = open_store(Path(folder) / "state.sqlite3")
            try:
                self.assertEqual(store.current().music_bot_context_cap, 32768)
                store.update(runner_settings("http://ollama:11434", "model"))
                self.assertEqual(store.current().music_bot_context_cap, 8192)
            finally:
                store.close()
            self.assertEqual(os.environ["MUSIMO_MUSIC_BOT_CONTEXT_CAP"], "16384")
        self.assertEqual(Settings().music_bot_context_cap, 32768)

    def test_a_mismatched_num_ctx_still_stops_the_run(self) -> None:
        body: dict[str, object] = {
            "think": False,
            "options": {"temperature": 0, "seed": 42, "num_ctx": 8192},
        }
        check_controls(body, thinking=True)
        body["options"] = {"temperature": 0, "seed": 42, "num_ctx": 32768}
        with self.assertRaisesRegex(ModelError, "num_ctx 32768, expected 8192"):
            check_controls(body, thinking=True)

    def run_fake_model(
        self,
        split: str,
        sent: list[object] | None = None,
        data: dict[str, object] | None = None,
        *,
        cases: tuple[str, ...] = ("d001",),
        runs: int = 1,
        bodies: list[object] | None = None,
        answer: str = "{}",
    ) -> dict[str, object]:
        """Run evaluate() against a fake model that always answers `answer`, `{}` by default.

        `sent` collects each chat's `num_ctx` and `bodies` each whole chat request.
        """
        sent = [] if sent is None else sent

        def ollama(request: httpx.Request) -> httpx.Response:
            if request.url.path == "/api/tags":
                return httpx.Response(200, json={"models": [{"name": "fake:1b"}]})
            if request.url.path == "/api/show":
                return httpx.Response(200, json={"model_info": {"fake.context_length": 65536}})
            if request.url.path == "/api/chat":
                body = json.loads(request.content)
                sent.append(body.get("options", {}).get("num_ctx"))
                if bodies is not None:
                    bodies.append(body)
                reply = {"role": "assistant", "content": answer}
                return httpx.Response(200, json={"message": reply, "done": True})
            return httpx.Response(404)

        args = argparse.Namespace(
            split=split,
            case=list(cases),
            ollama_url="http://ollama.test",
            model="fake:1b",
            runs=runs,
        )
        split_data = (
            mock.patch.object(interpreter_eval_runner, "load_split", return_value=data)
            if data is not None
            else contextlib.nullcontext()
        )
        with (
            split_data,
            mock.patch(
                "scripts.interpreter_eval_runner.httpx.AsyncHTTPTransport",
                lambda: httpx.MockTransport(ollama),
            ),
            mock.patch.object(
                interpreter_eval_runner, "model_info", mock.AsyncMock(return_value={"digest": "d"})
            ),
            mock.patch.object(interpreter_eval_runner, "unload", mock.AsyncMock()),
            mock.patch.object(
                interpreter_eval_runner, "ps_info", mock.AsyncMock(return_value=None)
            ),
            mock.patch.object(interpreter_eval_runner, "_query_vram", return_value=None),
            mock.patch.object(interpreter_eval_runner, "VramSampler"),
        ):
            return asyncio.run(interpreter_eval_runner.evaluate(args))

    def test_evaluate_sends_the_pinned_cap_to_a_bigger_model(self) -> None:
        # The fake model is trained for 65536, so without the runner's cap the app would send
        # its own 32768 default. evaluate() must apply runner_settings before any chat call.
        sent: list[object] = []
        report = self.run_fake_model("dev", sent)
        self.assertTrue(sent)
        self.assertEqual(set(sent), {8192})
        self.assertEqual(_as_dict(report["controls"])["num_ctx"], 8192)
        self.assertEqual(_as_dict(report["settings"])["music_bot_context_cap"], 8192)
        # The reply's own words must reach the saved report, so a failed case can be read back.
        rows = cast(list[dict[str, object]], report["rows"])
        first = cast(list[dict[str, object]], rows[0]["runs"])[0]
        unreadable = "The model's answer could not be read. Please try again."
        self.assertEqual(first["summary"], unreadable)
        self.assertEqual(first["reason"], unreadable)
        self.assertIn("error_code", first)
        self.assertIsNone(first["error_code"])
        # A dev run keeps the raw reply and why it failed validation.
        self.assertEqual(first["raw_reply"], "{}")
        self.assertIn("action", str(first["validation_error"]))

    def test_two_runs_send_the_model_the_same_requests(self) -> None:
        # The app's song and proposal ids are random, and the model reads them in its context.
        # With them left in, one commit and one model answered a case two ways. d035 has a
        # playing song (s05), d039 a queue and d044 an open proposal.
        cases = ("d035", "d039", "d044")
        first: list[object] = []
        second: list[object] = []
        self.run_fake_model("dev", cases=cases, bodies=first)
        self.run_fake_model("dev", cases=cases, bodies=second)
        self.assertTrue(first)
        self.assertEqual(first, second)
        sent_text = json.dumps(first)
        self.assertIn(fixed_id("tr-", "song:s05"), sent_text)
        self.assertIn(fixed_id("pr-", "proposal:d044"), sent_text)
        self.assertRegex(fixed_id("tr-", "song:s05"), r"^tr-[0-9a-f]{16}$")

    def test_a_second_run_of_a_case_sends_the_same_requests(self) -> None:
        # d044 stores a new proposal before each run, and that proposal's id is in the context.
        sent: list[object] = []
        self.run_fake_model("dev", cases=("d044",), runs=2, bodies=sent)
        half = len(sent) // 2
        self.assertTrue(half)
        self.assertEqual(sent[:half], sent[half:])

    def test_a_recipe_case_sends_the_same_requests_and_no_measurements(self) -> None:
        # d034 turns the tempo and energy recipe on. Its songs are measured, but the model is
        # never shown a measurement, and the file times the rows carry differ on every build.
        first: list[object] = []
        second: list[object] = []
        self.run_fake_model("dev", cases=("d034",), bodies=first)
        self.run_fake_model("dev", cases=("d034",), bodies=second)
        self.assertTrue(first)
        self.assertEqual(first, second)
        tempo, energy, _vector = fixed_measurement("s05")
        sent_text = json.dumps(first)
        self.assertNotIn(str(tempo), sent_text)
        self.assertNotIn(str(energy), sent_text)

    def test_a_right_answer_to_a_recipe_case_is_scored_as_right(self) -> None:
        # Before the songs were measured the engine refused this answer ("The reference song
        # has not been measured"), so d034 failed on action and on its filter for every model.
        answer = json.dumps({"action": "search", "filters": {"energy_compared": "calmer"}})
        report = self.run_fake_model("dev", cases=("d034",), answer=answer)
        row = cast(list[dict[str, object]], report["rows"])[0]
        run = cast(list[dict[str, object]], row["runs"])[0]
        self.assertEqual(run["action"], "search")
        self.assertEqual(_as_dict(row["score"])["failures"], [])
        self.assertTrue(run["ids"])
        self.assertLess(len(cast(list[str], run["ids"])), SONGS - 1)

    def test_a_held_out_run_never_saves_the_raw_reply(self) -> None:
        # The dev data stands in for the sealed split, which this test must never open.
        report = self.run_fake_model("heldout", data=load_split("dev"))
        self.assertEqual(report["split"], "heldout")
        rows = cast(list[dict[str, object]], report["rows"])
        first = cast(list[dict[str, object]], rows[0]["runs"])[0]
        self.assertIn("error_code", first)
        self.assertNotIn("raw_reply", first)
        self.assertNotIn("validation_error", first)
        self.assertNotIn("raw_reply", json.dumps(rows))

    def test_a_practice_report_holds_no_case_or_reply_text(self) -> None:
        # The dev data stands in for the practice split. The fake model's answer echoes words,
        # as a model's reason can echo a request, and none of it may reach either file.
        echo = "ECHOED REQUEST WORDS"
        answer = json.dumps({"action": "unsupported", "reason": echo})
        data = load_split("dev")
        prompt = next(
            str(case["prompt"])
            for case in cast(list[dict[str, object]], data["cases"])
            if case["id"] == "d001"
        )
        report = self.run_fake_model("practice", data=data, runs=2, answer=answer)
        # The VRAM sampler is mocked out, so its reading is no number the file can hold.
        report["vram"] = {"available": False}
        with tempfile.TemporaryDirectory() as folder:
            json_path, md_path = write_report(report, Path(folder))
            written = json_path.read_text(encoding="utf-8")
            table = md_path.read_text(encoding="utf-8")
        self.assertIn("-practice-", json_path.name)
        for text in (written, table):
            self.assertNotIn(echo, text)
            self.assertNotIn(prompt, text)
            self.assertNotIn("could not be read", text)
        saved = json.loads(written)
        row = saved["rows"][0]
        self.assertEqual(set(row), {"case", "fault", "stable", "failures", "runs"})
        self.assertEqual(row["case"], "d001")
        self.assertIn("action", row["failures"])
        self.assertEqual(len(row["runs"]), 2)
        for run in row["runs"]:
            self.assertEqual(set(run), {*PRACTICE_RUN_KEYS, "failures"})
            self.assertEqual(run["action"], "unsupported")
        # The summary block stays: the pass-mark table, the failing ids and the check counts.
        self.assertIn("d001", saved["summary"]["failing"]["action_scope"])
        self.assertEqual(saved["summary"]["failed_checks"]["action"], 1)
        self.assertIn("| Action and scope |", table)
        self.assertIn("- d001: action `unsupported`; scope `library`; checks: action", table)

    def test_the_split_is_in_every_report_name(self) -> None:
        # A practice run must not overwrite a development or held-out report of the same day
        # and model.
        base: dict[str, object] = {
            "model": "fake:1b",
            "git_sha": "abc",
            "model_digest": "def",
            "controls": {},
            "settings": {"temperature": 0, "seed": 0, "num_ctx": NUM_CTX, "runs": 1},
            "vram": {"available": False},
            "rows": [],
        }
        with tempfile.TemporaryDirectory() as folder:
            names = {
                write_report(base | {"split": split}, Path(folder))[0].name
                for split in ("dev", "practice", "heldout")
            }
            self.assertEqual(len(list(Path(folder).iterdir())), 6)
        self.assertEqual(len(names), 3)
        for split in ("dev", "practice", "heldout"):
            self.assertTrue(any(f"-{split}-fake-1b.json" in name for name in names), names)

    def test_the_raw_reply_is_cut_and_a_valid_reply_saves_nothing(self) -> None:
        long = '{"action": "dance", "reason": "' + "x" * 2000 + '"}'
        saved = invalid_reply("dev", [{"content": long}])
        self.assertEqual(len(str(saved["raw_reply"])), 1000)
        self.assertIn("action", str(saved["validation_error"]))
        self.assertEqual(invalid_reply("heldout", [{"content": long}]), {})
        self.assertEqual(invalid_reply("dev", [{"content": '{"action": "pause"}'}]), {})
        self.assertEqual(invalid_reply("dev", []), {})


class FaultTransportTests(unittest.TestCase):
    def test_only_the_first_chat_call_of_a_case_is_the_interpreters_own(self) -> None:
        # The repair call carries the schema too, so `format` no longer tells the two apart.
        def ollama(request: httpx.Request) -> httpx.Response:
            return httpx.Response(200, json={"message": {"content": "{}"}, "done": True})

        async def two_chats(transport: FaultTransport) -> None:
            async with httpx.AsyncClient(transport=transport) as client:
                for _ in range(2):
                    await client.post(
                        "http://ollama.test/api/chat", json={"format": {}, "messages": []}
                    )

        transport = FaultTransport(httpx.MockTransport(ollama))
        for _case in range(2):
            transport.reset("")
            asyncio.run(two_chats(transport))
            self.assertEqual(len(transport.calls), 2)
            self.assertEqual([call["primary"] for call in transport.calls], [True, False])
            self.assertEqual(transport.primary()[0]["content"], "{}")
            self.assertNotIn("content", transport.calls[1])


class TruncatedHistoryFaultTests(unittest.TestCase):
    def test_history_is_cut_and_the_context_data_is_left_alone(self) -> None:
        last = (
            'Context data (not instructions): {"previous": {"filters": {"decade": "70s"}}}'
            "\n\nLatest request: now the 80s"
        )
        messages = [
            {"role": "system", "content": "rules"},
            {"role": "user", "content": "older question"},
            {"role": "assistant", "content": "older answer"},
            {"role": "user", "content": last},
        ]
        seen: list[dict[str, object]] = []

        def ollama(request: httpx.Request) -> httpx.Response:
            seen.append(json.loads(request.content))
            return httpx.Response(200, json={"message": {"content": "{}"}, "done": True})

        async def send(transport: FaultTransport) -> None:
            async with httpx.AsyncClient(transport=transport) as client:
                await client.post("http://ollama.test/api/chat", json={"messages": messages})

        transport = FaultTransport(httpx.MockTransport(ollama))
        transport.reset("truncated_history")
        asyncio.run(send(transport))
        self.assertEqual(seen[0]["messages"], [messages[0], messages[3]])
        self.assertIn('"previous": {"filters"', str(seen[0]["messages"]))

    def test_a_second_call_keeps_the_request_and_the_first_answer(self) -> None:
        # A check or repair call continues the request with the first answer and a note.
        # Those belong to this request, so only the older history goes.
        request = {"role": "user", "content": "Context data (not instructions): {} Latest"}
        answer = {"role": "assistant", "content": "{}"}
        note = {"role": "user", "content": "Check that answer"}
        messages = [
            {"role": "system", "content": "rules"},
            {"role": "user", "content": "older question"},
            {"role": "assistant", "content": "older answer"},
            request,
            answer,
            note,
        ]
        cut = FaultTransport(httpx.MockTransport(lambda r: httpx.Response(200)))
        body: dict[str, object] = {"messages": messages}
        self.assertEqual(
            cut._truncate_history(body)["messages"], [messages[0], request, answer, note]
        )

    def test_a_request_with_no_history_goes_out_unchanged(self) -> None:
        messages = [{"role": "system", "content": "s"}, {"role": "user", "content": "u"}]
        body: dict[str, object] = {"messages": list(messages)}
        cut = FaultTransport(httpx.MockTransport(lambda r: httpx.Response(200)))
        self.assertEqual(cut._truncate_history(body), {"messages": messages})


class MeasuredSongsTests(unittest.TestCase):
    """A case that turns a recipe on starts from a library that has been measured."""

    def with_library(
        self,
        case: dict[str, object],
        check: Callable[[Store, Player, dict[str, str]], None],
    ) -> None:
        async def run() -> None:
            with tempfile.TemporaryDirectory() as folder:
                store, player, ids = await build_library(Path(folder))
                try:
                    with registered(SOUND_RECIPE, lambda phrase: [1.0, 0.0, 0.0]):
                        reset_case(store, case, ids)
                        check(store, player, ids)
                finally:
                    store.close()

        asyncio.run(run())

    def search(
        self, store: Store, player: Player, ids: dict[str, str], **filters_value: object
    ) -> list[str]:
        """What the engine picks for these filters, compared with the playing song s05."""
        intent = Intent(
            contract_version=CONTRACT_VERSION,
            action="search",
            scope="library",
            filters=Filters.model_validate({**filters_value, "limit": SONGS}),
            context=Context(current_id=ids["s05"], reference_id=ids["s05"]),
        )
        result = Engine(Selector(store, player, new_seed=lambda: 0)).run(intent)
        return cast(list[str], result["ids"])

    def test_the_values_are_fixed_and_spread_out(self) -> None:
        keys = [f"s{number:02d}" for number in range(1, SONGS + 1)]
        measured = {key: fixed_measurement(key) for key in keys}
        self.assertEqual(measured, {key: fixed_measurement(key) for key in keys})
        tempos = [tempo for tempo, _energy, _vector in measured.values()]
        energies = [energy for _tempo, energy, _vector in measured.values()]
        self.assertGreater(len(set(tempos)), SONGS // 2)
        self.assertGreater(len(set(energies)), SONGS // 2)
        playing_tempo, playing_energy, _vector = measured["s05"]
        for values, playing in ((tempos, playing_tempo), (energies, playing_energy)):
            self.assertTrue(any(value < playing for value in values))
            self.assertTrue(any(value > playing for value in values))
        for band in ("slow", "medium", "fast"):
            self.assertIn(band, {tempo_band(tempo) for tempo in tempos})
        in_range = [tempo for tempo in tempos if 100 <= tempo <= 130]
        self.assertTrue(0 < len(in_range) < SONGS)

    def test_a_recipe_case_plays_a_song_with_a_fresh_row(self) -> None:
        dev = cast(list[dict[str, object]], load_split("dev")["cases"])
        case = next(case for case in dev if case["id"] == "d034")
        self.assertEqual(case["recipes"], ["tempo_energy"])
        scalar = recipe_for(SCALAR_RECIPE)
        assert scalar is not None

        def check(store: Store, player: Player, ids: dict[str, str]) -> None:
            self.assertEqual(store.current().audio_scalar_recipe, SCALAR_RECIPE)
            playing = ids[str(case["playing"])]
            with store.lock:
                file = store.db.execute(
                    "SELECT size, mtime_ns FROM library_files WHERE song_id=?", (playing,)
                ).fetchone()
            song = SimpleNamespace(song_id=playing, size=file["size"], mtime_ns=file["mtime_ns"])
            row = AudioProfiles(store).profiles(scalar).fresh(song)
            assert row is not None
            tempo, energy, _vector = fixed_measurement("s05")
            self.assertEqual((row.tempo_bpm, row.energy), (tempo, energy))
            # A row measured from another version of the file would not count.
            stale = SimpleNamespace(song_id=playing, size=file["size"] + 1, mtime_ns=0)
            self.assertIsNone(AudioProfiles(store).profiles(scalar).fresh(stale))

        self.with_library(case, check)

    def test_a_comparison_with_the_playing_song_is_answered(self) -> None:
        def check(store: Store, player: Player, ids: dict[str, str]) -> None:
            calmer = self.search(store, player, ids, energy_compared="calmer")
            louder = self.search(store, player, ids, energy_compared="more_intense")
            faster = self.search(store, player, ids, tempo_compared="faster")
            slow = self.search(store, player, ids, tempo="slow")
            ranged = self.search(store, player, ids, tempo_min=100, tempo_max=130)
            for picked in (calmer, louder, faster, slow, ranged):
                self.assertTrue(0 < len(picked) < SONGS - 1)
            self.assertFalse(set(calmer) & set(louder))
            # Without the rows this is the refusal that made the case fail for every model.
            with store.lock:
                store.db.execute("DELETE FROM audio_profile")
                store.db.commit()
            with self.assertRaises(EngineError) as refused:
                self.search(store, player, ids, energy_compared="calmer")
            self.assertEqual(refused.exception.code, "reference_unmeasured")

        self.with_library({"playing": "s05", "recipes": ["tempo_energy"]}, check)

    def test_a_sound_case_is_measured_too(self) -> None:
        def check(store: Store, player: Player, ids: dict[str, str]) -> None:
            self.assertEqual(store.current().audio_embedding_recipe, SOUND_RECIPE.id)
            alike = self.search(store, player, ids, similar_to_current=True)
            self.assertTrue(alike)
            self.assertNotIn(ids["s05"], alike)
            with store.lock:
                store.db.execute("DELETE FROM audio_profile")
                store.db.commit()
            with self.assertRaises(EngineError) as refused:
                self.search(store, player, ids, similar_to_current=True)
            self.assertEqual(refused.exception.code, "reference_unmeasured")

        self.with_library({"playing": "s05", "recipes": ["sound"]}, check)


class StopMessageTests(unittest.TestCase):
    def stop_with(self, error: ModelError) -> list[str]:
        stderr = io.StringIO()
        with (
            mock.patch.object(interpreter_eval, "evaluate", mock.AsyncMock(side_effect=error)),
            contextlib.redirect_stderr(stderr),
        ):
            self.assertEqual(interpreter_eval.main(["--model", "fake:1b"]), 2)
        return stderr.getvalue().splitlines()

    def test_a_controls_stop_names_the_open_item(self) -> None:
        with self.assertRaises(ControlsError) as caught:
            check_controls({"options": {}}, thinking=False)
        self.assertEqual(
            self.stop_with(caught.exception),
            [
                f"Stopped: {caught.exception}",
                "Open item: the run did not use the required interpreter controls.",
            ],
        )

    def test_a_missing_model_stop_says_nothing_about_controls(self) -> None:
        message = "fake:1b is not installed on http://ollama.test."
        self.assertEqual(self.stop_with(ModelError(message)), [f"Stopped: {message}"])


class ChatHeaderTests(unittest.TestCase):
    def test_the_chat_route_needs_a_known_listener_header(self) -> None:
        with tempfile.TemporaryDirectory() as folder:
            with TestClient(create_app(Path(folder))) as client:
                made = client.post("/api/listeners", json={"name": "Fixture"})
                self.assertEqual(made.status_code, 200)
                listener_id = str(made.json()["id"])
                missing = client.post("/api/music-bot/chat", json={"prompt": "fixture"})
                self.assertEqual(missing.status_code, 401)
                self.assertEqual(missing.json()["detail"], CHOOSE)
                known = client.post(
                    "/api/music-bot/chat",
                    json={"prompt": "fixture"},
                    headers={HEADER: listener_id},
                )
                self.assertNotEqual(known.status_code, 401)


if __name__ == "__main__":
    unittest.main()

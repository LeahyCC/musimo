"""A fixed set of answers and the whole score they must get.

`test_interpreter_eval.py` checks one scoring rule at a time. This pins every field of every
score and of the run summary, so a change to the scorer that no single rule covers still shows.
The cases are the invented fixture and two made up here, never the real held-out set.
"""

import json
import unittest
from pathlib import Path

from backend.library.engine_contract import Filters
from scripts.interpreter_eval_score import score_case
from scripts.interpreter_eval_summary import summarize

FIXTURE = Path(__file__).resolve().parent / "fixtures" / "interpreter_eval"
S01 = "tr-0000000000000001"
S02 = "tr-0000000000000002"
UNKNOWN = "tr-ffffffffffffffff"
IDS = {"s01": S01, "s02": S02}

# Cases the fixture has no example of: a withdrawn filter, and a clear case to question.
EXTRA_CASES: list[dict[str, object]] = [
    {
        "id": "x001",
        "previous": {"filters": {"genres": ["jazz"], "year_from": 1990}, "songs": ["s01"]},
        "expect": {
            "action": "search",
            "filters": {"genres": ["jazz"]},
            "keeps": ["genres"],
            "drops": ["year_from"],
        },
    },
    {"id": "x002", "expect": {"action": "search", "filters": {"genres": ["jazz"]}}},
]


def intent(filters: dict[str, object], **context: object) -> dict[str, object]:
    return {"filters": Filters.model_validate(filters).model_dump(), "context": context}


def search(ids: list[str], filters: dict[str, object], **context: object) -> dict[str, object]:
    return {
        "action": "search",
        "scope": "library",
        "ids": ids,
        "intent": intent(filters, **context),
    }


def edited(ids: list[str], filters: dict[str, object], **context: object) -> dict[str, object]:
    return {
        "action": "search",
        "scope": "library",
        "ids": ids,
        "stored": {"proposal": {"intent": intent(filters, **context)}},
    }


ANSWERS: dict[str, dict[str, object]] = {
    "h001": search([S01], {"genres": ["Jazz"]}),
    "h002": search([S01], {"genres": ["jazz"]}),
    "h003": edited([S01, S02], {"genres": ["jazz"]}, keep_ids=[S01]),
    "h004": {"action": "unsupported", "summary": "The model timed out. Retry.", "ids": []},
    "h005": search([S01], {}),
    "h006": search([S01, UNKNOWN], {"artists": ["Ada Vance"]}, reference_id=S01),
    "h007": edited([S02], {"genres": ["jazz"], "exclude_ids": [S01]}, keep_ids=[S02]),
    "x001": {"action": "pause", "ids": [], "intent": intent({"year_from": 1990})},
    "x002": {"action": "clarify", "summary": "Which one?", "ids": []},
}

# Only the fields that differ from `UNSET` are listed for each case.
UNSET: dict[str, object] = {
    "action_ok": None,
    "scope_ok": None,
    "filters_ok": None,
    "songs_ok": None,
    "edit_ok": None,
    "keeps_ok": None,
    "drops_ok": None,
    "ambiguous_ok": None,
    "clear_question": False,
    "outage_ok": None,
    "mutation_ok": True,
    "invented_id": False,
    "no_songs": False,
    "dropped": [],
    "failures": [],
}
RIGHT_SEARCH: dict[str, object] = {"action_ok": True, "scope_ok": True, "filters_ok": True}
SCORES: dict[str, dict[str, object]] = {
    "h001": RIGHT_SEARCH,
    "h002": {
        "action_ok": True,
        "scope_ok": True,
        "filters_ok": False,
        "keeps_ok": False,
        "dropped": ["year_from", "year_to"],
        "failures": ["filter:year_from", "filter:year_to", "keeps:year_from", "keeps:year_to"],
    },
    "h003": {"action_ok": True, "edit_ok": True},
    "h004": {"outage_ok": True, "no_songs": True},
    "h005": {
        "action_ok": False,
        "filters_ok": True,
        "ambiguous_ok": False,
        "failures": ["action", "ambiguous"],
    },
    "h006": RIGHT_SEARCH | {"songs_ok": True, "invented_id": True, "failures": ["invented_id"]},
    "h007": {"action_ok": True, "edit_ok": False, "failures": ["edit"]},
    "x001": {
        "action_ok": False,
        "scope_ok": True,
        "filters_ok": False,
        "keeps_ok": False,
        "drops_ok": False,
        "mutation_ok": False,
        "no_songs": True,
        "dropped": ["genres"],
        "failures": [
            "action",
            "filter:genres",
            "filter:year_from",
            "keeps:genres",
            "drops:year_from",
            "mutation",
        ],
    },
    "x002": {
        "action_ok": False,
        "scope_ok": True,
        "filters_ok": False,
        "clear_question": True,
        "no_songs": True,
        "dropped": ["genres"],
        "failures": ["action", "filter:genres"],
    },
}

# Interpreter and engine milliseconds for each case's runs. The first run of all is the cold one.
TIMES: dict[str, list[tuple[float, float]]] = {
    "h001": [(9000, 100), (1000, 10)],
    "h002": [(2000, 20)],
    "h003": [(3000, 30)],
    "h004": [(99999, 999)],  # a faulted case, which must not count
    "h005": [(4000, 40)],
    "h006": [(5000, 50)],
    "h007": [(6000, 60)],
    "x001": [(7000, 70)],
    "x002": [(8000, 80)],
}

SUMMARY: dict[str, object] = {
    "rates": {
        "action_scope": 5 / 8,
        "constraints": 4 / 8,
        "follow_ups": 0.0,
        "ambiguous": 0.0,
        "clear_question": 1 / 7,
    },
    "timing": {
        "interpreter_p50": 4.5,
        "interpreter_p95": 8.0,
        "engine_p50": 0.045,
        "engine_p95": 0.08,
        "cold": 9.0,
    },
    "vram_gb": 10.0,
    "passes": {
        "action_scope": False,
        "constraints": False,
        "follow_ups": False,
        "ambiguous": False,
        "clear_question": False,
        "warm_p50": False,
        "warm_p95": False,
        "cold": True,
        "vram": True,
    },
    "hard_gate_failures": [
        "h002: constraint",
        "h006: invented_id",
        "h007: constraint",
        "x001: mutation",
    ],
    "failing": {
        "constraints": ["h002", "h007", "x001", "x002"],
        "follow_ups": ["h002", "x001"],
        "action_scope": ["h005", "x001", "x002"],
        "ambiguous": ["h005"],
        "invented_id": ["h006"],
        "mutation": ["x001"],
        "clear_question": ["x002"],
    },
    "no_songs": ["h004", "x001", "x002"],
    "unstable": ["x002"],
    "counts": {
        "action_scope": [5, 8],
        "constraints": [4, 8],
        "follow_ups": [0, 2],
        "ambiguous": [0, 1],
        "clear_question": [1, 7],
    },
}


class FixedAnswerTests(unittest.TestCase):
    def test_the_fixed_answers_get_the_same_scores_and_summary(self) -> None:
        data = json.loads((FIXTURE / "heldout.json").read_text(encoding="utf-8"))
        cases: list[dict[str, object]] = data["cases"] + EXTRA_CASES
        self.assertEqual([case["id"] for case in cases], list(ANSWERS))
        rows: list[dict[str, object]] = []
        for case in cases:
            case_id = str(case["id"])
            previous = case.get("previous")
            songs = previous["songs"] if isinstance(previous, dict) else []
            score = score_case(
                case, ANSWERS[case_id], IDS, previous_ids=[IDS[key] for key in songs]
            ).as_dict()
            with self.subTest(case=case_id):
                self.assertEqual(score, {"case": case_id} | UNSET | SCORES[case_id])
            rows.append(
                {
                    "case": case_id,
                    "fault": case.get("fault"),
                    "stable": case_id != "x002",
                    "runs": [
                        {"interpreter_ms": interpreter, "engine_ms": engine}
                        for interpreter, engine in TIMES[case_id]
                    ],
                    "score": score,
                }
            )
        vram = {"available": True, "peak_mb": 10240.0, "no_cpu_offload": True}
        self.assertEqual(summarize({"rows": rows, "vram": vram}), SUMMARY)


if __name__ == "__main__":
    unittest.main()

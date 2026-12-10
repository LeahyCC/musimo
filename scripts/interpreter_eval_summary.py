"""A whole run's scores counted against the 2A pass marks."""

import statistics
from collections import Counter
from typing import cast

# docs/v2-gates.md, 2A pass marks. Hard gates are all-or-nothing; quality is a rate.
GATES = {
    "action_scope": 0.95,
    "constraints": 0.90,
    "follow_ups": 0.95,
    "ambiguous": 0.80,
    "clear_question": 0.05,
    "warm_p50": 2.5,
    "warm_p95": 5.0,
    "cold": 30.0,
    "vram": 14.0,
}


def _under(value: object, limit: float) -> bool | None:
    """None when the clock has no sample, so a missing time is not a pass."""
    if not isinstance(value, (int, float)):
        return None
    return float(value) <= limit


def _percentile(values: list[float], percent: float) -> float | None:
    if not values:
        return None
    ordered = sorted(values)
    index = max(0, min(len(ordered) - 1, int((percent / 100) * len(ordered) + 0.999999) - 1))
    return ordered[index]


def summarize(report: dict[str, object]) -> dict[str, object]:
    """Count the quality measures and hard gates from the first run of each case."""
    rows = cast(list[dict[str, object]], report.get("rows"))
    action_total = action_ok = 0
    constraint_total = constraint_ok = 0
    follow_total = follow_ok = 0
    ambiguous_total = ambiguous_ok = 0
    clear_total = clear_bad = 0
    no_songs: list[str] = []
    unstable: list[str] = []
    failing: dict[str, list[str]] = {}
    hard: list[str] = []
    interpreter_warm: list[float] = []
    engine_warm: list[float] = []
    cold: float | None = None
    first_run = True

    def fail(case: str, measure: str) -> None:
        failing.setdefault(measure, []).append(case)

    for row in rows:
        case_id = str(row.get("case") or "")
        runs = cast(list[dict[str, object]], row.get("runs"))
        score = cast(dict[str, object], row.get("score"))
        if row.get("stable") is False:
            unstable.append(case_id)
        # An injected fault is not a normal interpreter call, so it does not set the clock.
        if not row.get("fault"):
            for run in runs:
                interpreter = run.get("interpreter_ms")
                engine = run.get("engine_ms")
                if isinstance(interpreter, (int, float)):
                    if first_run:
                        cold = float(interpreter)
                    else:
                        interpreter_warm.append(float(interpreter))
                if isinstance(engine, (int, float)) and not first_run:
                    engine_warm.append(float(engine))
                first_run = False
        outage = "outage_ok" in score and score.get("outage_ok") is not None
        if score.get("no_songs") is True:
            no_songs.append(case_id)
        if not score.get("mutation_ok", True):
            hard.append(f"{case_id}: mutation")
            fail(case_id, "mutation")
        if score.get("invented_id") is True:
            hard.append(f"{case_id}: invented_id")
            fail(case_id, "invented_id")
        if outage:
            if score.get("outage_ok") is not True:
                hard.append(f"{case_id}: outage")
                fail(case_id, "outage")
            continue
        action_total += 1
        # scope_ok is unset when the case is not a search. A wrong scope is a miss.
        if score.get("action_ok") is True and score.get("scope_ok") is not False:
            action_ok += 1
        else:
            fail(case_id, "action_scope")
        constraint = score.get("filters_ok")
        if constraint is None:
            constraint = score.get("edit_ok")
        if constraint is not None:
            constraint_total += 1
            if (
                score.get("filters_ok") is not False
                and score.get("songs_ok") is not False
                and score.get("edit_ok") is not False
                and score.get("keeps_ok") is not False
                and score.get("drops_ok") is not False
            ):
                constraint_ok += 1
            else:
                fail(case_id, "constraints")
                dropped = cast(list[str], score.get("dropped") or [])
                # A question or a refusal is the action measure. The hard gate is an
                # accepted search or edit that dropped a constraint.
                if (
                    score.get("action_ok") is True
                    and score.get("ambiguous_ok") is None
                    and (
                        dropped
                        or score.get("songs_ok") is False
                        or score.get("edit_ok") is False
                        or score.get("keeps_ok") is False
                        or score.get("drops_ok") is False
                    )
                ):
                    hard.append(f"{case_id}: constraint")
        if score.get("keeps_ok") is not None:
            follow_total += 1
            if score.get("keeps_ok") is True:
                follow_ok += 1
            else:
                fail(case_id, "follow_ups")
        if score.get("ambiguous_ok") is not None:
            ambiguous_total += 1
            if score.get("ambiguous_ok") is True:
                ambiguous_ok += 1
            else:
                fail(case_id, "ambiguous")
        else:
            clear_total += 1
            if score.get("clear_question") is True:
                clear_bad += 1
                fail(case_id, "clear_question")

    vram = cast(dict[str, object], report.get("vram"))
    peak = vram.get("peak_mb")
    peak_gb = float(str(peak)) / 1024 if isinstance(peak, (int, float)) else None
    rates = {
        "action_scope": (action_ok / action_total) if action_total else None,
        "constraints": (constraint_ok / constraint_total) if constraint_total else None,
        "follow_ups": (follow_ok / follow_total) if follow_total else None,
        "ambiguous": (ambiguous_ok / ambiguous_total) if ambiguous_total else None,
        "clear_question": (clear_bad / clear_total) if clear_total else None,
    }
    interpreter_p95 = _percentile(interpreter_warm, 95)
    engine_p95 = _percentile(engine_warm, 95)
    timing = {
        "interpreter_p50": statistics.median(interpreter_warm) / 1000 if interpreter_warm else None,
        "interpreter_p95": interpreter_p95 / 1000 if interpreter_p95 is not None else None,
        "engine_p50": statistics.median(engine_warm) / 1000 if engine_warm else None,
        "engine_p95": engine_p95 / 1000 if engine_p95 is not None else None,
        "cold": cold / 1000 if cold is not None else None,
    }
    passes = {
        "action_scope": (rates["action_scope"] or 0) >= GATES["action_scope"],
        "constraints": (rates["constraints"] or 0) >= GATES["constraints"],
        "follow_ups": (rates["follow_ups"] or 0) >= GATES["follow_ups"],
        "ambiguous": (rates["ambiguous"] or 0) >= GATES["ambiguous"],
        "clear_question": (rates["clear_question"] or 0) <= GATES["clear_question"],
        "warm_p50": _under(timing["interpreter_p50"], GATES["warm_p50"]),
        "warm_p95": _under(timing["interpreter_p95"], GATES["warm_p95"]),
        "cold": _under(timing["cold"], GATES["cold"]),
        "vram": (
            None
            if not vram.get("available")
            else peak_gb is not None and peak_gb <= GATES["vram"] and vram.get("no_cpu_offload")
        ),
    }
    summary: dict[str, object] = {
        "rates": rates,
        "timing": timing,
        "vram_gb": peak_gb,
        "passes": passes,
        "hard_gate_failures": hard,
        "failing": failing,
        "no_songs": no_songs,
        "unstable": unstable,
        "counts": {
            "action_scope": [action_ok, action_total],
            "constraints": [constraint_ok, constraint_total],
            "follow_ups": [follow_ok, follow_total],
            "ambiguous": [ambiguous_ok, ambiguous_total],
            "clear_question": [clear_bad, clear_total],
        },
    }
    if report.get("split") == "practice":
        summary["failed_checks"] = failed_checks(rows)
    return summary


def failed_checks(rows: list[dict[str, object]]) -> dict[str, int]:
    """How many cases failed each check on their scored run, most failed first.

    A practice run reports this so prompt work can tell what kind of rule it is losing on
    (say `filter:year_to`) without a case's words. Counts, not ids, so the ids it already has
    cannot be lined up with a rule to guess a request."""
    counted: Counter[str] = Counter()
    for row in rows:
        score = cast(dict[str, object], row.get("score") or {})
        counted.update(set(cast(list[str], score.get("failures") or [])))
    return dict(sorted(counted.items(), key=lambda item: (-item[1], item[0])))

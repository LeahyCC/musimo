"""The report writer: the JSON file and the Markdown table beside it."""

import json
from datetime import UTC, datetime
from pathlib import Path
from typing import cast

from scripts.interpreter_eval_suite import REPORTS
from scripts.interpreter_eval_summary import summarize


def markdown(report: dict[str, object], summary: dict[str, object]) -> str:
    rates = cast(dict[str, object], summary["rates"])
    timing = cast(dict[str, object], summary["timing"])
    counts = cast(dict[str, list[int]], summary["counts"])
    passes = cast(dict[str, bool], summary["passes"])
    vram = cast(dict[str, object], report["vram"])
    settings = cast(dict[str, object], report["settings"])
    no_songs = cast(list[str], summary["no_songs"])
    vram_gb = summary.get("vram_gb")
    vram_text = f"{float(vram_gb):.2f} GB" if isinstance(vram_gb, (int, float)) else "n/a"

    def rate(name: str) -> str:
        value = rates.get(name)
        found = counts.get(name, [0, 0])
        if not isinstance(value, float):
            return "n/a"
        return f"{value * 100:.1f}% ({found[0]}/{found[1]})"

    def seconds(value: object) -> str:
        return f"{float(value):.2f} s" if isinstance(value, (int, float)) else "n/a"

    def mark(ok: object) -> str:
        if ok is None:
            return "SKIP"
        return "PASS" if ok else "FAIL"

    lines = [
        f"# Interpreter evaluation: {report['model']}",
        "",
        f"- Split: {report['split']}",
        f"- Git SHA: `{report['git_sha']}`",
        f"- Model digest: `{report['model_digest']}`",
        f"- Settings: temperature {settings['temperature']}, seed {settings['seed']}, "
        f"num_ctx {settings['num_ctx']}, {settings['runs']} runs per case",
        f"- Controls: `{json.dumps(report['controls'], sort_keys=True)}`",
        "",
        "| Measure | Result | Pass mark | Status |",
        "| --- | --- | --- | --- |",
        f"| Action and scope | {rate('action_scope')} | "
        f"at least 95% | {mark(passes['action_scope'])} |",
        f"| Hard constraints | {rate('constraints')} | "
        f"at least 90% | {mark(passes['constraints'])} |",
        f"| Follow-ups keep | {rate('follow_ups')} | at least 95% | {mark(passes['follow_ups'])} |",
        f"| Ambiguous question | {rate('ambiguous')} | "
        f"at least 80% | {mark(passes['ambiguous'])} |",
        f"| Clear question | {rate('clear_question')} | "
        f"at most 5% | {mark(passes['clear_question'])} |",
        f"| Warm interpreter p50 | {seconds(timing['interpreter_p50'])} | "
        f"at most 2.5 s | {mark(passes['warm_p50'])} |",
        f"| Warm interpreter p95 | {seconds(timing['interpreter_p95'])} | "
        f"at most 5 s | {mark(passes['warm_p95'])} |",
        f"| Warm engine p50 / p95 | {seconds(timing['engine_p50'])} / "
        f"{seconds(timing['engine_p95'])} | reported apart | |",
        f"| Cold load | {seconds(timing['cold'])} | at most 30 s | {mark(passes['cold'])} |",
        f"| Peak VRAM | {vram_text} | at most 14 GB, no CPU offload | {mark(passes['vram'])} |",
        f"| Idle VRAM / rise | {vram.get('idle_mb')} MB / {vram.get('rise_mb')} MB | recorded | |",
        f"| No CPU offload (`/api/ps`) | {vram.get('no_cpu_offload')} | true | |",
        "",
        f"Cases that came back with no songs (not a pass mark): {len(no_songs)} "
        f"{', '.join(no_songs)}",
        "",
    ]
    hard = cast(list[str], summary["hard_gate_failures"])
    failing = cast(dict[str, list[str]], summary["failing"])
    unstable = cast(list[str], summary["unstable"])
    if not vram.get("available"):
        lines += ["nvidia-smi was not available, so the VRAM gate was skipped.", ""]
    if unstable:
        lines += ["## Cases whose scored fields changed between runs", ""]
        lines += [f"- {case_id}" for case_id in unstable] + [""]
    if hard:
        lines += ["## Hard gate failures", ""] + [f"- {item}" for item in hard] + [""]
    if failing:
        lines += ["## Failing cases", ""]
        for measure, case_ids in sorted(failing.items()):
            lines.append(f"- {measure}: {', '.join(case_ids)}")
        lines.append("")
    checks = cast(dict[str, int], summary.get("failed_checks") or {})
    if checks:
        lines += ["## Cases failing each check", "", "| Check | Cases |", "| --- | --- |"]
        lines += [f"| {name} | {count} |" for name, count in checks.items()] + [""]
    if failing:
        lines += failing_replies(report, failing)
    if not hard and not failing:
        lines += ["No failing cases.", ""]
    return "\n".join(lines)


# What a dev report shows for a failing case's first run.
DEV_REPLY_KEYS = ("error_code", "error", "reason", "summary", "validation_error")

# Long enough for a sentence or two of the reply, short enough to keep the report readable.
REPLY_CHARS = 300


def _short(text: str) -> str:
    # One line, so a reply with newlines cannot break the Markdown list.
    flat = " ".join(text.split())
    return flat if len(flat) <= REPLY_CHARS else flat[: REPLY_CHARS - 3] + "..."


def failing_replies(report: dict[str, object], failing: dict[str, list[str]]) -> list[str]:
    """The first run's reply for each failing case, so the report shows why it failed."""
    failed = {case_id for case_ids in failing.values() for case_id in case_ids}
    if report.get("split") == "practice":
        return _practice_replies(report, failed)
    # The model's summary, reason and the raw error can echo a held-out prompt, and the .md is
    # meant to be shared, so the held-out split shows only the typed code. The JSON keeps it all.
    keys = ("error_code",) if report.get("split") == "heldout" else DEV_REPLY_KEYS
    lines = ["## Failing case replies", ""]
    for row in cast(list[dict[str, object]], report.get("rows") or []):
        case_id = str(row.get("case") or "")
        runs = cast(list[dict[str, object]], row.get("runs") or [])
        if case_id not in failed or not runs:
            continue
        run = runs[0]
        parts = [f"action `{run.get('action')}`"]
        for key in keys:
            value = run.get(key)
            if value:
                parts.append(f"{key}: {_short(str(value))}")
        lines.append(f"- {case_id}: " + "; ".join(parts))
    return lines + [""]


def _practice_replies(report: dict[str, object], failed: set[str]) -> list[str]:
    """A practice line per failing case: what the reply did, never what it said."""
    lines = ["## Failing case replies", ""]
    for row in cast(list[dict[str, object]], report.get("rows") or []):
        case_id = str(row.get("case") or "")
        runs = cast(list[dict[str, object]], row.get("runs") or [])
        if case_id not in failed or not runs:
            continue
        run = runs[0]
        parts = [f"action `{run.get('action')}`", f"scope `{run.get('scope')}`"]
        if run.get("error_code"):
            parts.append(f"error_code: {run['error_code']}")
        # A written report keeps the names on the row; a report still in memory, on the score.
        checks = cast(list[str], row.get("failures") or _failures(row.get("score")))
        if checks:
            parts.append("checks: " + ", ".join(checks))
        parts.append("runs agreed" if row.get("stable") else "runs differed")
        lines.append(f"- {case_id}: " + "; ".join(parts))
    return lines + [""]


# What a practice report keeps of each run. Nothing here can hold the words of a request or a
# reply: the summary, the model's reason, the raw reply, the validation error, the exception
# text and the song ids are all left out. Prompt work runs this split many times and must learn
# only how the model scored.
PRACTICE_RUN_KEYS = (
    "run",
    "action",
    "scope",
    "error_code",
    "interpreter_ms",
    "engine_ms",
    "wall_ms",
    "load_duration",
)


def _failures(score: object) -> list[str]:
    found = score.get("failures") if isinstance(score, dict) else None
    return [str(name) for name in found] if isinstance(found, list) else []


def practice_rows(rows: list[dict[str, object]]) -> list[dict[str, object]]:
    """The rows of a practice report: per case its id, fault, failed check names, whether the
    runs agreed, and per run the reply's action, scope, typed error code and timings."""
    kept: list[dict[str, object]] = []
    for row in rows:
        runs = cast(list[dict[str, object]], row.get("runs") or [])
        kept.append(
            {
                "case": row.get("case"),
                "fault": row.get("fault"),
                "stable": row.get("stable"),
                "failures": _failures(row.get("score")),
                "runs": [
                    {key: run.get(key) for key in PRACTICE_RUN_KEYS}
                    | {"failures": _failures(run.get("score"))}
                    for run in runs
                ],
            }
        )
    return kept


def _model_slug(model: str) -> str:
    return "".join(char if char.isalnum() or char in ".-" else "-" for char in model)


def report_stem(report: dict[str, object], stamp: str) -> str:
    """`<date>-<split>-<model>`. The split is in every name, so a practice run on the same day
    and model never overwrites a development or held-out report."""
    return f"{stamp}-{report['split']}-{_model_slug(str(report['model']))}"


def write_report(report: dict[str, object], folder: Path | None = None) -> tuple[Path, Path]:
    folder = REPORTS if folder is None else folder
    folder.mkdir(parents=True, exist_ok=True)
    stem = report_stem(report, datetime.now(UTC).strftime("%Y-%m-%d"))
    json_path = folder / f"{stem}.json"
    md_path = folder / f"{stem}.md"
    # Counted from the full rows, before a practice report drops everything but the scores.
    summary = summarize(report)
    report = report | {"summary": summary}
    if report.get("split") == "practice":
        report = report | {"rows": practice_rows(cast(list[dict[str, object]], report["rows"]))}
    json_path.write_text(json.dumps(report, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    md_path.write_text(markdown(report, summary) + "\n", encoding="utf-8")
    return json_path, md_path

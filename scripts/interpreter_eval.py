"""Score a model against the 2A interpreter suite in `evals/interpreter`.

The suite is labelled data, not code. This runner builds the invented 25-song library in a
temporary folder and database, sends each case through `MusicBot.chat` (the same path the
server uses), and scores the intent the engine received. It never opens the live database and
never prints a case prompt. The held-out and practice splits are opened only after their seal
matches, and logging is off while they run. A practice report holds no case or reply text.

Run it against an installed model on the Ollama host:

    uv run python -m scripts.interpreter_eval --model qwen3.5:9b --split dev
    uv run python -m scripts.interpreter_eval --model qwen3.5:9b --split practice
    uv run python -m scripts.interpreter_eval --model qwen3.5:9b --split heldout

The report lands in `evals/interpreter/reports/`, which git ignores.
"""

# This file is the command line. The jobs live beside it:
#   interpreter_eval_suite    the suite files, the seal and the label shapes
#   interpreter_eval_library  the temporary library and each case's starting state
#   interpreter_eval_runner   sends the cases to the model; timings and VRAM
#   interpreter_eval_faults   injected outages and broken replies
#   interpreter_eval_score    one answer against its label
#   interpreter_eval_summary  a run against the pass marks
#   interpreter_eval_report   the JSON and Markdown files

import argparse
import asyncio
import json
import logging
import sys

from scripts.interpreter_eval_report import write_report
from scripts.interpreter_eval_runner import ControlsError, ModelError, evaluate
from scripts.interpreter_eval_suite import SEALED, MissingSplitError, SealError
from scripts.interpreter_eval_summary import summarize


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--model", required=True)
    parser.add_argument("--split", choices=("dev", "practice", "heldout"), default="dev")
    parser.add_argument("--ollama-url", default="http://127.0.0.1:11434")
    parser.add_argument("--runs", type=int, default=3)
    parser.add_argument("--case", action="append", help="Run only these case ids (repeatable).")
    parser.add_argument(
        "--no-check",
        action="store_true",
        help="Turn the chat's check call off, to measure the bot without it.",
    )
    args = parser.parse_args(argv)
    if args.runs < 1:
        parser.error("--runs must be at least 1")
    # An Ollama error body is logged as a warning, and it can echo the request. A held-out or
    # practice run must not print one of its cases, so logging is off until it ends.
    sealed = args.split in SEALED
    if sealed:
        logging.disable(logging.CRITICAL)
    try:
        report = asyncio.run(evaluate(args))
    except (MissingSplitError, SealError) as exc:
        print(f"Stopped: {exc}", file=sys.stderr)
        return 2
    except ModelError as exc:
        print(f"Stopped: {exc}", file=sys.stderr)
        if isinstance(exc, ControlsError):
            print(
                "Open item: the run did not use the required interpreter controls.",
                file=sys.stderr,
            )
        return 2
    finally:
        if sealed:
            logging.disable(logging.NOTSET)
    json_path, md_path = write_report(report)
    summary = summarize(report)
    shown = ["rates", "timing", "hard_gate_failures"]
    if "failed_checks" in summary:
        # Practice only: how many cases failed each check, so prompt work has something to
        # steer by while the cases stay unread.
        shown.append("failed_checks")
    print(json.dumps({key: summary[key] for key in shown}))
    print(f"Report: {json_path}")
    print(f"Table: {md_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

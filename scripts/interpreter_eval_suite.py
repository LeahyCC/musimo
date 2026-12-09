"""Reading the interpreter suite: its files, its seal and the shape of its labels."""

import hashlib
import json
import subprocess
from pathlib import Path
from typing import cast

SUITE = Path(__file__).resolve().parent.parent / "evals" / "interpreter"
REPORTS = SUITE / "reports"
SPELLED = {"artists", "exclude_artists", "albums", "genres", "exclude_genres"}


class SealError(RuntimeError):
    """The held-out file is not the one that was sealed."""


class MissingSplitError(RuntimeError):
    """The split asked for has no file. Suite version 2 has no held-out set until one is sealed."""


def read_json(path: Path) -> object:
    with path.open(encoding="utf-8") as handle:
        return cast(object, json.load(handle))


def digest(path: Path) -> str:
    """The SHA-256 of parsed JSON, sorted and without spaces, the same as the suite test."""
    canonical = json.dumps(
        read_json(path), sort_keys=True, separators=(",", ":"), ensure_ascii=False
    )
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def load_split(split: str, suite: Path = SUITE) -> dict[str, object]:
    """Load a split, checking the held-out seal before its cases are read into the report."""
    path = suite / f"{split}.json"
    if not path.exists():
        if split == "heldout":
            # Version 1's held-out cases were opened on 8 December 2026 and folded into
            # dev.json. A new set is written and sealed by a session that does no prompt work.
            raise MissingSplitError(
                "There is no held-out set: suite version 2 has none until a new one is written "
                "and sealed. Nothing was run."
            )
        raise MissingSplitError(f"There is no {path.name} in {suite}. Nothing was run.")
    if split == "heldout":
        if not (suite / "seal.json").exists():
            raise SealError("heldout.json has no seal.json beside it. Nothing was run.")
        seal = cast(dict[str, object], read_json(suite / "seal.json"))
        if digest(path) != seal.get("sha256"):
            raise SealError("The held-out file does not match seal.json. Nothing was run.")
    data = read_json(path)
    if not isinstance(data, dict):
        raise ValueError(f"{path} is not a suite file")
    return cast(dict[str, object], data)


def first_spelling(filters: dict[str, object]) -> dict[str, object]:
    """A concrete intent: take the first spelling of each genre or artist alternative."""
    out = dict(filters)
    for name in SPELLED & out.keys():
        values = out[name]
        if isinstance(values, list):
            out[name] = [str(value).split("|")[0] for value in values]
    return out


def _as_dict(value: object) -> dict[str, object]:
    return value if isinstance(value, dict) else {}


def _ids(value: object) -> list[str]:
    return [str(item) for item in value] if isinstance(value, list) else []


def git_sha() -> str:
    try:
        return subprocess.run(
            ["git", "rev-parse", "HEAD"],
            capture_output=True,
            text=True,
            check=True,
            cwd=SUITE.parent.parent,
        ).stdout.strip()
    except (OSError, subprocess.SubprocessError):
        return ""

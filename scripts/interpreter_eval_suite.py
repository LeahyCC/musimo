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
    """A sealed file is not the one that was sealed."""


class MissingSplitError(RuntimeError):
    """The split asked for has no file."""


# The splits whose cases prompt work never reads, each with the seal checked before it is
# opened. The held-out seal keeps a frozen prompt honest. The practice seal is not there to stop
# runs, which may be as many as prompt work likes: it makes any later edit to a case show.
SEALS = {"heldout": "seal.json", "practice": "practice.seal.json"}
SEALED = frozenset(SEALS)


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
    """Load a split, checking a sealed split's seal before its cases are read into the report."""
    path = suite / f"{split}.json"
    if not path.exists():
        if split == "heldout":
            # The sealed set is written by a session that does no prompt work. Without it
            # there is nothing a model can be passed on.
            raise MissingSplitError(
                "There is no held-out set: heldout.json is missing. Nothing was run."
            )
        raise MissingSplitError(f"There is no {path.name} in {suite}. Nothing was run.")
    if split in SEALS:
        seal_path = suite / SEALS[split]
        if not seal_path.exists():
            raise SealError(f"{path.name} has no {seal_path.name} beside it. Nothing was run.")
        seal = cast(dict[str, object], read_json(seal_path))
        if digest(path) != seal.get("sha256"):
            raise SealError(f"{path.name} does not match {seal_path.name}. Nothing was run.")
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

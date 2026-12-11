"""The runner: checks the model, sends each case to it, and records timings and VRAM."""

import argparse
import platform
import shutil
import subprocess
import tempfile
import threading
import time
from collections.abc import AsyncIterator, Iterator, Sequence
from contextlib import asynccontextmanager, contextmanager
from dataclasses import dataclass, field
from datetime import UTC, datetime
from pathlib import Path
from typing import cast

import httpx

from backend.core.audio_recipes import registered
from backend.core.store import Store
from backend.library.bot_select import Selector
from backend.library.engine import Engine
from backend.library.engine_contract import Intent
from backend.library.music_bot import MusicBot
from backend.library.player import Player
from scripts.interpreter_eval_faults import FaultTransport
from scripts.interpreter_eval_library import (
    SOUND_RECIPE,
    build_library,
    playback_state,
    request_for,
    reset_case,
)
from scripts.interpreter_eval_score import (
    CaseScore,
    invalid_reply,
    note_engine_ids,
    reply_text,
    result_ids,
    score_case,
)
from scripts.interpreter_eval_suite import _as_dict, _ids, git_sha, load_split

SEED = 42

# The 2A gates in docs/v2-gates.md are frozen at this context size. The app now sizes num_ctx
# from the model up to `music_bot_context_cap` (32768 by default), so the runner pins the cap to
# this value in its own temporary settings to keep scoring the same request the gates mean.
NUM_CTX = 8192


class ModelError(RuntimeError):
    """The model cannot be evaluated as the gates require."""


class ControlsError(ModelError):
    """The stop was about the interpreter controls: thinking, temperature, seed or num_ctx."""


def runner_settings(ollama_url: str, model: str) -> dict[str, object]:
    """The settings the runner writes into its temporary store before the live run."""
    return {
        "ollama_url": ollama_url,
        "ollama_model": model,
        "music_bot_context_cap": NUM_CTX,
    }


def check_controls(body: dict[str, object], thinking: bool) -> None:
    """Stop the run when an interpreter request is not the one the gates were frozen for."""
    options = _as_dict(body.get("options"))
    if thinking and body.get("think") is not False:
        raise ControlsError("The interpreter did not turn thinking off. Nothing was scored.")
    if options.get("temperature") != 0 or options.get("seed") != SEED:
        raise ControlsError(
            f"The interpreter sent temperature {options.get('temperature')} and seed "
            f"{options.get('seed')}, expected 0 and {SEED}. Nothing was scored."
        )
    if options.get("num_ctx") != NUM_CTX:
        raise ControlsError(
            f"The interpreter sent num_ctx {options.get('num_ctx')}, expected {NUM_CTX}. "
            "Nothing was scored."
        )


@contextmanager
def engine_timer(sink: list[float], intents: list[dict[str, object]]) -> Iterator[None]:
    """Record every `Engine.run`, so interpreter and engine time are reported apart and an
    id outside the library cannot pass unseen."""
    original = Engine.run

    def timed(self: Engine, intent: Intent, open_ids: Sequence[str] = ()) -> dict[str, object]:
        started = time.perf_counter()
        try:
            return original(self, intent, open_ids)
        finally:
            sink.append(time.perf_counter() - started)
            intents.append(intent.model_dump())

    Engine.run = timed  # type: ignore[method-assign]
    try:
        yield
    finally:
        Engine.run = original  # type: ignore[method-assign]


def _query_vram() -> float | None:
    tool = shutil.which("nvidia-smi")
    if tool is None:
        return None
    try:
        done = subprocess.run(
            [tool, "--query-gpu=memory.used", "--format=csv,noheader,nounits"],
            capture_output=True,
            text=True,
            timeout=5,
            check=True,
        )
    except (OSError, subprocess.SubprocessError):
        return None
    values = [int(line.strip()) for line in done.stdout.splitlines() if line.strip().isdigit()]
    return float(sum(values)) if values else None


class VramSampler:
    def __init__(self) -> None:
        self.peak: float | None = None
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None

    def start(self) -> None:
        self._thread = threading.Thread(target=self._run, daemon=True)
        self._thread.start()

    def _run(self) -> None:
        while not self._stop.is_set():
            value = _query_vram()
            if value is not None and (self.peak is None or value > self.peak):
                self.peak = value
            self._stop.wait(0.5)

    def stop(self) -> float | None:
        self._stop.set()
        if self._thread is not None:
            self._thread.join(timeout=5)
        return self.peak


def _thinking_supported(metadata: dict[str, object]) -> bool:
    thinking = metadata.get("thinking")
    capabilities = metadata.get("capabilities")
    return isinstance(thinking, dict) or (
        isinstance(capabilities, list) and "thinking" in capabilities
    )


def _off_switch(metadata: dict[str, object]) -> bool:
    thinking = metadata.get("thinking")
    if isinstance(thinking, dict):
        values = thinking.get("values")
        if isinstance(values, list) and any(value is False for value in values):
            return True
        return False
    capabilities = metadata.get("capabilities")
    return isinstance(capabilities, list) and "thinking" in capabilities


async def model_info(url: str, model: str) -> dict[str, object]:
    async with httpx.AsyncClient(timeout=10) as client:
        tags = await client.get(url.rstrip("/") + "/api/tags")
        tags.raise_for_status()
        installed = {
            str(row.get("name")): str(row.get("digest") or "")
            for row in tags.json().get("models", [])
            if isinstance(row, dict)
        }
        if model not in installed:
            raise ModelError(f"{model} is not installed on {url}.")
        show = await client.post(url.rstrip("/") + "/api/show", json={"model": model})
        show.raise_for_status()
        metadata = cast(dict[str, object], show.json())
        if not metadata.get("digest"):
            metadata["digest"] = installed[model]
    if _thinking_supported(metadata) and not _off_switch(metadata):
        raise ControlsError(
            f"{model} thinks but /api/show lists no off switch, so thinking cannot be turned "
            "off. It was not evaluated."
        )
    return metadata


async def unload(url: str, model: str) -> None:
    """Ask Ollama to unload the model so the first request is a real cold load."""
    try:
        async with httpx.AsyncClient(timeout=10) as client:
            await client.post(
                url.rstrip("/") + "/api/generate",
                json={"model": model, "keep_alive": 0},
            )
    except httpx.HTTPError:
        pass


async def ps_info(url: str, model: str) -> dict[str, object] | None:
    try:
        async with httpx.AsyncClient(timeout=10) as client:
            rows = (await client.get(url.rstrip("/") + "/api/ps")).json().get("models", [])
    except (httpx.HTTPError, ValueError):
        return None
    for row in rows:
        if isinstance(row, dict) and str(row.get("name")) == model:
            return row
    return None


@dataclass
class Session:
    """One temporary library and the bot that answers on it, shared by every case of a run."""

    store: Store
    player: Player
    ids: dict[str, str]
    transport: FaultTransport
    bot: MusicBot


@asynccontextmanager
async def eval_session(
    folder: Path, ollama_url: str, model: str, upstream: httpx.AsyncBaseTransport
) -> AsyncIterator[Session]:
    """The eval library in `folder`, with `MusicBot` calling `upstream` through the faults.

    `evaluate` passes the real Ollama transport. The replay test passes a fake one, so a perfect
    answer goes through exactly the path a model's answer does.
    """
    store, player, ids = await build_library(folder)
    try:
        store.update(runner_settings(ollama_url, model))
        transport = FaultTransport(upstream)
        async with httpx.AsyncClient(transport=transport, timeout=120) as client:
            bot = MusicBot(Selector(store, player, new_seed=lambda: 0), client)
            with registered(SOUND_RECIPE, lambda phrase: [1.0, 0.0, 0.0]):
                yield Session(store, player, ids, transport, bot)
    finally:
        store.close()


@dataclass
class CaseRun:
    """What one run of one case did: the chat result and what it touched on the way."""

    result: dict[str, object]
    error: str | None
    mutated: bool
    wall_ms: float
    engine_ms: list[float] = field(default_factory=list)
    engine_intents: list[dict[str, object]] = field(default_factory=list)


def previous_song_ids(case: dict[str, object], ids: dict[str, str]) -> list[str]:
    return [ids[key] for key in _ids(_as_dict(case.get("previous")).get("songs"))]


async def run_case(session: Session, case: dict[str, object]) -> CaseRun:
    """Set the case's state, send its request through `MusicBot.chat`, and record the result."""
    store, player, ids = session.store, session.player, session.ids
    proposal_id = reset_case(store, case, ids)
    request = request_for(case, ids, proposal_id)
    session.transport.reset(str(case.get("fault") or ""))
    run = CaseRun(result={}, error=None, mutated=False, wall_ms=0.0)
    before = playback_state(store, player)
    started = time.perf_counter()
    try:
        with engine_timer(run.engine_ms, run.engine_intents):
            run.result = await session.bot.chat(request)
    except Exception as exc:  # an outage must still be scored, not crash
        run.error = f"{type(exc).__name__}: {exc}"
    run.wall_ms = (time.perf_counter() - started) * 1000
    run.mutated = playback_state(store, player) != before
    return run


def score_run(case: dict[str, object], run: CaseRun, ids: dict[str, str]) -> CaseScore:
    """Score one run with the real scorer, including any id that reached the engine."""
    score = score_case(
        case,
        run.result,
        ids,
        previous_ids=previous_song_ids(case, ids),
        error=run.error,
        mutated=run.mutated,
    )
    note_engine_ids(score, run.engine_intents, set(ids.values()))
    return score


async def evaluate(args: argparse.Namespace) -> dict[str, object]:
    data = load_split(args.split)
    cases = cast(list[dict[str, object]], data.get("cases"))
    if args.case:
        wanted = set(args.case)
        cases = [case for case in cases if str(case.get("id")) in wanted]
    metadata = await model_info(args.ollama_url, args.model)
    digest_value = str(metadata.get("digest") or "")
    thinking = _thinking_supported(metadata)
    controls: dict[str, object] = {}
    controls_ok = True
    primary_bodies: list[dict[str, object]] = []

    with tempfile.TemporaryDirectory(prefix="musimo-interpreter-") as folder:
        async with eval_session(
            Path(folder), args.ollama_url, args.model, httpx.AsyncHTTPTransport()
        ) as session:
            context_cap = session.store.current().music_bot_context_cap
            session.bot.check_pass = not getattr(args, "no_check", False)
            transport = session.transport
            await unload(args.ollama_url, args.model)
            idle = _query_vram()
            sampler = VramSampler()
            sampler.start()
            rows: list[dict[str, object]] = []
            try:
                for case in cases:
                    case_id = str(case.get("id") or "")
                    runs: list[dict[str, object]] = []
                    scores: list[CaseScore] = []
                    for run_number in range(args.runs):
                        run = await run_case(session, case)
                        primary = transport.primary()
                        interpreter_ms = (
                            sum(float(str(call.get("seconds") or 0)) for call in transport.calls)
                            * 1000
                        )
                        for call in primary:
                            body = _as_dict(call.get("body"))
                            options = _as_dict(body.get("options"))
                            if not controls:
                                controls = {
                                    "think": body.get("think"),
                                    "temperature": options.get("temperature"),
                                    "seed": options.get("seed"),
                                    "num_ctx": options.get("num_ctx"),
                                    "keep_alive": body.get("keep_alive"),
                                }
                            primary_bodies.append(body)
                            check_controls(body, thinking)
                        score = score_run(case, run, session.ids)
                        scores.append(score)
                        result = run.result
                        runs.append(
                            {
                                "run": run_number + 1,
                                "error": run.error,
                                "action": result.get("action"),
                                **reply_text(result, args.split),
                                **invalid_reply(args.split, primary),
                                "scope": result.get("scope"),
                                "ids": result_ids(result),
                                "score": score.as_dict(),
                                "interpreter_ms": round(interpreter_ms, 1),
                                "engine_ms": round(sum(run.engine_ms) * 1000, 1),
                                "wall_ms": round(run.wall_ms, 1),
                                "load_duration": next(
                                    (
                                        call.get("load_duration")
                                        for call in primary
                                        if call.get("load_duration") is not None
                                    ),
                                    None,
                                ),
                            }
                        )
                    stable = all(run["score"] == runs[0]["score"] for run in runs[1:])
                    rows.append(
                        {
                            "case": case_id,
                            "fault": case.get("fault"),
                            "stable": stable,
                            "runs": runs,
                            "score": scores[0].as_dict() if scores else {},
                        }
                    )
            finally:
                peak = sampler.stop()

    ps = await ps_info(args.ollama_url, args.model)
    return {
        "suite": data.get("suite"),
        "version": data.get("version"),
        "split": args.split,
        "timestamp": datetime.now(UTC).isoformat(),
        "git_sha": git_sha(),
        "model": args.model,
        "model_digest": digest_value,
        "platform": platform.platform(),
        "python": platform.python_version(),
        "settings": {
            "ollama_url": args.ollama_url,
            "temperature": 0,
            "seed": SEED,
            "num_ctx": NUM_CTX,
            "music_bot_context_cap": context_cap,
            "runs": args.runs,
            "check_pass": not getattr(args, "no_check", False),
        },
        "controls": controls,
        "controls_ok": controls_ok,
        "rows": rows,
        "vram": {
            "idle_mb": idle,
            "peak_mb": peak,
            "rise_mb": (peak - idle) if peak is not None and idle is not None else None,
            "ps": ps,
            "no_cpu_offload": bool(
                isinstance(ps, dict)
                and ps.get("size") is not None
                and ps.get("size_vram") == ps.get("size")
            ),
            "available": idle is not None,
        },
    }

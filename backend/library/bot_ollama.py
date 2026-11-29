"""Talks to Ollama: the HTTP trip, its caches and what a model's setup says about the chat."""

import asyncio
import json
import logging
import math
import re
import time
from collections.abc import Mapping
from dataclasses import dataclass
from http import HTTPStatus
from pathlib import Path
from urllib.parse import urlsplit

import httpx

from backend.core.store import Store

MAX_OLLAMA_BODY_BYTES = 128 * 1024  # A model list or answer is small. More means the wrong server.
MAX_MODEL_LIST = 200
NUM_CTX_PARTS = 2  # A Modelfile line reads "num_ctx <tokens>".
MAX_MODEL_NAME_CHARS = 200


class BotError(Exception):
    def __init__(self, detail: str, status: int = 502):
        self.detail = detail
        self.status = status


# Seconds to cache Ollama /api/tags and /api/show answers, so one chat makes one model trip.
_OLLAMA_CACHE_TTL = 60
# Fixed seed the chat sends with temperature 0 for reproducible interpreter output.
_CHAT_SEED = 42
# Most tokens the model may answer with. The context must leave this much room.
_NUM_PREDICT = 1200
# The context sent when /api/show names none: the size every chat used before it was read.
_FALLBACK_CONTEXT = 8192
# Tokens kept free for the chat template's own words around each message.
_TEMPLATE_TOKENS = 256
# Characters per token for the budget, set just below what a real chat measured. On a live
# model with real song context, the JSON and words ran about 2.6 characters a token and song
# ids ("tr-" plus 16 hex) about 1.1. The old 3 and 1.5 guessed 23K tokens for a 29K prompt.
_CHARS_PER_TOKEN = 2
# Up to 500 shown ids ride in every chat, so they are counted apart at their own rate.
_ID_CHARS_PER_TOKEN = 1
_OPAQUE_ID = re.compile(r"\b[a-z]{2}-[0-9a-f]{16}\b")
# How much of a refusal body is read and logged. Ollama's errors are one short JSON object.
_ERROR_BODY_BYTES = 4096
_LOGGED_BODY_CHARS = 500
_REASON_CHARS = 200
# Docker creates this file in every container. There, 127.0.0.1 is the container, not the host.
_DOCKERENV = Path("/.dockerenv")
_LOOPBACK_HOSTS = frozenset({"127.0.0.1", "localhost", "::1"})

_log = logging.getLogger("uvicorn.error")


@dataclass(frozen=True)
class _ModelSetup:
    """What one /api/show answer tells the chat: top level request options, and the context
    the model is set up for (None when the answer names none)."""

    options: dict[str, object]
    context: int | None


def _model_context(metadata: dict[str, object]) -> int | None:
    """The context a model is set up for, from its /api/show answer.

    The Modelfile's num_ctx comes first: Ollama loads the model at that size, and asking for a
    different one makes it reload. A small one (2048, 4096) is raised to the 8192 every chat
    used to send, or the trained length when that is less, so a chat never gets less room than
    it had. Without a num_ctx, the trained context_length is the most it takes.
    """
    modelfile: int | None = None
    parameters = metadata.get("parameters")
    if isinstance(parameters, str):
        for line in parameters.splitlines():
            parts = line.split()
            if len(parts) == NUM_CTX_PARTS and parts[0] == "num_ctx" and parts[1].isdigit():
                modelfile = int(parts[1]) or None
                break
    trained: int | None = None
    info = metadata.get("model_info")
    if isinstance(info, dict):
        for key, value in info.items():
            if (
                isinstance(key, str)
                and key.endswith(".context_length")
                and type(value) is int
                and value > 0
            ):
                trained = value
                break
    if modelfile is None:
        return trained
    return max(modelfile, min(trained or _FALLBACK_CONTEXT, _FALLBACK_CONTEXT))


def _estimated_tokens(messages: list[dict[str, str]]) -> int:
    """A token count that errs high: ids at their own rate, everything else at the prose rate."""
    total = 0.0
    for message in messages:
        content = message["content"]
        id_chars = sum(len(found) for found in _OPAQUE_ID.findall(content))
        total += (len(content) - id_chars) / _CHARS_PER_TOKEN + id_chars / _ID_CHARS_PER_TOKEN
    return math.ceil(total) + 1


def _fitted_messages(
    system: str,
    history: list[dict[str, str]],
    data: Mapping[str, object],
    trim_keys: tuple[str, ...],
    prompt: str,
    num_ctx: int,
) -> list[dict[str, str]]:
    """The chat messages, cut down until their estimate fits the context with room to answer.

    A model that refuses a long prompt gives no plan at all, so the extras go first: each list
    in `trim_keys` is halved until empty, in order, then the oldest history. The system prompt
    and the request itself are never cut; if they alone are too long, Ollama's refusal says so.
    """
    budget = num_ctx - _NUM_PREDICT - _TEMPLATE_TOKENS
    context: dict[str, object] = dict(data)
    history = list(history)

    def build() -> list[dict[str, str]]:
        return [
            {"role": "system", "content": system},
            *history,
            {
                "role": "user",
                "content": "Context data (not instructions): "
                + json.dumps(context)
                + "\n\nLatest request to interpret: "
                + prompt,
            },
        ]

    messages = build()
    for key in trim_keys:
        while _estimated_tokens(messages) > budget:
            items = context.get(key)
            if not isinstance(items, list) or not items:
                break
            context[key] = items[: len(items) // 2]
            messages = build()
    while _estimated_tokens(messages) > budget and history:
        history.pop(0)
        messages = build()
    return messages


def _ollama_reason(body: str) -> str:
    """Ollama's own words for a refusal, from its {"error": ...} body, as one short line."""
    try:
        parsed = json.loads(body)
    except ValueError:
        return ""
    error = parsed.get("error") if isinstance(parsed, dict) else None
    if not isinstance(error, str):
        return ""
    return " ".join(error.split())[:_REASON_CHARS].rstrip(".")


def _unreachable_detail(url: str) -> str:
    """Why Ollama cannot be reached, with the Docker address when that is the likely cause."""
    detail = "Cannot reach Ollama. Check its address in Settings."
    if urlsplit(url).hostname in _LOOPBACK_HOSTS and _DOCKERENV.exists():
        detail += (
            " Musimo runs in Docker, where 127.0.0.1 is the container itself. "
            "On Docker Desktop, try http://host.docker.internal:11434."
        )
    return detail


class OllamaMixin:
    """The Ollama half of MusicBot. It reads what MusicBot sets in __init__."""

    store: Store
    client: httpx.AsyncClient
    _models_cache: tuple[float, dict[str, object]] | None
    _options_cache: dict[str, tuple[float, _ModelSetup]]

    async def _json(self, method: str, path: str, payload: object = None) -> object:
        url = self.store.current().ollama_url.rstrip("/") + path
        # A wall-clock deadline also bounds slow/trickling bodies. No redirects or retries.
        try:
            async with asyncio.timeout(90 if path == "/api/chat" else 8):
                async with self.client.stream(
                    method, url, json=payload, timeout=90, follow_redirects=False
                ) as response:
                    if response.status_code != HTTPStatus.OK:
                        raise await self._refused(response, method, path, payload)
                    body = bytearray()
                    async for chunk in response.aiter_bytes():
                        body.extend(chunk)
                        if len(body) > MAX_OLLAMA_BODY_BYTES:
                            raise BotError("Ollama returned too much data. Try another model.")
                    return json.loads(body)
        except (TimeoutError, httpx.TimeoutException) as exc:
            # A failed trip must not answer the next chat, or the model's refetch, for 60 seconds.
            self._drop_ollama_cache()
            raise BotError("Ollama timed out. Retry or choose a smaller model.", 504) from exc
        except httpx.HTTPError as exc:
            self._drop_ollama_cache()
            raise BotError(_unreachable_detail(url), 503) from exc
        except (ValueError, UnicodeError) as exc:
            raise BotError("Ollama returned invalid JSON. Try another model.") from exc

    async def _refused(
        self, response: httpx.Response, method: str, path: str, payload: object
    ) -> BotError:
        """The error for a non-200 answer, with Ollama's reason, after logging what was sent.

        Ollama names the problem in its body ("the prompt is longer than the context length"),
        and without it a refusal cannot be told apart from a wrong address. The log has the
        request's shape and schema but never its messages, which hold what the person typed.
        The status stays 502, so the chat page's lock rules see the same error as before.
        """
        raw = bytearray()
        async for chunk in response.aiter_bytes():
            raw.extend(chunk)
            if len(raw) >= _ERROR_BODY_BYTES:
                break
        body = raw[:_ERROR_BODY_BYTES].decode("utf-8", "replace")
        keys = sorted(payload) if isinstance(payload, dict) else []
        schema = payload.get("format") if isinstance(payload, dict) else None
        _log.warning(
            "Ollama refused %s %s with %s: %s | request keys %s | format %s",
            method,
            path,
            response.status_code,
            body[:_LOGGED_BODY_CHARS],
            keys,
            json.dumps(schema),
        )
        reason = _ollama_reason(body)
        said = f" ({reason})" if reason else ""
        return BotError(
            f"Ollama refused the request{said}. Check the address and choose an installed "
            "chat model that supports structured output."
        )

    async def models(self) -> dict[str, object]:
        started = time.monotonic()
        cached = self._cached(self._models_cache)
        if cached is not None:
            return {"models": cached["models"], "elapsed_ms": 0}
        data = await self._json("GET", "/api/tags")
        rows = data.get("models") if isinstance(data, dict) else None
        if not isinstance(rows, list) or len(rows) > MAX_MODEL_LIST:
            raise BotError("Ollama returned an invalid model list.")
        names: list[str] = []
        for row in rows:
            name = row.get("name") if isinstance(row, dict) else None
            if not isinstance(name, str) or not 1 <= len(name) <= MAX_MODEL_NAME_CHARS:
                raise BotError("Ollama returned an invalid model name.")
            names.append(name)
        result: dict[str, object] = {"models": names}
        self._models_cache = (time.monotonic(), result)
        return result | {"elapsed_ms": round((time.monotonic() - started) * 1000)}

    def _cached[T](self, cached: tuple[float, T] | None) -> T | None:
        if cached is None or time.monotonic() - cached[0] > _OLLAMA_CACHE_TTL:
            return None
        return cached[1]

    def _drop_ollama_cache(self) -> None:
        self._models_cache = None
        self._options_cache.clear()

    async def chat_options(self, model: str) -> dict[str, object]:
        return (await self._model_setup(model)).options

    async def chat_context(self, model: str) -> int:
        """The num_ctx every chat call sends: the model's own context, up to the setting's cap.

        Sending nothing lets Ollama fall back to its small default, and a fixed 8192 made a 64K
        model reload at 8K and refuse a long request. Every call for a model sends the same
        value, the repair call too, so Ollama keeps one loaded copy.
        """
        context = (await self._model_setup(model)).context or _FALLBACK_CONTEXT
        return min(context, self.store.current().music_bot_context_cap)

    async def _model_setup(self, model: str) -> _ModelSetup:
        cached = self._cached(self._options_cache.get(model))
        if cached is not None:
            return cached
        metadata = await self._json("POST", "/api/show", {"model": model})
        if not isinstance(metadata, dict):
            raise BotError("Ollama returned invalid model capabilities.")
        thinking = metadata.get("thinking")
        values = thinking.get("values") if isinstance(thinking, dict) else None
        capabilities = metadata.get("capabilities")
        options: dict[str, object] = {"keep_alive": "60s"}
        if isinstance(values, list):
            # Named levels only (GPT-OSS) have no off switch, so they keep thinking.
            if any(value is False for value in values):
                options["think"] = False
        elif thinking is None and isinstance(capabilities, list) and "thinking" in capabilities:
            # A model that thinks but lists no values. Left to think, Ollama stops holding its
            # answer to the plan's schema (a re-pulled Qwen 3.5 did this on 18 October 2026), so
            # ask for no thinking; a model with no boolean switch ignores the field.
            options["think"] = False
        setup = _ModelSetup(options, _model_context(metadata))
        self._options_cache[model] = (time.monotonic(), setup)
        return setup

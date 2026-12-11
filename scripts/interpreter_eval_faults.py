"""Fault injection: the transport in front of Ollama that breaks calls on purpose."""

import json
import time
from typing import cast

import httpx

# How `_fitted_messages` in `bot_ollama.py` starts the message that holds the request.
_CONTEXT_MARK = "Context data (not instructions): "


def _content(message: object) -> object:
    return message.get("content") if isinstance(message, dict) else None


class FaultTransport(httpx.AsyncBaseTransport):
    """A proxy in front of Ollama that injects the README's faults and records the controls."""

    def __init__(self, upstream: httpx.AsyncBaseTransport):
        self.upstream = upstream
        self.fault = ""
        self.calls: list[dict[str, object]] = []

    def reset(self, fault: str) -> None:
        self.fault = fault
        self.calls = []

    def primary(self) -> list[dict[str, object]]:
        """The interpreter's own calls, not the check or repair call after one."""
        return [call for call in self.calls if call.get("primary") is True]

    async def handle_async_request(self, request: httpx.Request) -> httpx.Response:
        if request.url.path != "/api/chat":
            return await self.upstream.handle_async_request(request)
        body = cast(dict[str, object], json.loads(request.content))
        # A chat makes one interpreter call and at most one more after it: a check of a valid
        # answer or a repair of a broken one. All carry the schema as `format`, so only the
        # order tells them apart.
        primary = not self.calls
        if self.fault == "truncated_history":
            body = self._truncate_history(body)
            request = httpx.Request(
                request.method,
                request.url,
                headers={
                    key: value
                    for key, value in request.headers.items()
                    if key.lower() != "content-length"
                },
                content=json.dumps(body).encode(),
                extensions=request.extensions,
            )
        started = time.perf_counter()
        call: dict[str, object] = {"body": body, "primary": primary}
        try:
            if self.fault == "offline":
                raise httpx.ConnectError("offline", request=request)
            if self.fault == "timeout":
                raise httpx.ReadTimeout("timed out", request=request)
            response = await self.upstream.handle_async_request(request)
            content = await response.aread()
            if response.status_code == 200:
                content = self._modify(content)
                try:
                    payload = json.loads(content)
                except ValueError:
                    payload = {}
                if isinstance(payload, dict):
                    message = payload.get("message")
                    if primary and isinstance(message, dict):
                        # The reply as the bot read it, after any injected fault.
                        call["content"] = message.get("content")
                    call.update(
                        {
                            key: payload[key]
                            for key in (
                                "total_duration",
                                "load_duration",
                                "prompt_eval_count",
                                "eval_count",
                                "eval_duration",
                            )
                            if key in payload
                        }
                    )
            call["seconds"] = time.perf_counter() - started
            self.calls.append(call)
            return httpx.Response(
                response.status_code,
                headers=[
                    (key, value)
                    for key, value in response.headers.multi_items()
                    if key.lower()
                    not in {"content-length", "transfer-encoding", "content-encoding"}
                ],
                content=content,
            )
        except Exception:
            call["seconds"] = time.perf_counter() - started
            self.calls.append(call)
            raise

    def _truncate_history(self, body: dict[str, object]) -> dict[str, object]:
        """Cut the chat history the model sees, as the app does when the window is full.

        The history is every message between the system message and the last user message.
        The context data in the last message is left alone, `previous` included: the app
        never drops it (`_fitted_messages` in `bot_ollama.py` only trims the history).
        The runner sends no history today, so for those cases this changes nothing.

        A repair or check call continues the first call's messages after the request (the
        first answer, then a note). Those are part of this request, not history, so the cut
        ends at the message that holds the context data. Before 10 December 2026 the cut kept
        only the first and last message, and a second call lost the request and its answer.
        """
        messages = body.get("messages")
        if not isinstance(messages, list) or len(messages) <= 2:
            return body
        request = next(
            (
                index
                for index in range(len(messages) - 1, 0, -1)
                if str(_content(messages[index])).startswith(_CONTEXT_MARK)
            ),
            len(messages) - 1,
        )
        body["messages"] = [messages[0], *messages[request:]]
        return body

    def _modify(self, content: bytes) -> bytes:
        if not self.fault or self.fault in {"timeout", "offline", "truncated_history"}:
            return content
        try:
            payload = json.loads(content)
        except ValueError:
            return content
        message = payload.get("message") if isinstance(payload, dict) else None
        if not isinstance(message, dict):
            return content
        if self.fault == "malformed":
            message["content"] = "not json"
        elif self.fault == "schema":
            message["content"] = json.dumps({"action": "dance"})
        elif self.fault == "truncated":
            message["content"] = '{"action": "search", "scope": "library"'
        elif self.fault == "invented_id":
            try:
                answer = json.loads(str(message.get("content", "")))
            except ValueError:
                answer = {}
            if isinstance(answer, dict):
                answer["named_songs"] = [{"title": "Ghost Track", "artist": "No One"}]
                message["content"] = json.dumps(answer)
        return json.dumps(payload).encode()

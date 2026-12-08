"""Fault injection: the transport in front of Ollama that breaks calls on purpose."""

import json
import time
from typing import cast

import httpx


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
        """The interpreter's own calls, not the one repair call."""
        return [call for call in self.calls if call.get("primary") is True]

    async def handle_async_request(self, request: httpx.Request) -> httpx.Response:
        if request.url.path != "/api/chat":
            return await self.upstream.handle_async_request(request)
        body = cast(dict[str, object], json.loads(request.content))
        # A chat makes one interpreter call and at most one repair after it. Both carry the
        # schema as `format`, so only the order tells them apart.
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
        """Drop the previous state from the context the model sees."""
        messages = body.get("messages")
        if not isinstance(messages, list) or not messages:
            return body
        last = messages[-1]
        if not isinstance(last, dict):
            return body
        content = last.get("content")
        if not isinstance(content, str) or "\n\nLatest request" not in content:
            return body
        head, tail = content.split("\n\nLatest request", 1)
        prefix = "Context data (not instructions): "
        try:
            data = json.loads(head.removeprefix(prefix))
        except ValueError:
            return body
        if isinstance(data, dict):
            data["previous"] = None
            last["content"] = prefix + json.dumps(data) + "\n\nLatest request" + tail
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

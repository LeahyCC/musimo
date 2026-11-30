"""Ollama interprets requests; this service alone chooses library songs."""

import asyncio
import json
import time
from collections.abc import Callable
from dataclasses import replace
from typing import TYPE_CHECKING, Literal

if TYPE_CHECKING:
    from backend.library.engine_contract import Intent
    from backend.library.interpreter import Interpretation, Reply

from http import HTTPStatus

import httpx
from pydantic import (
    ValidationError,
)

from backend.core.audio_recipes import Recipe, recipe_for
from backend.core.store import Store
from backend.library.audio_profile import (
    AudioProfiles,
)
from backend.library.bot_ollama import (
    _CHAT_SEED,
    _NUM_PREDICT,
    OllamaMixin,
    _fitted_messages,
    _ModelSetup,
)
from backend.library.bot_ollama import BotError as BotError
from backend.library.bot_plan import (
    ARTIST_CAP as ARTIST_CAP,
)
from backend.library.bot_plan import (
    MISSING_REFERENCE_QUESTION as MISSING_REFERENCE_QUESTION,
)
from backend.library.bot_plan import (
    AudioGates as AudioGates,
)
from backend.library.bot_plan import (
    BotMessage as BotMessage,
)
from backend.library.bot_plan import (
    BotRequest as BotRequest,
)
from backend.library.bot_plan import (
    Discovery as Discovery,
)
from backend.library.bot_plan import (
    Kept as Kept,
)
from backend.library.bot_plan import (
    Leaning as Leaning,
)
from backend.library.bot_plan import (
    SearchPlan as SearchPlan,
)
from backend.library.bot_plan import (
    SongId as SongId,
)
from backend.library.bot_plan import (
    ValidateSelection as ValidateSelection,
)
from backend.library.bot_plan import (
    negation_only as negation_only,
)
from backend.library.bot_plan import (
    same_octave as same_octave,
)
from backend.library.bot_plan import (
    transport_command,
)
from backend.library.bot_plan import (
    widen_single_bpm as widen_single_bpm,
)
from backend.library.bot_prompts import interpretation_prompt as interpretation_prompt
from backend.library.bot_prompts import system_prompt as system_prompt
from backend.library.bot_select import SelectMixin
from backend.library.player import LibraryView, Player
from backend.library.selection import (
    new_seed,
)

# The chat page locks the composer and refetches models on these. They stay HTTP errors.
# A timeout or a bad model answer is a chat reply instead, so the person sees a sentence.
_HTTP_ERROR_MARKS = (
    "Choose an installed Ollama model first.",
    "no longer installed",
    "Cannot reach Ollama",
)


def _stays_http(exc: BotError) -> bool:
    if exc.status == HTTPStatus.TOO_MANY_REQUESTS:
        return True
    return any(mark in exc.detail for mark in _HTTP_ERROR_MARKS)


class MusicBot(SelectMixin, OllamaMixin):
    def __init__(
        self,
        store: Store,
        player: Player,
        client: httpx.AsyncClient,
        profiles: AudioProfiles | None = None,
        new_seed: Callable[[], int] = new_seed,
    ):
        self.store = store
        self.player = player
        self.client = client
        self.profiles = profiles or AudioProfiles(store)
        # Where a library search gets its generation seed when the request names none.
        self.new_seed = new_seed
        self.busy = False
        self._models_cache: tuple[float, dict[str, object]] | None = None
        self._options_cache: dict[str, tuple[float, _ModelSetup]] = {}

    def active_recipes(self) -> tuple[Recipe | None, Recipe | None]:
        """The scalar and embedding recipes the settings name. Empty, or unregistered, is off."""
        settings = self.store.current()
        scalar = recipe_for(settings.audio_scalar_recipe) if settings.audio_scalar_recipe else None
        embedding = (
            recipe_for(settings.audio_embedding_recipe) if settings.audio_embedding_recipe else None
        )
        if scalar is not None and scalar.kind != "scalar":
            scalar = None
        if scalar is not None:
            scalar = replace(scalar, energy=settings.audio_energy)
        if embedding is not None and embedding.kind != "embedding":
            embedding = None
        return scalar, embedding

    def _song_context(self, view: LibraryView, ids: list[str]) -> list[dict[str, object]]:
        """Up to 12 songs of context for the model, with no paths or raw ids."""
        return [
            {
                key: str(view.by_song[sid].get(key, ""))[:120]
                for key in ("id", "title", "artist", "genre", "year")
            }
            for sid in ids[:12]
            if sid in view.by_song
        ]

    def _previous_context(
        self, view: LibraryView, proposal_id: str | None, previous: SearchPlan | None
    ) -> dict[str, object] | None:
        """The previous state the model should carry over, from the stored proposal if any.

        New clients name the open proposal; old clients still send a previous SearchPlan.
        The stored proposal wins when both are present.
        """
        if proposal_id is not None:
            stored = self.store.proposal_revision(proposal_id, None)
            if stored is not None and stored.get("revision") is not None:
                from backend.library.engine_contract import Intent

                intent = Intent.model_validate(stored["intent"])
                ids = stored["ids"]
                assert isinstance(ids, list)
                return {
                    "proposal_id": proposal_id,
                    "scope": intent.scope,
                    "filters": intent.filters.model_dump(),
                    "songs": self._song_context(view, [str(sid) for sid in ids]),
                }
        if previous is not None:
            return {
                "scope": previous.scope,
                "filters": previous.model_dump(
                    exclude={
                        "action",
                        "explanation",
                        "change_filters",
                        "add_count",
                        "allow_artists",
                        "suggestions",
                        "total_length",
                    }
                ),
            }
        return None

    async def _interpret(
        self,
        request: BotRequest,
        previous: dict[str, object] | None,
    ) -> "Interpretation | Reply":
        """Ask the model once for an Interpretation, with one repair attempt on failure."""
        from backend.library.engine_contract import registry
        from backend.library.interpreter import (
            Interpretation,
            Reply,
            model_schema,
            parse_model_output,
        )

        settings = self.store.current()
        options = await self.chat_options(settings.ollama_model)
        num_ctx = await self.chat_context(settings.ollama_model)
        recipes = self.active_recipes()
        prompt = interpretation_prompt(*recipes)
        schema = model_schema(registry(*recipes))
        view = await asyncio.to_thread(self.player.view)
        remembered = (await asyncio.to_thread(self.store.shown_memory))[1]
        data = {
            "current": self._song_context(view, [request.current_id] if request.current_id else []),
            "reference": self._song_context(
                view, [request.reference_id] if request.reference_id else []
            ),
            "upcoming": self._song_context(view, request.queue_ids),
            "previous": previous,
            "shown": remembered,
        }
        reply = await self._json(
            "POST",
            "/api/chat",
            {
                **options,
                "model": settings.ollama_model,
                "stream": False,
                "format": schema,
                "options": {
                    "temperature": 0,
                    "num_predict": _NUM_PREDICT,
                    "num_ctx": num_ctx,
                    "seed": _CHAT_SEED,
                },
                "messages": _fitted_messages(
                    prompt,
                    [message.model_dump() for message in request.history],
                    data,
                    ("shown", "upcoming"),
                    request.prompt,
                    num_ctx,
                ),
            },
        )
        message = reply.get("message") if isinstance(reply, dict) else None
        content = message.get("content") if isinstance(message, dict) else None
        if (
            not isinstance(content, str)
            or not isinstance(reply, dict)
            or reply.get("done") is not True
        ):
            raise BotError("The model returned an incomplete plan. Retry or choose another model.")
        parsed = parse_model_output(content)
        if isinstance(parsed, Interpretation):
            return parsed
        repaired = await self._repair(content, schema)
        parsed = parse_model_output(repaired)
        return (
            parsed
            if isinstance(parsed, Interpretation)
            else Reply("unsupported", "The model's answer could not be read. Please try again.")
        )

    async def _repair(self, text: str, schema: dict[str, object]) -> str:
        """One second call asking the model to fix malformed JSON against the schema."""
        settings = self.store.current()
        options = await self.chat_options(settings.ollama_model)
        body = {
            **options,
            "model": settings.ollama_model,
            "stream": False,
            "options": {
                "temperature": 0,
                "num_predict": _NUM_PREDICT,
                # The same size as the first call: a different one makes Ollama reload the model.
                "num_ctx": await self.chat_context(settings.ollama_model),
                "seed": _CHAT_SEED,
            },
            "messages": [
                {
                    "role": "system",
                    "content": (
                        "Fix the following broken JSON so it matches this schema exactly. "
                        "Return only the fixed JSON object, no explanation.\n" + json.dumps(schema)
                    ),
                },
                {"role": "user", "content": text},
            ],
        }
        try:
            reply = await self._json("POST", "/api/chat", body)
        except BotError:
            return ""
        message = reply.get("message") if isinstance(reply, dict) else None
        content = message.get("content") if isinstance(message, dict) else None
        return content if isinstance(content, str) else ""

    def _build_intent(
        self,
        interp: "Interpretation",
        request: BotRequest,
        current_ids: list[str] | None,
    ) -> "Intent | Reply":
        """Validate the interpretation and attach scope-specific context."""
        from backend.library.engine_contract import registry
        from backend.library.interpreter import Reply, to_intent

        # A title with no open card is a new preview of those songs, not a refinement.
        if interp.scope == "proposal" and not current_ids and not interp.named_songs:
            return Reply(
                "clarify", "What list would you like to refine? Start with a search first."
            )
        if interp.scope == "queue" and not request.queue_ids:
            return Reply(
                "clarify",
                "There is no upcoming queue to search. Start with a library search first.",
            )

        intent = to_intent(
            interp, list(self.player.view().stored.values()), registry(*self.active_recipes())
        )
        if isinstance(intent, Reply):
            return intent

        context_overrides: dict[str, object] = {}
        if interp.scope == "proposal" and current_ids and not intent.context.proposal_ids:
            context_overrides["proposal_ids"] = current_ids
        elif interp.scope == "queue" and not intent.context.queue_ids:
            context_overrides["queue_ids"] = list(request.queue_ids)

        comparison = (
            intent.filters.similar_to_current
            or intent.filters.energy_compared
            or intent.filters.tempo_compared
        )
        if comparison:
            if not intent.context.reference_id and request.reference_id:
                context_overrides["reference_id"] = request.reference_id
            if (
                not intent.context.reference_id
                and not intent.context.current_id
                and request.current_id
            ):
                context_overrides["current_id"] = request.current_id

        if context_overrides:
            intent = intent.model_copy(
                update={"context": intent.context.model_copy(update=context_overrides)}
            )
        return intent

    async def _run_edit(
        self,
        interp: "Interpretation",
        proposal_id: str,
        revision: int,
        ids: list[str],
    ) -> dict[str, object]:
        """Resolve edit songs and run the proposal edit route."""
        import secrets

        from backend.library.interpreter import Reply, resolve_named_songs
        from backend.library.proposals import Proposals

        if interp.edit is None:
            return await self._reply(Reply("unsupported", "That edit is not supported."))

        edit = interp.edit
        view = self.player.view()
        body: dict[str, object]
        if edit.kind == "another":
            pinned_ids, question = resolve_named_songs(edit.pinned, list(view.stored.values()))
            if question is not None:
                return await self._reply(Reply("clarify", question))
            body = {
                "contract_version": 5,
                "revision": revision,
                "operation_id": "op-" + secrets.token_hex(8),
                "edit": {"kind": "another", "pinned_ids": pinned_ids or None},
            }
        elif edit.kind == "add":
            body = {
                "contract_version": 5,
                "revision": revision,
                "operation_id": "op-" + secrets.token_hex(8),
                "edit": {"kind": "add", "count": edit.count},
            }
        elif edit.kind == "remove":
            remove_ids, question = resolve_named_songs(edit.songs, list(view.stored.values()))
            if question is not None:
                return await self._reply(Reply("clarify", question))
            body = {
                "contract_version": 5,
                "revision": revision,
                "operation_id": "op-" + secrets.token_hex(8),
                "edit": {"kind": "remove", "ids": remove_ids},
            }
        else:
            return await self._reply(Reply("unsupported", "That edit is not supported."))

        edited = await asyncio.to_thread(Proposals(self).edit, proposal_id, body, lambda: False)
        return self._edit_reply(edited)

    async def _reply(self, reply: "Reply") -> dict[str, object]:
        """A non-search reply as an engine result the chat can show directly."""
        from backend.library.engine import Engine
        from backend.library.engine_contract import (
            CONTRACT_VERSION,
            Context,
            EngineError,
            Filters,
            Intent,
        )

        intent = Intent(
            contract_version=CONTRACT_VERSION,
            action=reply.action,
            scope="library",
            filters=Filters(),
            context=Context(),
            explanation=reply.explanation,
        )
        try:
            return Engine(self).run(intent)
        except EngineError as exc:
            intent = intent.model_copy(update={"action": "unsupported", "explanation": exc.message})
            return Engine(self).run(intent)

    async def _legacy_chat(self, request: BotRequest) -> dict[str, object]:
        """The old SearchPlan chat path, kept behind a setting for one release."""
        settings = self.store.current()
        options = await self.chat_options(settings.ollama_model)
        num_ctx = await self.chat_context(settings.ollama_model)
        prompt = system_prompt(*self.active_recipes())
        view = await asyncio.to_thread(self.player.view)

        def context(ids: list[str]) -> list[dict[str, object]]:
            return [
                {
                    key: str(view.by_song[sid].get(key, ""))[:120]
                    for key in ("id", "title", "artist", "genre", "year")
                }
                for sid in ids[:12]
                if sid in view.by_song
            ]

        data = {
            "current": context([request.current_id] if request.current_id else []),
            "reference": context([request.reference_id] if request.reference_id else []),
            "proposal": context(request.proposal_ids),
            "upcoming": context(request.queue_ids),
            "previous_filters": request.previous.model_dump(
                exclude={
                    "action",
                    "explanation",
                    "change_filters",
                    "add_count",
                    "allow_artists",
                    "suggestions",
                    "total_length",
                }
            )
            if request.previous
            else None,
        }
        reply = await self._json(
            "POST",
            "/api/chat",
            {
                **options,
                "model": settings.ollama_model,
                "stream": False,
                "format": SearchPlan.model_json_schema(),
                "options": {
                    "temperature": 0,
                    "num_predict": _NUM_PREDICT,
                    "num_ctx": num_ctx,
                    "seed": _CHAT_SEED,
                },
                "messages": _fitted_messages(
                    prompt,
                    [message.model_dump() for message in request.history],
                    data,
                    ("proposal", "upcoming"),
                    request.prompt,
                    num_ctx,
                ),
            },
        )
        message = reply.get("message") if isinstance(reply, dict) else None
        content = message.get("content") if isinstance(message, dict) else None
        if (
            not isinstance(content, str)
            or not isinstance(reply, dict)
            or reply.get("done") is not True
        ):
            raise BotError("The model returned an incomplete plan. Retry or choose another model.")
        try:
            plan = SearchPlan.model_validate_json(content)
        except ValidationError as exc:
            raise BotError(
                "The model returned an invalid plan. Nothing changed. Try another model."
            ) from exc
        # The server's memory of presented results decides what goes last, never the body.
        remembered = request.model_copy(
            update={"shown_ids": (await asyncio.to_thread(self.store.shown_memory))[1]}
        )
        return await asyncio.to_thread(self.resolve, plan, remembered)

    def _open_proposal(self, request: BotRequest) -> tuple[str, int] | None:
        """The proposal a follow-up applies to.

        A named id is that proposal or none, never a different one. With no id and no
        previous plan (Clear chat, or a request with no card) nothing is pulled in.
        Otherwise the latest stored proposal wins over the browser's plan.
        """
        if request.proposal_id is not None:
            stored = self.store.proposal_revision(request.proposal_id, None)
            revision = stored.get("revision") if isinstance(stored, dict) else None
            if isinstance(revision, int):
                return request.proposal_id, revision
            return None
        if request.previous is None:
            return None
        return self.store.latest_proposal()

    def _chat_fields(self, result: dict[str, object], request: BotRequest) -> dict[str, object]:
        """The fields the chat page reads, filled from the engine result when it has them.

        The engine reports the drawn seed as `seed` and the songs it compared as
        `intent.context`. The page reads `generation_seed`, `reference_id` and `current_id`.
        `intent` is left on the result for the page to store; it wins over the plan.
        """
        intent = result.get("intent")
        context = intent.get("context") if isinstance(intent, dict) else None
        reference = request.reference_id
        current = request.current_id
        if isinstance(context, dict):
            if isinstance(context.get("reference_id"), str):
                reference = context["reference_id"]
            if isinstance(context.get("current_id"), str):
                current = context["current_id"]
        seed = result.get("seed")
        if type(seed) is not int:
            seed = result.get("generation_seed")
        if type(seed) is not int:
            seed = None
        return result | {
            "generation_seed": seed,
            "reference_id": reference,
            "current_id": current,
        }

    def _edit_reply(self, edited: dict[str, object]) -> dict[str, object]:
        """An edit as a chat reply, plus the revision already stored.

        The page shows `stored` and does not create a second proposal from the plan.
        """
        from backend.library.engine import Engine
        from backend.library.engine_contract import Intent

        proposal = edited["proposal"]
        tracks = edited["tracks"]
        assert isinstance(proposal, dict) and isinstance(tracks, list)
        intent = Intent.model_validate(proposal["intent"])
        plan = Engine(self)._plan(intent)
        seed = proposal.get("seed")
        return {
            "status": "ok",
            "action": plan.action,
            "scope": plan.scope,
            "plan": plan.model_dump(),
            "tracks": tracks,
            "total_seconds": proposal["total_seconds"],
            "shortfall_seconds": proposal["shortfall_seconds"],
            "summary": proposal["summary"],
            "seed": seed if type(seed) is int else None,
            "intent": intent.model_dump(),
            "stored": {
                "proposal": proposal,
                "tracks": tracks,
                "missing_ids": edited["missing_ids"],
            },
            "state_changed": False,
        }

    async def chat(self, request: BotRequest) -> dict[str, object]:
        if self.busy:
            raise BotError(
                "The music bot is busy. Try again when the current request finishes.", 429
            )
        self.busy = True
        started = time.monotonic()
        try:
            settings = self.store.current()
            if not settings.ollama_model:
                raise BotError("Choose an installed Ollama model first.", 422)
            command = None if settings.music_bot_legacy_chat else transport_command(request.prompt)
            if command is not None:
                # A bare pause, resume or skip needs no model, so it answers before any
                # Ollama call and still works when Ollama is down. The browser applies it.
                result = await self._transport(command)
            else:
                try:
                    models = await self.models()
                    installed = models["models"]
                    if not isinstance(installed, list) or settings.ollama_model not in installed:
                        raise BotError(
                            "The selected model is no longer installed. Choose another.", 422
                        )
                    if settings.music_bot_legacy_chat:
                        result = await self._legacy_chat(request)
                    else:
                        result = await self._interpreted_chat(request)
                except BotError as exc:
                    # The old path still raises. The new path answers, except where the page
                    # locks on the HTTP error (no model, model gone, offline, busy).
                    if settings.music_bot_legacy_chat or _stays_http(exc):
                        raise
                    from backend.library.interpreter import Reply

                    result = await self._reply(Reply("unsupported", exc.detail))
            return self._chat_fields(result, request) | {
                "elapsed_ms": round((time.monotonic() - started) * 1000)
            }
        finally:
            self.busy = False

    async def _transport(self, action: Literal["pause", "resume", "skip"]) -> dict[str, object]:
        """The reply the model path gives for this transport action, without the model."""
        from backend.library.engine import Engine
        from backend.library.engine_contract import EngineError, registry
        from backend.library.interpreter import Interpretation, Reply, to_intent

        intent = to_intent(Interpretation(action=action), [], registry(*self.active_recipes()))
        if isinstance(intent, Reply):
            return await self._reply(intent)
        try:
            return Engine(self).run(intent)
        except EngineError as exc:
            return await self._reply(Reply("unsupported", exc.message))

    async def _interpreted_chat(self, request: BotRequest) -> dict[str, object]:
        """New path: model -> Interpretation -> to_intent -> Engine.run."""
        from backend.library.engine import Engine
        from backend.library.engine_contract import EngineError
        from backend.library.interpreter import Reply

        try:
            current = self._open_proposal(request)
            current_id = current[0] if current is not None else None
            current_revision = current[1] if current is not None else None
            view = await asyncio.to_thread(self.player.view)
            # A named id that is missing is not filled in from the browser plan either.
            browser_previous = None if request.proposal_id is not None else request.previous
            previous = self._previous_context(view, current_id, browser_previous)
            parsed = await self._interpret(request, previous)

            if isinstance(parsed, Reply):
                return await self._reply(parsed)

            current_ids: list[str] | None = None
            if current_id is not None:
                stored = self.store.proposal_revision(current_id, current_revision)
                if stored is not None:
                    ids = stored.get("ids")
                    assert isinstance(ids, list)
                    current_ids = [str(sid) for sid in ids]

            if parsed.action == "edit":
                if current_id is None or current_revision is None or current_ids is None:
                    return await self._reply(
                        Reply("clarify", "What would you like to edit? Start with a search first.")
                    )
                return await self._run_edit(parsed, current_id, current_revision, current_ids)

            if request.scope is not None:
                parsed = parsed.model_copy(update={"scope": request.scope})

            intent_or_reply = self._build_intent(parsed, request, current_ids)
            if isinstance(intent_or_reply, Reply):
                return await self._reply(intent_or_reply)

            return Engine(self).run(intent_or_reply)
        except EngineError as exc:
            if exc.code == "missing_reference":
                # "More like this" or "calmer" with nothing playing is a fair request that
                # lacks a song, not something the bot cannot do: ask for the song.
                return await self._reply(Reply("clarify", MISSING_REFERENCE_QUESTION))
            return await self._reply(Reply("unsupported", exc.message))

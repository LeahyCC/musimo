"""The chat: Ollama reads a request into an Interpretation, and the engine picks the songs.

This is the top of the music bot. It calls the engine, the proposals and the song picking
below it, and none of them imports this module.
"""

import asyncio
import secrets
import time
from http import HTTPStatus
from typing import Literal

import httpx

from backend.library.bot_error import BotError
from backend.library.bot_ollama import (
    _CHAT_SEED,
    _NUM_PREDICT,
    OllamaMixin,
    _fitted_messages,
    _ModelSetup,
)
from backend.library.bot_plan import (
    MISSING_REFERENCE_QUESTION,
    BotRequest,
    Search,
    SearchPlan,
    transport_command,
)
from backend.library.bot_prompts import CHECK_NOTE, interpretation_prompt
from backend.library.bot_select import Selector
from backend.library.engine import Engine
from backend.library.engine_contract import (
    CONTRACT_VERSION,
    Context,
    EngineError,
    Filters,
    Intent,
    SearchFilters,
    registry,
)
from backend.library.interpreter import (
    Interpretation,
    Reply,
    broken_rules,
    model_schema,
    parse_model_output,
    resolve_named_songs,
    shown_filters,
    to_intent,
)
from backend.library.player import LibraryView
from backend.library.proposals import Proposals

# The chat page locks the composer and refetches models on these. They stay HTTP errors.
# A timeout or a bad model answer is a chat reply instead, so the person sees a sentence.
_HTTP_ERROR_MARKS = (
    "Choose an installed Ollama model first.",
    "no longer installed",
    "Cannot reach Ollama",
)


# Most tokens the repair or check call may answer with. One answer is 130 to 230 tokens on
# the two models measured (8 December 2026), so this is about twice a long one. At the first
# call's 1,200 a repair that went wrong ran for 6 to 9 seconds.
_REPAIR_PREDICT = 400
# How much of the first answer the repair or check call is shown. With the note after it and
# the call's own answer, this stays inside the 1,200 tokens the first call kept free, at the
# 2.6 characters a token a real chat measured (see `_CHARS_PER_TOKEN`).
_REPAIR_ECHO_CHARS = 1500


def _stays_http(exc: BotError) -> bool:
    if exc.status == HTTPStatus.TOO_MANY_REQUESTS:
        return True
    return any(mark in exc.detail for mark in _HTTP_ERROR_MARKS)


class MusicBot(OllamaMixin):
    """One chat request at a time: the model call, then the engine or a proposal edit."""

    def __init__(self, selector: Selector, client: httpx.AsyncClient):
        # The song picking the engine runs on. The chat reads the same store and player.
        self.selector = selector
        self.store = selector.store
        self.player = selector.player
        self.client = client
        self.engine = Engine(selector)
        self.proposals = Proposals(selector)
        self.busy = False
        self._models_cache: tuple[float, dict[str, object]] | None = None
        self._options_cache: dict[str, tuple[float, _ModelSetup]] = {}
        # One more model call that checks a valid first answer against the request (see
        # `_check`). The 2A eval turns it off to measure the bot without it.
        self.check_pass = True

    def _song_context(self, view: LibraryView, ids: list[str]) -> list[dict[str, str]]:
        """Up to 12 songs of context for the model: id, title, artist, album, genre and year.

        The raw library id goes to the model too. The model names songs by title and artist, so
        it never hands an id back. File paths are never sent. The album is there so "more from
        this album" can name the playing song's album. It is the album tag the album filter
        reads, not the card's album name, which falls back to the folder for an untagged song.
        """
        return [
            {
                key: str(view.by_song[sid].get(key, ""))[:120]
                for key in ("id", "title", "artist", "album", "genre", "year")
            }
            | {"album": stored.album[:120] if (stored := view.stored.get(sid)) else ""}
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
        # Either way the filters go out in the shape the model writes back (`shown_filters`),
        # so carrying one over is a copy.
        if proposal_id is not None:
            stored = self.store.proposal_revision(proposal_id, None)
            if stored is not None and stored.get("revision") is not None:
                intent = Intent.model_validate(stored["intent"])
                ids = stored["ids"]
                assert isinstance(ids, list)
                return {
                    "proposal_id": proposal_id,
                    "scope": intent.scope,
                    "filters": shown_filters(intent.filters.model_dump()),
                    "songs": self._song_context(view, [str(sid) for sid in ids]),
                }
        if previous is not None:
            # A browser's plan has always been shown with the scope again inside the filters,
            # and no total_length key unless a length was asked for.
            shown = set(SearchFilters.model_fields)
            if previous.total_length is None:
                shown.remove("total_length")
            return {
                "scope": previous.scope,
                "filters": {"scope": previous.scope}
                | shown_filters(previous.model_dump(include=shown)),
            }
        return None

    async def _interpret(
        self,
        request: BotRequest,
        previous: dict[str, object] | None,
    ) -> Interpretation | Reply:
        """Ask the model for an Interpretation, then one more call: a check of a valid
        answer, or a repair of one that could not be used."""
        settings = self.store.current()
        options = await self.chat_options(settings.ollama_model)
        num_ctx = await self.chat_context(settings.ollama_model)
        recipes = self.selector.active_recipes()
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
        messages = _fitted_messages(
            prompt,
            [message.model_dump() for message in request.history],
            data,
            ("shown", "upcoming"),
            request.prompt,
            num_ctx,
        )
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
                "messages": messages,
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
            return (
                await self._check(messages, content, schema, parsed) if self.check_pass else parsed
            )
        unreadable = Reply("unsupported", "The model's answer could not be read. Please try again.")
        # An answer that ran to the token limit has already taken several seconds, and the same
        # model on the same request is likely to run on again. Answer now instead of asking twice.
        if reply.get("done_reason") == "length":
            return unreadable
        repaired = await self._repair(messages, content, schema)
        parsed = parse_model_output(repaired)
        return parsed if isinstance(parsed, Interpretation) else unreadable

    async def _check(
        self,
        messages: list[dict[str, str]],
        content: str,
        schema: dict[str, object],
        first: Interpretation,
    ) -> Interpretation:
        """Ask the model to check its own valid answer against the request, one asked-for
        thing at a time, and return the whole corrected answer.

        Prompt wording tuned on the development cases had stopped helping: gemma scored 98.6% on
        them and about 82% on hard constraints on requests nobody tuned on. On the sealed
        practice set (10 December 2026) this call took gemma from 76 to 80 of 89 on hard
        constraints and 82 to 85 on action and scope, with no case lost there or on the
        development set, for about 0.5 s more. It continues the first call's messages, so Ollama
        reuses the cached prefix. The first answer stands when the check fails, runs to its
        limit or comes back unusable, so a check never makes a chat fail.
        """
        checked = await self._extra_call(
            [
                *messages,
                {"role": "assistant", "content": content[:_REPAIR_ECHO_CHARS]},
                {"role": "user", "content": CHECK_NOTE},
            ],
            schema,
        )
        parsed = parse_model_output(checked) if checked else None
        return parsed if isinstance(parsed, Interpretation) else first

    async def _repair(
        self, messages: list[dict[str, str]], text: str, schema: dict[str, object]
    ) -> str:
        """Ask once more, after the first chat, with the refused answer and the rule it broke.

        The model gets the same messages and schema as the first call, so it answers the request
        again. Shown only the broken answer, it guessed: it turned prose into a search that had
        lost the lengths the person asked for, copied a refused range back unchanged, or wrote
        the schema out until the token limit.
        """
        return await self._extra_call(
            [
                *messages,
                {"role": "assistant", "content": text[:_REPAIR_ECHO_CHARS]},
                {
                    "role": "user",
                    "content": (
                        f"That answer could not be used: {broken_rules(text)}. "
                        "Answer the latest request again as one JSON object that follows the "
                        "schema and this rule. Keep every part that was right."
                    ),
                },
            ],
            schema,
        )

    async def _extra_call(self, messages: list[dict[str, str]], schema: dict[str, object]) -> str:
        """One more chat call after the first: its text, or empty when it failed.

        It has the first call's settings, so Ollama keeps the model and its prompt loaded,
        and a smaller token limit. An answer cut off at that limit is empty too: it could
        not be read anyway.
        """
        settings = self.store.current()
        options = await self.chat_options(settings.ollama_model)
        body = {
            **options,
            "model": settings.ollama_model,
            "stream": False,
            "format": schema,
            "options": {
                "temperature": 0,
                "num_predict": _REPAIR_PREDICT,
                # The same size as the first call: a different one makes Ollama reload the model.
                "num_ctx": await self.chat_context(settings.ollama_model),
                "seed": _CHAT_SEED,
            },
            "messages": messages,
        }
        try:
            reply = await self._json("POST", "/api/chat", body)
        except BotError:
            return ""
        if not isinstance(reply, dict) or reply.get("done_reason") == "length":
            return ""
        message = reply.get("message")
        content = message.get("content") if isinstance(message, dict) else None
        return content if isinstance(content, str) else ""

    def _build_intent(
        self,
        interp: Interpretation,
        request: BotRequest,
        current_ids: list[str] | None,
    ) -> Intent | Reply:
        """Validate the interpretation and attach scope-specific context."""
        # Pause, resume and skip take no scope. A model that adds one ("skip this one" came
        # back with scope queue) still answered the request, so the scope is dropped here. Left
        # in, it put the queue's songs on the intent and the engine refused the skip.
        # A refusal or a question runs no search either, so its scope means nothing too. A
        # refusal filed with scope queue and no queue was turned into the "no queue" question.
        if interp.action in {"pause", "resume", "skip", "unsupported", "clarify"}:
            return to_intent(interp, [], registry(*self.selector.active_recipes()))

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
            interp,
            list(self.player.view().stored.values()),
            registry(*self.selector.active_recipes()),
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
        # A seed in the request repeats a library selection. The engine refuses a seed on any
        # other scope, so it is only passed on for a library search.
        if (
            request.generation_seed is not None
            and intent.seed is None
            and intent.action == "search"
            and intent.scope == "library"
        ):
            intent = intent.model_copy(update={"seed": request.generation_seed})
        return intent

    async def _run_edit(
        self,
        interp: Interpretation,
        proposal_id: str,
        revision: int,
        ids: list[str],
    ) -> dict[str, object]:
        """Resolve edit songs and run the proposal edit route."""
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

        edited = await asyncio.to_thread(self.proposals.edit, proposal_id, body, lambda: False)
        return self._edit_reply(edited)

    async def _reply(self, reply: Reply) -> dict[str, object]:
        """A non-search reply as an engine result the chat can show directly."""
        intent = Intent(
            contract_version=CONTRACT_VERSION,
            action=reply.action,
            scope="library",
            filters=Filters(),
            context=Context(),
            explanation=reply.explanation,
        )
        try:
            return self.engine.run(intent)
        except EngineError as exc:
            intent = intent.model_copy(update={"action": "unsupported", "explanation": exc.message})
            return self.engine.run(intent)

    def _open_proposal(self, request: BotRequest) -> tuple[str, int] | None:
        """The stored list that a follow-up's edit or refinement acts on.

        A named id is that proposal or none, never a different one. With no id and no
        previous plan (Clear chat, or a request with no card) nothing is pulled in.

        `proposal_ids` are the songs of the page's last search answer. With none, that
        search found nothing and has no list, so an older stored one stays out. A
        refinement that found nothing is the exception: it was narrowing the latest
        stored list, which is still the one to narrow.
        """
        if request.proposal_id is not None:
            stored = self.store.proposal_revision(request.proposal_id, None)
            revision = stored.get("revision") if isinstance(stored, dict) else None
            if isinstance(revision, int):
                return request.proposal_id, revision
            return None
        if request.previous is None:
            return None
        if not request.proposal_ids and request.previous.scope != "proposal":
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
        proposal = edited["proposal"]
        tracks = edited["tracks"]
        assert isinstance(proposal, dict) and isinstance(tracks, list)
        intent = Intent.model_validate(proposal["intent"])
        seed = proposal.get("seed")
        return {
            "status": "ok",
            "action": intent.action,
            "scope": intent.scope,
            "plan": Search.of(intent).plan(),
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
            command = transport_command(request.prompt)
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
                    result = await self._interpreted_chat(request)
                except BotError as exc:
                    # A failure is a chat reply, except where the page locks on the HTTP error
                    # (no model, model gone, offline, busy).
                    if _stays_http(exc):
                        raise
                    result = await self._reply(Reply("unsupported", exc.detail))
            return self._chat_fields(result, request) | {
                "elapsed_ms": round((time.monotonic() - started) * 1000)
            }
        finally:
            self.busy = False

    async def _transport(self, action: Literal["pause", "resume", "skip"]) -> dict[str, object]:
        """The reply the model path gives for this transport action, without the model."""
        intent = to_intent(
            Interpretation(action=action), [], registry(*self.selector.active_recipes())
        )
        if isinstance(intent, Reply):
            return await self._reply(intent)
        try:
            return self.engine.run(intent)
        except EngineError as exc:
            return await self._reply(Reply("unsupported", exc.message))

    async def _interpreted_chat(self, request: BotRequest) -> dict[str, object]:
        """Model -> Interpretation -> to_intent -> Engine.run."""
        try:
            current = self._open_proposal(request)
            current_id = current[0] if current is not None else None
            current_revision = current[1] if current is not None else None
            view = await asyncio.to_thread(self.player.view)
            # A named id that is missing is not filled in from the browser plan either.
            browser_previous = None if request.proposal_id is not None else request.previous
            # A plan with no songs behind it is a search that found nothing, so nothing was
            # stored for it. It is still the request this one follows: the model is shown its
            # filters, not the older ones of a stored list.
            found_nothing = browser_previous is not None and not request.proposal_ids
            shown_id = None if found_nothing else current_id
            previous = self._previous_context(view, shown_id, browser_previous)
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

            return self.engine.run(intent_or_reply)
        except EngineError as exc:
            if exc.code == "missing_reference":
                # "More like this" or "calmer" with nothing playing is a fair request that
                # lacks a song, not something the bot cannot do: ask for the song.
                return await self._reply(Reply("clarify", MISSING_REFERENCE_QUESTION))
            return await self._reply(Reply("unsupported", exc.message))

"""The structured entry point: a canonical intent in, real song ids and their snapshot out.

This wraps `Selector.resolve`; it adds no selection rule of its own. It calls no model and
writes nothing: not the queue, a playlist, play history or a receipt. A request it cannot
honour is refused with a typed error, never loosened until it succeeds.
"""

import hashlib
import json
from collections.abc import Iterable, Mapping, Sequence
from datetime import datetime
from zoneinfo import ZoneInfo

from pydantic import BaseModel, ValidationError

from backend.core.audio_recipes import Recipe
from backend.library.audio_profile import BPM_WINDOW, ProfileSet
from backend.library.bot_error import BotError
from backend.library.bot_plan import BotRequest, Kept, Search, SearchPlan, negation_only
from backend.library.bot_select import Selector
from backend.library.engine_contract import (
    ALBUM_GENRE_VERSION,
    CONTRACT_VERSION,
    DISCOVERY_VERSION,
    EDIT_VERSION,
    ENGINE_VERSION,
    MEMORY_VERSION,
    SCALAR_FIELDS,
    SELECTION_LIMIT,
    SUPPORTED_VERSIONS,
    TOTAL_LENGTH_VERSION,
    EngineError,
    ErrorField,
    Intent,
    conflicting_names,
    registry,
    reversed_range,
)
from backend.library.player import LibraryView

# resolve never reads the prompt; BotRequest needs some text.
_PROMPT = "structured intent"
# A snapshot that moves under a request is read again this many times before giving up.
ATTEMPTS = 3


def parse_intent(raw: object, prefix: str = "") -> Intent:
    """A decoded JSON body as an Intent, or the typed error that says why not. `prefix` names
    where the intent sits in a larger body, for the error fields."""
    return parse_body(Intent, raw, SUPPORTED_VERSIONS, "invalid_intent", prefix)


def parse_body[Body: BaseModel](
    model: type[Body], raw: object, versions: tuple[int, ...], invalid: str, prefix: str = ""
) -> Body:
    """A decoded JSON body as `model`, refused with the contract's codes. A body with no
    contract_version field (a refine) has its version checked inside its intent."""
    if not isinstance(raw, dict):
        raise EngineError("malformed_request", "The body must be a JSON object.", 400)
    if "contract_version" in model.model_fields:
        version = raw.get("contract_version")
        if version is None:
            raise EngineError(
                "malformed_request",
                "contract_version is required.",
                400,
                [ErrorField(field=prefix + "contract_version", message="Field required")],
            )
        if type(version) is not int or version not in versions:
            raise EngineError(
                "unsupported_version",
                f"Contract version is not supported. Supported: {list(versions)}.",
                422,
                [ErrorField(field=prefix + "contract_version", message="Unsupported")],
            )
    try:
        return model.model_validate(raw)
    except ValidationError as exc:
        raise refusal(exc, invalid, prefix) from exc


def refusal(exc: ValidationError, invalid: str, prefix: str = "") -> EngineError:
    """The typed error for a body that did not validate: an unknown field, a selection over
    the limit, or anything else as `invalid`."""
    found = exc.errors(include_input=False, include_url=False)

    def field(item: Mapping[str, object]) -> str:
        loc = item["loc"]
        assert isinstance(loc, tuple)
        return prefix + ".".join(str(part) for part in loc)

    unknown = [
        ErrorField(field=field(item), message="Unknown field")
        for item in found
        if item["type"] == "extra_forbidden"
    ]
    if unknown:
        return EngineError(
            "unknown_field", "The body has fields this engine does not know.", 422, unknown
        )
    oversized = [
        ErrorField(field=field(item), message=f"At most {SELECTION_LIMIT}")
        for item in found
        if (item["loc"], item["type"]) == (("filters", "limit"), "less_than_equal")
        or (
            item["type"] == "too_long"
            and item["loc"]
            in {("context", "proposal_ids"), ("context", "queue_ids"), ("context", "keep_ids")}
        )
    ]
    if oversized:
        return EngineError(
            "selection_too_large",
            f"A selection holds at most {SELECTION_LIMIT} songs. Ask for {SELECTION_LIMIT} or "
            "fewer; nothing was cut.",
            422,
            oversized,
        )
    return EngineError(
        invalid,
        "The intent is not valid." if invalid == "invalid_intent" else "The request is not valid.",
        422,
        [ErrorField(field=field(item), message=str(item["msg"])) for item in found[:10]],
    )


def _row(*fields: object) -> str:
    """One row as JSON, so free text holding the separator cannot make two rows look alike."""
    return json.dumps(fields, ensure_ascii=False)


def _digest(parts: Iterable[str]) -> str:
    hasher = hashlib.blake2b(digest_size=16)
    for part in parts:
        hasher.update(part.encode())
        hasher.update(b"\n")
    return hasher.hexdigest()


def _catalogue(view: LibraryView, albums: bool = False) -> tuple[str, str]:
    """Digests of what a song is (what the filters and the duplicate rule read, and the file
    it was measured from) and of its play history, both independent of the order read.

    The album tag is read only by an album filter, so it joins the rows only then, and a
    snapshot without one is the same as before albums could be asked for."""
    songs = sorted(view.stored.values(), key=lambda song: song.song_id)
    what = _digest(
        _row(
            s.song_id,
            s.size,
            s.mtime_ns,
            s.title,
            s.artist,
            s.genre,
            list(s.genres),
            s.year,
            repr(s.duration),
            *((s.album,) if albums else ()),
        )
        for s in songs
    )
    played = _digest(
        _row(s.song_id, s.play_count, s.last_played) for s in songs if s.play_count or s.last_played
    )
    return what, played


def _profiles(recipe: Recipe | None, rows: ProfileSet | None) -> dict[str, object]:
    """A recipe is deterministic and a changed recipe gets a new id, so the id and the state
    of each row (which file it was measured from) stand for the measured values."""
    if recipe is None or rows is None:
        return {"recipe": "", "digest": ""}
    return {
        "recipe": recipe.id,
        "digest": _digest(
            _row(
                p.song_id,
                p.status,
                p.size,
                p.mtime_ns,
                repr(p.tempo_bpm),
                repr(p.energy),
                p.dim,
                p.vector_length,
            )
            for p in sorted(rows.rows.values(), key=lambda p: p.song_id)
        ),
    }


class Engine:
    def __init__(self, selector: Selector):
        self.selector = selector

    def capabilities(self) -> dict[str, object]:
        return {
            "contract_version": CONTRACT_VERSION,
            "supported_versions": list(SUPPORTED_VERSIONS),
            "engine_version": ENGINE_VERSION,
            "capabilities": [item.public() for item in registry(*self.selector.active_recipes())],
        }

    def run(self, intent: Intent, open_ids: Sequence[str] = ()) -> dict[str, object]:
        """Resolve one intent. Everything it reads is captured with the result, and a read
        that changed underneath it is repeated, so the snapshot is the one the ids came from.
        `open_ids` are the songs of the stored revision a proposal refinement or edit was made
        from: the open proposal a discovery lean leans against. Nothing else reads them."""
        self._check_ranges(intent)
        opened = self._open(intent, open_ids)
        scalar, embedding = self.selector.active_recipes()
        self._check_capabilities(intent, scalar, embedding)
        view = self.selector.player.view()
        self._check_songs(intent, view)
        self._check_reference(intent, view, scalar, embedding)
        request = BotRequest(
            prompt=_PROMPT,
            proposal_ids=intent.context.proposal_ids,
            queue_ids=intent.context.queue_ids,
            current_id=intent.context.current_id,
            reference_id=intent.context.reference_id,
            generation_seed=intent.seed,
        )
        for _ in range(ATTEMPTS):
            now = datetime.now(ZoneInfo(self.selector.store.current().music_timezone))
            before = self._snapshot(intent, now, opened)
            # Read after `before`: the same memory revision on both sides of the call means this
            # is the memory the snapshot names, since the revision only ever rises.
            _, shown = self._shown(intent)
            try:
                reply = self.selector.resolve(
                    Search.of(intent),
                    request.model_copy(update={"shown_ids": shown}),
                    now,
                    Kept(tuple(intent.context.keep_ids), intent.context.add_count),
                    opened,
                )
            except BotError as exc:
                raise EngineError("engine_rejected", exc.detail, exc.status) from exc
            if before == self._snapshot(intent, now, opened):
                return self._result(intent, reply, before)
        raise EngineError(
            "snapshot_changed", "The library changed while the request ran. Try again.", 409
        )

    def today(self) -> str:
        """The local day in the music timezone, as the snapshot records it."""
        return (
            datetime.now(ZoneInfo(self.selector.store.current().music_timezone)).date().isoformat()
        )

    def unchanged(
        self, intent: Intent, snapshot: dict[str, object], open_ids: Sequence[str] = ()
    ) -> bool:
        """Whether the inputs a result was read from are still as they were, so something
        read after `run` belongs to the same state. `open_ids` are those `run` was given."""
        now = datetime.now(ZoneInfo(self.selector.store.current().music_timezone))
        stored = {key: value for key, value in snapshot.items() if key not in ("seed", "id")}
        return self._snapshot(intent, now, self._open(intent, open_ids)) == stored

    def _open(self, intent: Intent, open_ids: Sequence[str]) -> tuple[str, ...]:
        """The open proposal's songs when a discovery lean reads them, otherwise none, so a
        balanced search's snapshot does not depend on them."""
        if intent.filters.discovery == "balanced" or intent.scope != "library":
            return ()
        return tuple(dict.fromkeys(open_ids))

    def _check_capabilities(
        self, intent: Intent, scalar: Recipe | None, embedding: Recipe | None
    ) -> None:
        filters = intent.filters
        context = intent.context
        newer = [
            name
            for name, given in (
                ("filters.exclude_ids", bool(filters.exclude_ids)),
                ("context.keep_ids", bool(context.keep_ids)),
                ("context.pinned_ids", bool(context.pinned_ids)),
                ("context.add_count", context.add_count is not None),
            )
            if given
        ]
        if newer and intent.contract_version < EDIT_VERSION:
            raise EngineError(
                "unknown_field",
                f"Kept, pinned and excluded songs need contract version {EDIT_VERSION}.",
                422,
                [ErrorField(field=name, message="Unknown field") for name in newer],
            )
        if filters.discovery != "balanced" and intent.contract_version < DISCOVERY_VERSION:
            raise EngineError(
                "unknown_field",
                f"discovery needs contract version {DISCOVERY_VERSION}.",
                422,
                [ErrorField(field="filters.discovery", message="Unknown field")],
            )
        named = [name for name in ("albums", "exclude_genres") if getattr(filters, name)]
        if named and intent.contract_version < ALBUM_GENRE_VERSION:
            raise EngineError(
                "unknown_field",
                f"albums and exclude_genres need contract version {ALBUM_GENRE_VERSION}.",
                422,
                [ErrorField(field=f"filters.{name}", message="Unknown field") for name in named],
            )
        if filters.total_length is not None:
            if intent.contract_version < TOTAL_LENGTH_VERSION:
                raise EngineError(
                    "unknown_field",
                    f"total_length needs contract version {TOTAL_LENGTH_VERSION}.",
                    422,
                    [ErrorField(field="filters.total_length", message="Unknown field")],
                )
            if filters.target_seconds:
                raise EngineError(
                    "invalid_intent",
                    "Send total_length or target_seconds, not both.",
                    422,
                    [
                        ErrorField(
                            field="filters.target_seconds", message="Conflicts with total_length"
                        )
                    ],
                )
        off: list[str] = []
        if scalar is None:
            off += [name for name in SCALAR_FIELDS if getattr(filters, name)]
        elif not scalar.energy:
            off += [name for name in ("energy", "energy_compared") if getattr(filters, name)]
        if filters.sound and (embedding is None or not embedding.text_aligned):
            off.append("sound")
        if off:
            raise EngineError(
                "unsupported_capability",
                "Those filters need audio analysis that is not enabled.",
                422,
                [ErrorField(field=f"filters.{name}", message="Not available") for name in off],
            )
        if filters.sound and negation_only(filters.sound):
            raise EngineError(
                "unsupported_constraint",
                "A negated description such as no vocals cannot be enforced, so it is refused "
                "rather than dropped.",
                422,
                [ErrorField(field="filters.sound", message="Negation is not supported")],
            )
        if filters.sound and filters.similar_to_current:
            raise EngineError(
                "unsupported_constraint",
                "A description beside similar_to_current would be dropped. Send one of them.",
                422,
                [ErrorField(field="filters.sound", message="Conflicts with similar_to_current")],
            )
        if filters.tempo_min is not None and filters.tempo_min == filters.tempo_max:
            # resolve reads one BPM as a window either side of it, which is looser than asked.
            raise EngineError(
                "unsupported_constraint",
                f"An exact BPM would be widened by {BPM_WINDOW:g} either side. Send a range.",
                422,
                [ErrorField(field="filters.tempo_max", message="Equal to tempo_min")],
            )
        if filters.similar_to_current and embedding is None and (filters.artists or filters.genres):
            # Without a sound profile, resolve replaces artists or genres with the reference's.
            raise EngineError(
                "unsupported_constraint",
                "Without sound profiles, similar_to_current replaces the artist and genre "
                "filters. Send one or the other.",
                422,
                [
                    ErrorField(field=f"filters.{name}", message="Conflicts with similar_to_current")
                    for name in ("artists", "genres")
                    if getattr(filters, name)
                ],
            )
        if intent.action != "search":
            blank = (
                filters.model_dump() == type(filters)().model_dump()
                and intent.scope == "library"
                and intent.seed is None
                and not context.proposal_ids
                and not context.queue_ids
                and not context.keep_ids
                and not context.pinned_ids
                and context.add_count is None
            )
            if not blank:
                raise EngineError(
                    "invalid_intent",
                    f"{intent.action} takes no filters, scope, seed or selection.",
                    422,
                )
        elif intent.explanation:
            raise EngineError(
                "invalid_intent",
                "explanation is only for clarify and unsupported.",
                422,
                [ErrorField(field="explanation", message="Not allowed for search")],
            )

    def _check_songs(self, intent: Intent, view: LibraryView) -> None:
        """Song ids are opaque and must exist. The shown list is memory and is exempt."""
        context = intent.context
        if intent.scope != "proposal" and context.proposal_ids:
            raise EngineError(
                "invalid_intent",
                "proposal_ids belong to scope proposal.",
                422,
                [ErrorField(field="context.proposal_ids", message="Wrong scope")],
            )
        if intent.scope != "queue" and context.queue_ids:
            raise EngineError(
                "invalid_intent",
                "queue_ids belong to scope queue.",
                422,
                [ErrorField(field="context.queue_ids", message="Wrong scope")],
            )
        if intent.scope != "library":
            # resolve draws and reads these only for a library search. A refinement keeps the
            # person's order, so a discovery lean would have nothing to reorder: refused, not
            # dropped.
            ignored = [
                ErrorField(field=name, message="Library scope only")
                for name, given in (
                    ("seed", intent.seed is not None),
                    ("context.shown_ids", context.shown_ids is not None),
                    ("filters.discovery", intent.filters.discovery != "balanced"),
                )
                if given
            ]
            if ignored:
                raise EngineError(
                    "invalid_intent",
                    "A seed, shown_ids and discovery apply to a library search.",
                    422,
                    ignored,
                )
        unknown = [
            ErrorField(field=f"context.{name}", message="Not in the library")
            for name, ids in (
                ("current_id", [context.current_id] if context.current_id else []),
                ("reference_id", [context.reference_id] if context.reference_id else []),
                ("proposal_ids", context.proposal_ids),
                ("queue_ids", context.queue_ids),
                ("keep_ids", context.keep_ids),
            )
            if any(sid not in view.stored for sid in ids)
        ]
        if unknown:
            raise EngineError(
                "unknown_song", "Those song ids are not in the library.", 422, unknown
            )
        self._check_kept(intent, view)
        if intent.action != "search":
            return
        if intent.scope != "library" and not (context.proposal_ids or context.queue_ids):
            raise EngineError(
                "no_selection",
                "There is no selection to refine. Send the songs, or search the library.",
                422,
            )
        filters = intent.filters
        needs = filters.similar_to_current or filters.energy_compared or filters.tempo_compared
        if needs and not (context.reference_id or context.current_id):
            raise EngineError(
                "missing_reference",
                "Choose a current or reference song to compare with.",
                422,
                [ErrorField(field="context.reference_id", message="Required")],
            )

    def _check_kept(self, intent: Intent, view: LibraryView) -> None:
        """Kept songs are placed as they are, so they must make sense together and still play.
        One that cannot is refused by name, never dropped: a pinned song is the person's."""
        context, filters = intent.context, intent.filters
        if not (context.keep_ids or context.pinned_ids or context.add_count is not None):
            return
        bad: list[ErrorField] = []
        if intent.scope != "library":
            bad.append(ErrorField(field="context.keep_ids", message="Library scope only"))
        if len(set(context.keep_ids)) != len(context.keep_ids):
            bad.append(ErrorField(field="context.keep_ids", message="A song is listed twice"))
        if not set(context.pinned_ids) <= set(context.keep_ids):
            bad.append(ErrorField(field="context.pinned_ids", message="Must be kept songs"))
        if context.add_count == 0 and not context.keep_ids:
            bad.append(
                ErrorField(field="context.add_count", message="Nothing kept and nothing added")
            )
        if set(filters.exclude_ids) & set(context.keep_ids):
            bad.append(ErrorField(field="filters.exclude_ids", message="A kept song is excluded"))
        if bad:
            raise EngineError("invalid_intent", "The kept songs do not fit together.", 422, bad)
        if len(context.keep_ids) + (context.add_count or 0) > SELECTION_LIMIT:
            raise EngineError(
                "selection_too_large",
                f"A selection holds at most {SELECTION_LIMIT} songs. Nothing was cut.",
                422,
                [ErrorField(field="context.add_count", message=f"At most {SELECTION_LIMIT}")],
            )
        unplayable = [
            ErrorField(field=f"context.keep_ids.{sid}", message="The file is unavailable")
            for sid in context.keep_ids
            if self.selector.player.local_file(sid) is None
        ]
        if unplayable:
            raise EngineError(
                "song_unavailable",
                "A kept song cannot be played now, so it is not dropped quietly. Remove it, or "
                "try again when its folder is back.",
                409,
                unplayable,
            )

    def _check_reference(
        self, intent: Intent, view: LibraryView, scalar: Recipe | None, embedding: Recipe | None
    ) -> None:
        """A comparison with a reference that has no fresh measurement cannot be evaluated.
        resolve says so only in words beside an empty list, which reads like no match."""
        filters = intent.filters
        if intent.action != "search":
            return
        reference = view.stored.get(intent.context.reference_id or intent.context.current_id or "")
        if reference is None:
            return
        needs: list[tuple[str, Recipe]] = []
        if scalar is not None and (filters.energy_compared or filters.tempo_compared):
            needs.append(
                ("energy_compared" if filters.energy_compared else "tempo_compared", scalar)
            )
        if embedding is not None and filters.similar_to_current:
            needs.append(("similar_to_current", embedding))
        missing = [
            ErrorField(field=f"filters.{name}", message=f"No fresh {recipe.id} measurement")
            for name, recipe in needs
            if self.selector.profiles.profiles(recipe).fresh(reference) is None
        ]
        if missing:
            raise EngineError(
                "reference_unmeasured",
                "The reference song has not been measured, so there is nothing to compare with.",
                422,
                missing,
            )

    def _check_ranges(self, intent: Intent) -> None:
        """A range given back to front matches nothing, and a name both asked for and left out
        cannot be both, so each is refused before anything else is read. The message keeps the
        "Value error" lead it had when a pydantic model made it, since the field text is what a
        client sees."""
        conflict = reversed_range(intent.filters) or conflicting_names(intent.filters)
        if conflict is not None:
            raise EngineError(
                "invalid_intent",
                "The filters conflict.",
                422,
                [ErrorField(field="filters", message=f"Value error, {conflict}")],
            )

    def _snapshot(
        self, intent: Intent, now: datetime, opened: tuple[str, ...] = ()
    ) -> dict[str, object]:
        """Every input besides the intent that decides the ids. A seed alone is not enough:
        the same seed over another catalogue, history, likes, reference, day or shown list is
        another selection, nor, for a discovery lean, over another open proposal. The files on
        disk are read as they are when songs are filled, and are not part of this."""
        selector = self.selector
        view = selector.player.view()
        scalar, embedding = selector.active_recipes()
        what, played = _catalogue(view, albums=bool(intent.filters.albums))
        liked = sorted(selector.liked())
        memory, shown = self._shown(intent)
        body: dict[str, object] = {
            "engine_version": ENGINE_VERSION,
            "contract_version": CONTRACT_VERSION,
            "catalogue": {"revision": view.revision, "songs": len(view.stored), "digest": what},
            "history": {"digest": played},
            "likes": {"count": len(liked), "digest": _digest(liked)},
            "audio": {
                "scalar": _profiles(
                    scalar, selector.profiles.profiles(scalar) if scalar is not None else None
                ),
                "embedding": _profiles(
                    embedding,
                    selector.profiles.profiles(embedding) if embedding is not None else None,
                ),
            },
            "reference_id": intent.context.reference_id,
            "current_id": intent.context.current_id,
            "local_day": now.date().isoformat(),
            "timezone": selector.store.current().music_timezone,
            # A disabled folder hides its files from the fill without changing the catalogue.
            "roots": {"digest": _digest(_row(*root) for root in self._roots())},
            "shown": {
                # The memory revision the list was read at; null when the request named its own
                # list or reads none. A changed memory is another snapshot.
                "memory_revision": memory,
                "count": len(shown),
                "unknown": sum(1 for sid in shown if sid not in view.stored),
                "digest": _digest(shown),
            },
        }
        if intent.filters.discovery != "balanced" and intent.scope == "library":
            # Only a lean reads the open proposal, so a balanced snapshot is as it was.
            body["open"] = {"count": len(opened), "digest": _digest(opened)}
        return body

    def _shown(self, intent: Intent) -> tuple[int | None, list[str]]:
        """The songs a library search puts last, and the memory revision they were read at:
        the intent's own list, or the server's memory. Other scopes read none."""
        given = intent.context.shown_ids
        if intent.scope != "library" or intent.action != "search":
            return None, []
        if given is not None:
            return None, given
        if intent.contract_version < MEMORY_VERSION:
            # Before version 4 an omitted list meant none, so an older request is unchanged.
            return None, []
        return self.selector.store.shown_memory()

    def _roots(self) -> list[tuple[str, int]]:
        store = self.selector.store
        with store.lock:
            found = store.db.execute(
                "SELECT path, enabled FROM library_roots ORDER BY path"
            ).fetchall()
        return [(str(row["path"]), int(row["enabled"])) for row in found]

    def _result(
        self, intent: Intent, reply: dict[str, object], snapshot: dict[str, object]
    ) -> dict[str, object]:
        plan = reply["plan"]
        tracks = reply["tracks"]
        assert isinstance(plan, dict) and isinstance(tracks, list)
        # Read as the routes will read it when the browser sends it back, so a reply never
        # carries a plan the next request would be refused for.
        SearchPlan.model_validate(plan)
        if plan["action"] != intent.action:
            # resolve turned the search into a refusal. Said as an error, not as a result.
            raise EngineError("unsupported_capability", plan["explanation"] or "Refused.", 422)
        # The seed is drawn inside resolve when the intent has none, so it joins the snapshot
        # after the two reads. It is what makes the draw repeatable.
        full = snapshot | {"seed": reply["generation_seed"]}
        return {
            "contract_version": CONTRACT_VERSION,
            "engine_version": ENGINE_VERSION,
            "status": "ok",
            "action": plan["action"],
            "scope": plan["scope"],
            "ids": [str(track["id"]) for track in tracks],
            "tracks": tracks,
            "total_seconds": reply["total_seconds"],
            "shortfall_seconds": reply["shortfall_seconds"],
            # Set only with filters.total_length: the target, mode, total, deviation and limits.
            "duration": reply.get("duration"),
            "summary": reply["summary"],
            "seed": reply["generation_seed"],
            "snapshot": full | {"id": _digest([json.dumps(full, sort_keys=True)])},
            # With the seed it drew, so posting it back repeats this selection as it stands.
            "intent": intent.model_copy(update={"seed": reply["generation_seed"]}).model_dump(),
            "plan": plan,
            # Nothing was played, queued, saved or recorded.
            "state_changed": False,
        }

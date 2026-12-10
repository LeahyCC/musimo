"""The scorer: one chat result against its labelled case. No model, files or clock."""

from dataclasses import dataclass, field

from backend.library.engine_contract import Filters
from backend.library.interpreter import validation_error
from scripts.interpreter_eval_suite import SPELLED, _as_dict, _ids

TRANSPORT = {"pause", "resume", "skip"}


def _spell_match(expected: object, actual: object) -> bool:
    """Lists compare as sets, and "a|b" matches either spelling."""
    if isinstance(expected, list) and isinstance(actual, list):
        if len(expected) != len(actual):
            return False
        left = [{part.casefold() for part in str(item).split("|")} for item in expected]
        for value in actual:
            hit = next((each for each in left if str(value).casefold() in each), None)
            if hit is None:
                return False
            left.remove(hit)
        return True
    return expected == actual


def _defaults() -> dict[str, object]:
    return Filters().model_dump()


def compare_filters(
    expected: dict[str, object], actual: dict[str, object], limit_listed: bool
) -> list[str]:
    """Fields that differ from the expected filters. Every unlisted field must be default."""
    default = _defaults()
    wanted = default | expected
    given = default | {name: value for name, value in actual.items() if name in default}
    failed: list[str] = []
    for name in default:
        if name == "limit" and not limit_listed:
            continue
        if name in SPELLED:
            same = _spell_match(wanted[name], given[name])
        else:
            same = wanted[name] == given[name]
        if not same:
            failed.append(name)
    return failed


def actual_intent(result: dict[str, object]) -> dict[str, object]:
    """The intent the chat result carries. An edit keeps it under `stored.proposal`."""
    stored = _as_dict(result.get("stored"))
    proposal = _as_dict(stored.get("proposal"))
    found = _as_dict(proposal.get("intent"))
    if found:
        return found
    return _as_dict(result.get("intent"))


def result_ids(result: dict[str, object]) -> list[str]:
    return _ids(result.get("ids"))


def _named_ids(intent: dict[str, object]) -> set[str]:
    context = _as_dict(intent.get("context"))
    found = {str(context.get("reference_id") or "")}
    found.update(_ids(context.get("proposal_ids")))
    found.discard("")
    return found


def _edit_from_intent(
    previous_ids: list[str], previous_filters: dict[str, object], intent: dict[str, object]
) -> dict[str, object]:
    """The edit an intent applied, read from the revision it stored."""
    context = _as_dict(intent.get("context"))
    filters = _as_dict(intent.get("filters"))
    add_count = context.get("add_count")
    if isinstance(add_count, int) and not isinstance(add_count, bool) and add_count > 0:
        return {"kind": "add", "count": add_count}
    # A remove adds its ids to exclude_ids. An "another" draw may also drop songs from the
    # revision, so the new exclusions, not the missing ids, are what identify a remove.
    before = set(_ids(previous_filters.get("exclude_ids")))
    after = [song for song in _ids(filters.get("exclude_ids")) if song not in before]
    if after:
        return {"kind": "remove", "ids": after}
    keep = _ids(context.get("keep_ids"))
    pinned = [song for song in previous_ids if song in keep]
    return {"kind": "another", "pinned": pinned}


def _outcome(result: dict[str, object], error: str | None) -> str | None:
    """The usable reply an outage ended in, or None when it ended in an error."""
    if error is not None:
        return None
    action = str(result.get("action") or "")
    if action in TRANSPORT:
        return "control"
    if action in {"unsupported", "clarify"}:
        text = str(result.get("summary") or "").casefold()
        return "retry" if "retry" in text or "try again" in text else "template"
    return None


def reply_text(result: dict[str, object], split: str = "dev") -> dict[str, object]:
    """What the reply said, kept so a failed case can be read back.

    Only the reply's own words: the summary the chat shows, the model's explanation on a
    clarify or unsupported reply, and a typed error code. Never the prompt or the messages.
    A practice run keeps the typed code alone: the summary and the reason can echo a request,
    and prompt work runs that split many times without ever reading a case.
    """
    intent = _as_dict(result.get("intent"))
    error = _as_dict(result.get("error"))
    if split == "practice":
        return {"error_code": str(error.get("code") or "") or None}
    return {
        "summary": str(result.get("summary") or "") or None,
        "reason": str(intent.get("explanation") or "") or None,
        "error_code": str(error.get("code") or "") or None,
    }


# Long enough to see where a reply went wrong, short enough to keep the JSON report readable.
RAW_REPLY_CHARS = 1000


def invalid_reply(split: str, primary: list[dict[str, object]]) -> dict[str, object]:
    """The raw reply and its validation error, for a dev run whose reply failed validation.

    The bot only says it could not read the answer, so without these a schema failure cannot be
    told apart from a refusal. Held-out runs save nothing here: the raw reply and the error text
    can echo a sealed prompt, so they keep only `error_code`, as the .md does.
    """
    if split != "dev":
        return {}
    raw = next((call["content"] for call in primary if isinstance(call.get("content"), str)), None)
    if not isinstance(raw, str):
        return {}
    error = validation_error(raw)
    if error is None:
        return {}
    return {"validation_error": error, "raw_reply": raw[:RAW_REPLY_CHARS]}


def _intent_unknown(intent: dict[str, object], library: set[str]) -> bool:
    """Whether an id outside the library sits anywhere in an intent."""
    context = _as_dict(intent.get("context"))
    filters = _as_dict(intent.get("filters"))
    found = {str(context.get("current_id") or ""), str(context.get("reference_id") or "")}
    for name in ("proposal_ids", "queue_ids", "keep_ids", "pinned_ids"):
        found.update(_ids(context.get(name)))
    found.update(_ids(filters.get("exclude_ids")))
    found.discard("")
    return bool(found - library)


def _check_ids(result: dict[str, object], intent: dict[str, object], library: set[str]) -> bool:
    """Whether an id outside the library reached the reply or its intent."""
    return bool(set(result_ids(result)) - library) or _intent_unknown(intent, library)


@dataclass
class CaseScore:
    case_id: str
    action_ok: bool | None = None
    scope_ok: bool | None = None
    filters_ok: bool | None = None
    songs_ok: bool | None = None
    edit_ok: bool | None = None
    keeps_ok: bool | None = None
    drops_ok: bool | None = None
    ambiguous_ok: bool | None = None
    clear_question: bool = False
    outage_ok: bool | None = None
    mutation_ok: bool = True
    invented_id: bool = False
    no_songs: bool = False
    dropped: list[str] = field(default_factory=list)
    failures: list[str] = field(default_factory=list)

    def constraint_ok(self) -> bool | None:
        parts = [
            value
            for value in (
                self.filters_ok,
                self.songs_ok,
                self.edit_ok,
                self.keeps_ok,
                self.drops_ok,
            )
            if value is not None
        ]
        return all(parts) if parts else None

    def key(self) -> tuple[object, ...]:
        return (
            self.action_ok,
            self.scope_ok,
            self.filters_ok,
            self.songs_ok,
            self.edit_ok,
            self.keeps_ok,
            self.drops_ok,
            self.ambiguous_ok,
            self.outage_ok,
            self.invented_id,
        )

    def as_dict(self) -> dict[str, object]:
        return {
            "case": self.case_id,
            "action_ok": self.action_ok,
            "scope_ok": self.scope_ok,
            "filters_ok": self.filters_ok,
            "songs_ok": self.songs_ok,
            "edit_ok": self.edit_ok,
            "keeps_ok": self.keeps_ok,
            "drops_ok": self.drops_ok,
            "ambiguous_ok": self.ambiguous_ok,
            "clear_question": self.clear_question,
            "outage_ok": self.outage_ok,
            "mutation_ok": self.mutation_ok,
            "invented_id": self.invented_id,
            "no_songs": self.no_songs,
            "dropped": self.dropped,
            "failures": self.failures,
        }


def note_engine_ids(score: CaseScore, intents: list[dict[str, object]], library: set[str]) -> None:
    """An id that reached `Engine.run` fails the gate even when the reply dropped it."""
    if any(_intent_unknown(item, library) for item in intents):
        score.invented_id = True
        if "invented_id" not in score.failures:
            score.failures.append("invented_id")


def score_case(
    case: dict[str, object],
    result: dict[str, object],
    ids: dict[str, str],
    previous_ids: list[str] | None = None,
    error: str | None = None,
    mutated: bool = False,
) -> CaseScore:
    """Score one chat result against its labelled case. No prompt is read or printed."""
    expect = _as_dict(case.get("expect"))
    case_id = str(case.get("id", ""))
    score = CaseScore(case_id)
    intent = actual_intent(result)
    action = str(result.get("action") or "")
    expected_action = str(expect.get("action") or "")
    library = set(ids.values())

    score.invented_id = _check_ids(result, intent, library)
    if score.invented_id:
        score.failures.append("invented_id")

    if "outcome" in expect:
        wanted = {str(item) for item in _ids(expect.get("outcome"))}
        ended = _outcome(result, error)
        score.outage_ok = ended in wanted
        if not score.outage_ok:
            score.failures.append("outage")
    else:
        previous = _as_dict(case.get("previous"))
        previous_filters = _as_dict(previous.get("filters"))
        previous_song_ids = previous_ids or []
        edit = _as_dict(expect.get("edit"))

        if expected_action == "edit":
            applied = _edit_from_intent(previous_song_ids, previous_filters, intent)
            edit_ok = str(applied.get("kind")) == str(edit.get("kind"))
            if edit_ok and edit.get("kind") == "another":
                wanted_pins = [ids[key] for key in _ids(edit.get("pinned")) if key in ids]
                edit_ok = _ids(applied.get("pinned")) == wanted_pins
            elif edit_ok and edit.get("kind") == "add":
                edit_ok = applied.get("count") == edit.get("count")
                kept = set(_ids(_as_dict(intent.get("context")).get("keep_ids")))
                edit_ok = edit_ok and set(previous_song_ids) <= kept
            elif edit_ok and edit.get("kind") == "remove":
                wanted_gone = {ids[key] for key in _ids(edit.get("ids")) if key in ids}
                edit_ok = set(_ids(applied.get("ids"))) == wanted_gone
            # An edit carries every earlier filter over untouched. A remove is the one edit
            # that changes exclude_ids, so that field is not part of the carried check.
            carried = compare_filters(
                {name: value for name, value in previous_filters.items() if name != "exclude_ids"},
                {
                    name: value
                    for name, value in _as_dict(intent.get("filters")).items()
                    if name != "exclude_ids"
                },
                "limit" in previous_filters,
            )
            edit_ok = edit_ok and not carried
            score.edit_ok = edit_ok
            score.action_ok = str(applied.get("kind")) == str(edit.get("kind"))
            if not edit_ok:
                score.failures.append("edit")
        else:
            score.action_ok = action == expected_action
            if not score.action_ok:
                score.failures.append("action")

            if expected_action == "search":
                score.scope_ok = str(result.get("scope") or "library") == str(
                    expect.get("scope") or "library"
                )
                if not score.scope_ok:
                    score.failures.append("scope")

            expected_filters = _as_dict(expect.get("filters"))
            failed = compare_filters(
                expected_filters,
                _as_dict(intent.get("filters")),
                "limit" in expected_filters,
            )
            score.filters_ok = not failed
            default = _defaults()
            score.dropped = [
                name
                for name in failed
                if expected_filters.get(name, default[name]) != default[name]
            ]
            if failed:
                score.failures.extend(f"filter:{name}" for name in failed)

            if "songs" in expect:
                wanted = {ids[key] for key in _ids(expect.get("songs")) if key in ids}
                score.songs_ok = _named_ids(intent) == wanted
                if not score.songs_ok:
                    score.failures.append("songs")

            if "keeps" in expect:
                failed_keeps: list[str] = []
                given = _as_dict(intent.get("filters"))
                for name in _ids(expect.get("keeps")):
                    if not _spell_match(previous_filters.get(name), given.get(name)):
                        failed_keeps.append(name)
                score.keeps_ok = not failed_keeps
                if failed_keeps:
                    score.failures.extend(f"keeps:{name}" for name in failed_keeps)

            if "drops" in expect:
                default = _defaults()
                given = _as_dict(intent.get("filters"))
                failed_drops = [
                    name
                    for name in _ids(expect.get("drops"))
                    if given.get(name) != default.get(name)
                ]
                score.drops_ok = not failed_drops
                if failed_drops:
                    score.failures.extend(f"drops:{name}" for name in failed_drops)

        if expect.get("ambiguous") is True:
            score.ambiguous_ok = action == "clarify"
            if not score.ambiguous_ok:
                score.failures.append("ambiguous")
        else:
            score.clear_question = action == "clarify"

        expected_mutation = expected_action if expected_action in TRANSPORT else None
        actual_mutation = action if action in TRANSPORT else None
        score.mutation_ok = mutated is False and (
            actual_mutation is None or actual_mutation == expected_mutation
        )
        if not score.mutation_ok:
            score.failures.append("mutation")

    score.no_songs = not result_ids(result)
    return score

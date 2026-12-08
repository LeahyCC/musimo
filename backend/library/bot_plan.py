"""What `Selector.resolve` runs on, the chat's request and plan shapes, and the tempo and
energy gates that read the filters.

The filters themselves are defined once, in engine_contract.py. `Search` is what resolve is
given. `SearchPlan` is only the flat `plan` object the chat routes send and take back.
"""

import math
from dataclasses import dataclass, replace
from typing import Annotated, Literal, get_args

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    StringConstraints,
    ValidationError,
    model_validator,
)

from backend.library.audio_profile import (
    BPM_WINDOW,
    FileIdentity,
    Profile,
    ProfileSet,
    energy_band,
    tempo_band,
)
from backend.library.bot_error import BotError
from backend.library.duration import Item, Outcome, TotalLength, bounds
from backend.library.engine_contract import (
    Action,
    Filters,
    Intent,
    Scope,
    SearchFilters,
    SongId,
    reversed_range,
)
from backend.library.genres import is_genre_word
from backend.library.selection import SEED_LIMIT, SHOWN_LIMIT

MAX_SELECTION_SONGS = 500  # Matches the `le=500` bounds on the intent fields.

# How many places one artist may fill in a result, unless the plan names that artist.
ARTIST_CAP = 2
# Asked when a comparison ("more like this", "calmer") arrives with no song playing or named.
MISSING_REFERENCE_QUESTION = "Which song should I base it on? Play one, or name it."


@dataclass(frozen=True)
class Kept:
    """What an edit of a stored proposal carries into a library search. Never part of the
    chat's body: only the engine builds it, from a stored revision.

    `ids` are kept first, in this order, as they are: not filtered again, and counted towards
    the artist cap, the title rule, the limit and a length. With `new_songs` None the search
    fills as the filters say after the kept songs; with a number it adds at most that many,
    and the limit and a `target_seconds` fill add no more. The songs never picked are the
    filters' own `exclude_ids`."""

    ids: tuple[str, ...] = ()
    new_songs: int | None = None


def _add_within(
    total_length: TotalLength, items: list[Item], taken: list[Item], count: int, cut: bool
) -> Outcome:
    """Add up to `count` items to `taken`, in walk order, skipping any that would reach the
    ceiling or break the artist cap or the title rule. Whether the total then meets the target
    is reported; a total the kept songs already put past the ceiling is proven unmet."""
    floor, ceiling, _ = bounds(total_length.mode, total_length.seconds)
    total = sum(item.ms for item in taken)
    groups: dict[str, int] = {}
    keys: set[object] = set()
    for item in taken:
        if item.group is not None:
            groups[item.group] = groups.get(item.group, 0) + 1
        if item.unique is not None:
            keys.add(item.unique)
    picked: list[int] = []
    work = 0
    for index, item in enumerate(items):
        if len(picked) >= count:
            break
        work += 1
        if ceiling is not None and total + item.ms >= ceiling:
            continue
        if item.group is not None and groups.get(item.group, 0) >= ARTIST_CAP:
            continue
        if item.unique is not None and item.unique in keys:
            continue
        picked.append(index)
        total += item.ms
        if item.group is not None:
            groups[item.group] = groups.get(item.group, 0) + 1
        if item.unique is not None:
            keys.add(item.unique)
    met = total >= floor and (ceiling is None or total < ceiling)
    past = ceiling is not None and sum(item.ms for item in taken) >= ceiling
    complete = len(picked) >= count or not cut
    unmet: Literal["", "proven", "not_found"] = "" if met else ("proven" if past else "not_found")
    return Outcome(picked, total, met, unmet, None, 0, complete, work)


ShortText = Annotated[str, StringConstraints(min_length=1, max_length=120)]
Suggestion = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=60)]
# The names `change_filters` may hold. Part of the old chat plan's wire shape and frozen with
# it: the server always answers with an empty list, so a new filter does not join this.
FilterName = Literal[
    "artists",
    "exclude_artists",
    "genres",
    "year_from",
    "year_to",
    "favourites",
    "history",
    "exclude_played_days",
    "min_seconds",
    "max_seconds",
    "target_seconds",
    "tempo",
    "tempo_min",
    "tempo_max",
    "energy",
    "energy_compared",
    "tempo_compared",
    "sound",
]
# A sound phrase made only of these words names nothing to look for. An embedding reads "no
# vocals" as vocals, so such a phrase is dropped rather than encoded.
NEGATION_WORDS = frozenset(
    {
        "no",
        "not",
        "nothing",
        "without",
        "minus",
        "dont",
        "don't",
        "never",
        "vocals",
        "vocal",
        "explicit",
    }
)


# A whole prompt that is one of these is a transport command and needs no model, so it still
# answers when Ollama is down. The words are the ones the interpretation prompt maps. Anything
# longer, such as "pause the hip hop", goes to the model.
_TRANSPORT_PROMPTS: dict[str, Literal["pause", "resume", "skip"]] = {
    "pause": "pause",
    "stop": "pause",
    "resume": "resume",
    "carry on": "resume",
    "skip": "skip",
    "skip this": "skip",
}


def transport_command(prompt: str) -> Literal["pause", "resume", "skip"] | None:
    """The transport action a bare command asks for, or None for anything else."""
    words = " ".join(prompt.casefold().split()).rstrip(".!")
    return _TRANSPORT_PROMPTS.get(words)


@dataclass(frozen=True)
class Search:
    """What `Selector.resolve` runs: what to do, where to look and the contract's filters.
    The engine builds one from an intent. Nothing here is a wire shape.

    `add_count` and `suggestions` are things only the old chat plan could say, and the engine
    never sets them: add that many songs to the open proposal after rechecking its songs, and
    up to three follow-ups to offer beside a question or a refusal."""

    action: Action
    scope: Scope
    filters: Filters
    explanation: str = ""
    add_count: int = 0
    suggestions: tuple[str, ...] = ()

    @classmethod
    def of(cls, intent: Intent) -> "Search":
        return cls(intent.action, intent.scope, intent.filters, intent.explanation)

    def with_filters(self, **changed: object) -> "Search":
        """This search with some filters replaced. The values are used as given, not
        validated again: a genre copied from a song's tags may be longer than a typed one."""
        return replace(self, filters=self.filters.model_copy(update=changed))

    def plan(self) -> dict[str, object]:
        """The flat `plan` object of a reply, in the shape `SearchPlan` reads back. It holds
        the filters a person can ask for, so not `exclude_ids` or `discovery`.
        `change_filters` and `allow_artists` are always empty: they were the old chat model's
        way to say what a follow-up changed, and the page still expects the keys."""
        return {
            "action": self.action,
            "scope": self.scope,
            "change_filters": [],
            "allow_artists": [],
            "add_count": self.add_count,
            **self.filters.model_dump(include=set(SearchFilters.model_fields)),
            "explanation": self.explanation,
            "suggestions": list(self.suggestions),
        }


# The flat `plan` object on the wire: a chat reply carries one (`Search.plan`), the browser
# sends it back as `previous`, and the validate route takes one. It is the contract's filters
# and the words around them, with no rule of its own, so a filter added to `SearchFilters` is
# accepted and sent back here with no edit. Kept as a comment, not a docstring, so the route's
# published schema gains no description.
class SearchPlan(SearchFilters):
    action: Literal["search", "pause", "resume", "skip", "unsupported", "clarify"]
    scope: Scope
    change_filters: list[FilterName] = Field(max_length=18)
    allow_artists: list[ShortText] = Field(
        max_length=10,
        description="Previously excluded artists explicitly allowed again. Removing names from "
        "exclude_artists alone does not withdraw them; name them here.",
    )
    add_count: int = Field(ge=0, le=500)
    explanation: str = Field(max_length=400)
    suggestions: list[Suggestion] = Field(
        default_factory=list,
        max_length=3,
        description="Only for clarify or unsupported: up to three short follow-up requests the "
        "user could send next, in their words. Otherwise [].",
    )

    @model_validator(mode="after")
    def ranges(self) -> "SearchPlan":
        conflict = reversed_range(self)
        if conflict is not None:
            raise ValueError(conflict)
        return self

    def search(self) -> Search:
        """This plan as what resolve runs."""
        return Search(
            self.action,
            self.scope,
            Filters(**{name: getattr(self, name) for name in SearchFilters.model_fields}),
            self.explanation,
            self.add_count,
            tuple(self.suggestions),
        )


class BotMessage(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    role: Literal["user", "assistant"]
    content: str = Field(min_length=1, max_length=2000)


class BotRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    prompt: str = Field(min_length=1, max_length=2000)
    history: list[BotMessage] = Field(default_factory=list, max_length=8)
    previous: SearchPlan | None = None
    proposal_ids: list[SongId] = Field(default_factory=list, max_length=500)
    queue_ids: list[SongId] = Field(default_factory=list, max_length=500)
    current_id: SongId | None = None
    reference_id: SongId | None = None
    # Where the person chose to look. When set it wins over the model's own reading of the words.
    scope: Scope | None = None
    # Repeats a library selection against the same library state. None draws a fresh one.
    generation_seed: int | None = Field(default=None, ge=0, lt=SEED_LIMIT)
    # Songs shown lately. A library search puts them after the other songs that fit as well; it
    # never excludes them. `chat` replaces this with the server's memory, so a body cannot
    # disagree with it; the engine fills it from the intent or the same memory.
    shown_ids: list[SongId] = Field(default_factory=list, max_length=SHOWN_LIMIT)
    # The open proposal this follow-up or edit applies to. The page leaves it out when no card
    # is open, and old pages never send it; `MusicBot._open_proposal` says what is used then.
    proposal_id: str | None = Field(default=None, max_length=40)


class ValidateSelection(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    ids: list[SongId] = Field(min_length=1, max_length=500)
    plan: SearchPlan
    # The song a "calmer than this" or "more like this" plan was measured against.
    reference_id: SongId | None = None
    current_id: SongId | None = None


def negation_only(phrase: str) -> bool:
    """Whether a sound phrase, with its genre words set aside, is only negation.

    Genre words belong in `genres`, so "no rock" leaves "no", which names nothing to look
    for. This drops the phrase; it does not build a genre exclusion.
    """
    words = [word.strip('.,;:!?"()[]') for word in phrase.casefold().split()]
    words = [word for word in words if word]
    remaining: list[str] = []
    index = 0
    while index < len(words):
        # Longest genre first, so "drum and bass" is one word and not "bass".
        matched = 0
        for size in range(len(words) - index, 0, -1):
            if is_genre_word(" ".join(words[index : index + size])):
                matched = size
                break
        if matched:
            index += matched
        else:
            remaining.append(words[index])
            index += 1
    return bool(remaining) and all(word in NEGATION_WORDS for word in remaining)


def widen_single_bpm[F: SearchFilters](filters: F) -> F:
    """A single named BPM is a window BPM_WINDOW either side, still a hard gate."""
    if filters.tempo_min is not None and filters.tempo_min == filters.tempo_max:
        return filters.model_copy(
            update={
                "tempo_min": max(1, int(filters.tempo_min - BPM_WINDOW)),
                "tempo_max": min(999, int(filters.tempo_max + BPM_WINDOW)),
            }
        )
    return filters


# "octave" is a song that fits only at double or half its measured tempo, with energy agreeing.
Verdict = Literal["in", "octave", "out", "missing_scalar", "missing_vector"]
MATCHED: frozenset[Verdict] = frozenset({"in", "octave"})
# Energy bands that can back a reading at double the measured tempo, and at half.
_DOUBLE_BANDS = frozenset({"medium", "high"})
_HALF_BANDS = frozenset({"low", "medium"})


def same_octave(bpm: float, reference: float) -> float:
    """`bpm` doubled or halved until it is within half an octave of `reference`: from
    reference / sqrt(2) up to, not including, reference * sqrt(2)."""
    if bpm <= 0 or reference <= 0:
        return bpm
    while bpm >= reference * math.sqrt(2):
        bpm /= 2
    while bpm < reference / math.sqrt(2):
        bpm *= 2
    return bpm


def uses_energy(filters: SearchFilters) -> bool:
    return bool(filters.energy or filters.energy_compared)


def uses_scalar(filters: SearchFilters) -> bool:
    """Whether any tempo or energy gate is set. Called per song, so it stays cheap."""
    return bool(
        filters.tempo
        or filters.energy
        or filters.energy_compared
        or filters.tempo_compared
        or filters.tempo_min is not None
        or filters.tempo_max is not None
    )


def _uses_tempo(filters: SearchFilters) -> bool:
    return bool(
        filters.tempo
        or filters.tempo_compared
        or filters.tempo_min is not None
        or filters.tempo_max is not None
    )


def _tempo_fits(filters: SearchFilters, bpm: float) -> bool:
    if filters.tempo and tempo_band(bpm) != filters.tempo:
        return False
    if filters.tempo_min is not None and bpm < filters.tempo_min:
        return False
    return not (filters.tempo_max is not None and bpm > filters.tempo_max)


@dataclass(frozen=True)
class AudioGates:
    """What the audio filters of one search need from the measured rows, worked out once.

    A `missing` verdict is a song without a fresh row for a recipe the search needs, named so
    the summary can count each recipe's own; `out` is a measured song outside the gate. A
    song read at half or double its felt tempo is an `octave` match when its energy agrees
    (docs/audio-profile-spec.md, "Half and double tempo"); it ranks after the direct ones.
    """

    scalar: ProfileSet | None = None
    bands: tuple[float, float] | None = None
    # The reference song's fresh scalar row, for calmer, more_intense, slower and faster.
    reference: Profile | None = None
    vectors: ProfileSet | None = None
    needs_vector: bool = False

    def verdict(self, filters: SearchFilters, song: FileIdentity) -> Verdict:
        octave = False
        if uses_scalar(filters):
            if self.scalar is None:
                return "out"
            row = self.scalar.fresh(song)
            if row is None:
                return "missing_scalar"
            if row.energy is None:
                return "out"
            energy, bpm = row.energy, row.tempo_bpm
            band = energy_band(energy, self.bands) if self.bands is not None else None
            if filters.energy and band != filters.energy:
                return "out"
            if filters.energy_compared:
                against = self.reference.energy if self.reference is not None else None
                if against is None:
                    return "out"
                if (energy < against) != (filters.energy_compared == "calmer") or energy == against:
                    return "out"
            if _uses_tempo(filters):
                # A tempo-beat-v1 song whose reading was not sure has no tempo: not covered.
                if bpm is None:
                    return "missing_scalar"
                if not _tempo_fits(filters, bpm):
                    if not (
                        (band in _DOUBLE_BANDS and _tempo_fits(filters, bpm * 2))
                        or (band in _HALF_BANDS and _tempo_fits(filters, bpm / 2))
                    ):
                        return "out"
                    octave = True
            if filters.tempo_compared and bpm is not None:
                reference = self.reference
                against = reference.tempo_bpm if reference is not None else None
                if reference is None or against is None:
                    return "out"
                slower = filters.tempo_compared == "slower"
                compared = bpm
                if (
                    self.bands is not None
                    and reference.energy is not None
                    and energy_band(reference.energy, self.bands) == band
                ):
                    # The same rule as a range: doubling needs the energy of a faster song,
                    # halving that of a slower one. Otherwise the reading stands as it is.
                    folded = same_octave(bpm, against)
                    if (folded > bpm and band in _DOUBLE_BANDS) or (
                        folded < bpm and band in _HALF_BANDS
                    ):
                        compared = folded
                if (compared < against) != slower or compared == against:
                    return "out"
                if (bpm < against) != slower or bpm == against:
                    octave = True
        if self.needs_vector and (self.vectors is None or self.vectors.fresh(song) is None):
            return "missing_vector"
        return "octave" if octave else "in"


def _same_artist(song_artist: str, name: str) -> bool:
    """Whole names only. "Air" must not match every artist that contains those letters."""
    return " ".join(song_artist.casefold().split()) == " ".join(name.casefold().split())


def merge_plan(previous: SearchPlan | None, plan: SearchPlan) -> SearchPlan:
    """Follow-ups keep any filter the latest plan does not name in change_filters.

    The app no longer calls this: the model answers with the full merged filters, and resolve
    runs on a `Search`. It is the old chat plan's follow-up rule, kept because the selection
    tests still state follow-ups this way.

    The model fills the plan. This does not read the request text. Artist exclusions
    accumulate, and allow_artists takes names off that list. exclude_played_days changes
    only when the plan lists it in change_filters.
    """
    if previous is None:
        return plan
    kept = {
        name: getattr(previous, name)
        for name in get_args(FilterName)
        if name not in plan.change_filters
        and name not in {"exclude_artists", "exclude_played_days"}
    }
    allowed = {name.casefold() for name in plan.allow_artists}
    kept["exclude_artists"] = [
        name
        for name in dict.fromkeys([*previous.exclude_artists, *plan.exclude_artists])
        if name.casefold() not in allowed
    ]
    if "exclude_played_days" not in plan.change_filters:
        kept["exclude_played_days"] = max(previous.exclude_played_days, plan.exclude_played_days)
    try:
        return SearchPlan.model_validate(plan.model_dump() | kept)
    except ValidationError as exc:
        raise BotError(
            "Those filters conflict. Specify the year, duration or tempo range you want.", 422
        ) from exc

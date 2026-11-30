"""The bot's request and plan models, and the tempo and energy gates that read them."""

import math
from dataclasses import dataclass
from typing import Annotated, Literal, get_args

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    StringConstraints,
    ValidationError,
    model_validator,
)
from pydantic.json_schema import SkipJsonSchema

from backend.library.audio_profile import (
    BPM_WINDOW,
    FileIdentity,
    Profile,
    ProfileSet,
    energy_band,
    tempo_band,
)
from backend.library.bot_ollama import BotError
from backend.library.duration import Item, Outcome, TotalLength, bounds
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
    the artist cap, the title rule, the limit and a length. `excluded` are never picked. With
    `new_songs` None the search fills as the plan says after the kept songs; with a number it
    adds at most that many, and the limit and a `target_seconds` fill add no more."""

    ids: tuple[str, ...] = ()
    excluded: frozenset[str] = frozenset()
    new_songs: int | None = None


# How far a library search leans from the songs in view. A soft preference, never a filter.
Discovery = Literal["close", "balanced", "explore"]


@dataclass(frozen=True)
class Leaning:
    """A structured intent's discovery strength and the open proposal it leans against. The
    chat never sets it, so the chat's selection is unchanged.

    `open_ids` are the songs of the proposal a refinement or an edit was made from, besides the
    kept songs, which count already. Only close and explore read them."""

    mode: Discovery = "balanced"
    open_ids: tuple[str, ...] = ()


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
Scope = Literal["library", "proposal", "queue"]
SongId = Annotated[str, StringConstraints(pattern=r"^tr-[0-9a-f]{16}$")]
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
# The plan fields a scalar recipe answers. Each is a hard gate on a fresh measured row.
SCALAR_FIELDS = ("tempo", "tempo_min", "tempo_max", "energy", "energy_compared", "tempo_compared")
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


class SearchPlan(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    action: Literal["search", "pause", "resume", "skip", "unsupported", "clarify"]
    scope: Scope
    change_filters: list[FilterName] = Field(max_length=18)
    allow_artists: list[ShortText] = Field(
        max_length=10,
        description="Previously excluded artists explicitly allowed again. Removing names from "
        "exclude_artists alone does not withdraw them; name them here.",
    )
    add_count: int = Field(ge=0, le=500)
    artists: list[ShortText] = Field(max_length=10)
    exclude_artists: list[ShortText] = Field(max_length=10)
    genres: list[ShortText] = Field(
        max_length=10,
        description="Genre or style words the user asked for, such as hip hop or rock. "
        "Never artist names.",
    )
    year_from: int | None = Field(ge=1000, le=3000)
    year_to: int | None = Field(ge=1000, le=3000)
    favourites: bool
    history: Literal["any", "played", "unplayed", "familiar"]
    exclude_played_days: int = Field(
        ge=0,
        le=3650,
        description="Recent-play exclusion: 1 means today, 0 allows recent plays. To withdraw it, "
        "set 0 and include exclude_played_days in change_filters; do not change history instead.",
    )
    min_seconds: int = Field(ge=0, le=86400)
    max_seconds: int | None = Field(ge=1, le=86400)
    target_seconds: int = Field(ge=0, le=86400)
    limit: int = Field(ge=1, le=500)
    similar_to_current: bool
    explanation: str = Field(max_length=400)
    suggestions: list[Suggestion] = Field(
        default_factory=list,
        max_length=3,
        description="Only for clarify or unsupported: up to three short follow-up requests the "
        "user could send next, in their words. Otherwise [].",
    )
    # Song characteristics. Empty unless the matching recipe is on; the service clears them
    # otherwise, and the system prompt says when they may be filled.
    tempo: Literal["", "slow", "medium", "fast"] = ""
    tempo_min: int | None = Field(default=None, ge=1, le=999)
    tempo_max: int | None = Field(default=None, ge=1, le=999)
    energy: Literal["", "low", "medium", "high"] = ""
    energy_compared: Literal["", "calmer", "more_intense"] = ""
    tempo_compared: Literal["", "slower", "faster"] = ""
    sound: str = Field(default="", max_length=120)
    # Carried by the engine's reply and a client's previous plan. Left out of the schema sent to
    # the legacy chat model, whose prompt never asks for it.
    total_length: SkipJsonSchema[TotalLength | None] = None

    @model_validator(mode="after")
    def ranges(self) -> "SearchPlan":
        if self.year_from and self.year_to and self.year_from > self.year_to:
            raise ValueError("Year range is reversed")
        if self.max_seconds is not None and self.min_seconds > self.max_seconds:
            raise ValueError("Duration range is reversed")
        if (
            self.tempo_min is not None
            and self.tempo_max is not None
            and self.tempo_min > self.tempo_max
        ):
            raise ValueError("Tempo range is reversed")
        return self

    def uses_energy(self) -> bool:
        return bool(self.energy or self.energy_compared)

    def uses_scalar(self) -> bool:
        """Whether any tempo or energy gate is set. Called per song, so it stays cheap."""
        return bool(
            self.tempo
            or self.energy
            or self.energy_compared
            or self.tempo_compared
            or self.tempo_min is not None
            or self.tempo_max is not None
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
    # The open proposal this follow-up or edit applies to. New clients send it; old clients
    # still send previous, which the server uses only when no proposal_id is stored.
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


def widen_single_bpm(plan: "SearchPlan") -> "SearchPlan":
    """A single named BPM is a window BPM_WINDOW either side, still a hard gate."""
    if plan.tempo_min is not None and plan.tempo_min == plan.tempo_max:
        return plan.model_copy(
            update={
                "tempo_min": max(1, int(plan.tempo_min - BPM_WINDOW)),
                "tempo_max": min(999, int(plan.tempo_max + BPM_WINDOW)),
            }
        )
    return plan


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


def _uses_tempo(plan: "SearchPlan") -> bool:
    return bool(
        plan.tempo
        or plan.tempo_compared
        or plan.tempo_min is not None
        or plan.tempo_max is not None
    )


def _tempo_fits(plan: "SearchPlan", bpm: float) -> bool:
    if plan.tempo and tempo_band(bpm) != plan.tempo:
        return False
    if plan.tempo_min is not None and bpm < plan.tempo_min:
        return False
    return not (plan.tempo_max is not None and bpm > plan.tempo_max)


@dataclass(frozen=True)
class AudioGates:
    """What the audio fields of one plan need from the measured rows, worked out once.

    A `missing` verdict is a song without a fresh row for a recipe the plan needs, named so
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

    def verdict(self, plan: SearchPlan, song: FileIdentity) -> Verdict:
        octave = False
        if plan.uses_scalar():
            if self.scalar is None:
                return "out"
            row = self.scalar.fresh(song)
            if row is None:
                return "missing_scalar"
            if row.energy is None:
                return "out"
            energy, bpm = row.energy, row.tempo_bpm
            band = energy_band(energy, self.bands) if self.bands is not None else None
            if plan.energy and band != plan.energy:
                return "out"
            if plan.energy_compared:
                against = self.reference.energy if self.reference is not None else None
                if against is None:
                    return "out"
                if (energy < against) != (plan.energy_compared == "calmer") or energy == against:
                    return "out"
            if _uses_tempo(plan):
                # A tempo-beat-v1 song whose reading was not sure has no tempo: not covered.
                if bpm is None:
                    return "missing_scalar"
                if not _tempo_fits(plan, bpm):
                    if not (
                        (band in _DOUBLE_BANDS and _tempo_fits(plan, bpm * 2))
                        or (band in _HALF_BANDS and _tempo_fits(plan, bpm / 2))
                    ):
                        return "out"
                    octave = True
            if plan.tempo_compared and bpm is not None:
                reference = self.reference
                against = reference.tempo_bpm if reference is not None else None
                if reference is None or against is None:
                    return "out"
                slower = plan.tempo_compared == "slower"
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

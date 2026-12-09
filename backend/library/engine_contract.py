"""The versioned request and result of Musimo's music engine, and what it can do today.

An intent is the canonical, already-merged form of a request `Selector.resolve` supports: no
follow-up merging, no model wording. Anything the intent cannot say is an unknown field and is
refused, never dropped. The registry lists only what resolve does now; the unavailable entries
exist so a client can tell "not built yet" from "mistyped". A proposal is a stored result a
client can refine and then commit; the commit body and its receipt are defined here too.
"""

from dataclasses import dataclass
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints

from backend.core.audio_recipes import Recipe
from backend.core.text import normalize
from backend.library.duration import ABOUT_WINDOW, CANDIDATE_CAP, WORK_LIMIT, TotalLength
from backend.library.selection import SEED_LIMIT, SHOWN_LIMIT

# The shape of the intent and the result. Bump on any change a client could notice.
# Version 2 added proposals, commit receipts, selection_too_large and the drawn seed in the
# echoed intent. Version 3 added filters.total_length and the result's duration report. An
# intent without total_length is unchanged, so it may still say 1 or 2. Version 4: an omitted
# context.shown_ids means the server's memory of presented results, where it meant none
# before. An intent that says 3 or lower keeps the old meaning. Version 5 added the edits of a
# proposal: filters.exclude_ids and context.keep_ids, pinned_ids and add_count, and the edit
# route. An intent without them is unchanged. Version 6 added filters.discovery, and a library
# refinement that leaves it out keeps the refined revision's. An intent that leaves it at
# balanced is unchanged. Version 7 added filters.albums and filters.exclude_genres. An intent
# that leaves both empty is unchanged.
CONTRACT_VERSION = 7
SUPPORTED_VERSIONS = (1, 2, 3, 4, 5, 6, 7)
# The first version with total_length.
TOTAL_LENGTH_VERSION = 3
# The first version where an omitted shown_ids reads the server's memory.
MEMORY_VERSION = 4
# The first version with kept, pinned and excluded songs.
EDIT_VERSION = 5
# The first version with filters.discovery.
DISCOVERY_VERSION = 6
# The first version with filters.albums and filters.exclude_genres.
ALBUM_GENRE_VERSION = 7
# A commit body has not changed since proposals arrived in version 2.
COMMIT_VERSIONS = (2, 3, 4, 5, 6, 7)
# The rules that order and choose songs: the gates in resolve, the artist cap and the draw in
# selection.py. Bump when any of them changes, so a replay across versions is not mistaken
# for a replay of the same engine. tests/test_engine.py pins the constants that feed it.
# Version 2 added the total-length search in duration.py. Version 3: a library search with no
# shown_ids reads the server's memory of presented results. Version 4: kept songs go first as
# they are, excluded songs are never picked, and a set number of songs can follow the kept ones.
# Version 5: a half or double tempo match is ordered after the direct matches (7eacb91), and
# genre folding covers dnb, drum & bass, trip hop and liquid (3e4d5af). Contract version 6's
# discovery left it at 5: balanced, the only value an older intent can hold, walks exactly as
# before, and close and explore are new intents rather than new answers to old ones. Contract
# version 7's albums and exclude_genres left it at 5 for the same reason: an intent that leaves
# them empty, the only kind an older one can be, is picked exactly as before.
ENGINE_VERSION = 5

# Stripped first, so a blank name cannot match every untagged song.
Text = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
# The most songs a selection, a proposal or a queue holds. More is refused, never cut.
SELECTION_LIMIT = 500
# The most songs a proposal can have ruled out by removing them.
EXCLUDE_LIMIT = 1000

Action = Literal["search", "pause", "resume", "skip", "clarify", "unsupported"]
Scope = Literal["library", "proposal", "queue"]
SongId = Annotated[str, StringConstraints(pattern=r"^tr-[0-9a-f]{16}$")]
# How far a library search leans from the songs in view. A soft preference, never a filter.
Discovery = Literal["close", "balanced", "explore"]


class SearchFilters(BaseModel):
    """The filters a person can ask for in words. This is the one place they are defined: the
    model's `FilterSet` (interpreter.py) and the chat's flat `plan` (`SearchPlan` in
    bot_plan.py) are subclasses, so a field added here is in the schema the model fills, in
    the plan the browser sends back and in what `Selector.resolve` reads. An omitted field is
    the empty filter.

    Nothing here may carry a description or a title: the schema the model is sent is built
    from these fields, and the 2A eval is scored on that exact text."""

    model_config = ConfigDict(extra="forbid", strict=True)

    artists: list[Text] = Field(default_factory=list, max_length=10)
    exclude_artists: list[Text] = Field(default_factory=list, max_length=10)
    genres: list[Text] = Field(default_factory=list, max_length=10)
    year_from: int | None = Field(default=None, ge=1000, le=3000)
    year_to: int | None = Field(default=None, ge=1000, le=3000)
    favourites: bool = False
    history: Literal["any", "played", "unplayed", "familiar"] = "any"
    exclude_played_days: int = Field(default=0, ge=0, le=3650)
    # Each song's own length.
    min_seconds: int = Field(default=0, ge=0, le=86400)
    max_seconds: int | None = Field(default=None, ge=1, le=86400)
    # The length to fill to: the walk stops once the total reaches it. Not a comparator.
    target_seconds: int = Field(default=0, ge=0, le=86400)
    # The whole selection's length as a comparator. Not with target_seconds. Version 3.
    total_length: TotalLength | None = None
    limit: int = Field(default=SELECTION_LIMIT, ge=1, le=SELECTION_LIMIT)
    similar_to_current: bool = False
    tempo: Literal["", "slow", "medium", "fast"] = ""
    tempo_min: int | None = Field(default=None, ge=1, le=999)
    tempo_max: int | None = Field(default=None, ge=1, le=999)
    energy: Literal["", "low", "medium", "high"] = ""
    energy_compared: Literal["", "calmer", "more_intense"] = ""
    tempo_compared: Literal["", "slower", "faster"] = ""
    sound: str = Field(default="", max_length=120)
    # The two version 7 filters come last on purpose. The model writes the filters in this
    # order, and with them beside artists and genres `qwen3.5:9b` dropped or widened genres it
    # had kept before (8 December 2026). Last, every older key keeps its place.
    # Songs whose genre matches any of these, read the way `genres` reads a name, are left out.
    exclude_genres: list[Text] = Field(default_factory=list, max_length=10)
    # Songs on any of these albums, by album name. Version 7.
    albums: list[Text] = Field(default_factory=list, max_length=10)


# The fields a scalar recipe answers. Each is a hard gate on a fresh measured row.
SCALAR_FIELDS = ("tempo", "tempo_min", "tempo_max", "energy", "energy_compared", "tempo_compared")


def reversed_range(filters: SearchFilters) -> str | None:
    """The first range that was given back to front, in words, or None. Not a validator on the
    model: an intent, a model answer and a browser's plan each refuse it in their own shape,
    and an intent's refusal is part of the contract."""
    if filters.year_from and filters.year_to and filters.year_from > filters.year_to:
        return "Year range is reversed"
    if filters.max_seconds is not None and filters.min_seconds > filters.max_seconds:
        return "Duration range is reversed"
    if (
        filters.tempo_min is not None
        and filters.tempo_max is not None
        and filters.tempo_min > filters.tempo_max
    ):
        return "Tempo range is reversed"
    return None


def same_name(left: str, right: str) -> bool:
    """Two names for the same thing, ignoring case, spacing and punctuation. A name made only of
    punctuation, such as "!!!", is compared by its own spelling, so it cannot match every other
    such name."""
    return (normalize(left) or " ".join(left.casefold().split())) == (
        normalize(right) or " ".join(right.casefold().split())
    )


def conflicting_names(filters: SearchFilters) -> str | None:
    """A name both asked for and left out, in words, or None. Either reading drops half of what
    was said, so it is refused rather than guessed. Beside `reversed_range` for the same reason:
    each shape refuses it in its own way."""
    for wanted, left_out, kind in (
        (filters.artists, filters.exclude_artists, "artist"),
        (filters.genres, filters.exclude_genres, "genre"),
    ):
        for name in wanted:
            if any(same_name(name, other) for other in left_out):
                return f"The {kind} {name} is both asked for and left out"
    return None


class Filters(SearchFilters):
    """The filters of an intent: what a person can ask for, and the two a client sets that
    words never do. The model is not offered these two and the chat's plan does not carry
    them."""

    # Songs never picked, in any scope: the ones a person removed. Version 5.
    exclude_ids: list[SongId] = Field(default_factory=list, max_length=EXCLUDE_LIMIT)
    # A soft preference, library scope only: it reorders the songs that pass every filter and
    # never adds one that fails. Close leans to the artists and genres of the reference, playing
    # and open proposal songs; explore to songs not played in Musimo by artists not shown lately
    # or in the open proposal. Version 6.
    discovery: Discovery = "balanced"


class Context(BaseModel):
    """The songs a request is about, and the memory it was made against."""

    model_config = ConfigDict(extra="forbid", strict=True)

    current_id: SongId | None = None
    reference_id: SongId | None = None
    # The selection a proposal-scope request refines, and the queue a queue-scope one does.
    proposal_ids: list[SongId] = Field(default_factory=list, max_length=SELECTION_LIMIT)
    queue_ids: list[SongId] = Field(default_factory=list, max_length=SELECTION_LIMIT)
    # Songs shown lately. Memory, not a reference: a song since removed is counted, not refused.
    # Omitted, a version 4 library search reads the server's memory of what was presented (a
    # version 3 or lower one uses an empty list). A list, even an empty one, is used as given
    # and the memory is left unread.
    shown_ids: list[SongId] | None = Field(default=None, max_length=SHOWN_LIMIT)
    # Version 5, library search only. Kept songs go first, in this order, as they are: they
    # are not filtered again and must still play. They count towards the limit, a length, the
    # artist cap and the title rule. Pinned songs are those of them the person protected; an
    # edit that replaces songs keeps those and redraws the rest. add_count None fills after the
    # kept songs as the filters say; a number adds at most that many, and the limit and a
    # target_seconds fill add no more (0 keeps exactly the kept songs).
    keep_ids: list[SongId] = Field(default_factory=list, max_length=SELECTION_LIMIT)
    pinned_ids: list[SongId] = Field(default_factory=list, max_length=SELECTION_LIMIT)
    add_count: int | None = Field(default=None, ge=0, le=SELECTION_LIMIT)


class Intent(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    contract_version: int
    action: Action
    scope: Scope = "library"
    filters: Filters = Field(default_factory=Filters)
    # Repeats a library selection against the same snapshot. None draws a fresh seed.
    seed: int | None = Field(default=None, ge=0, lt=SEED_LIMIT)
    context: Context = Field(default_factory=Context)
    # Only for clarify and unsupported: the question or the refusal, in words.
    explanation: str = Field(default="", max_length=400)


# Made by the client, so a retry after a lost reply can say "the same one as before".
OperationId = Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9._:-]{8,80}$")]


class Refine(BaseModel):
    """A new intent against the latest revision. A proposal scope refines that revision's
    songs, which the server supplies; any other scope searches again under the same id."""

    model_config = ConfigDict(extra="forbid", strict=True)

    revision: int = Field(ge=1)
    # Parsed by parse_intent, so it is refused with the intent's own error codes.
    intent: dict[str, object]


class Presented(BaseModel):
    """The browser saying a stored revision was shown to the person. The songs come from the
    stored revision, never from this body."""

    model_config = ConfigDict(extra="forbid", strict=True)

    proposal_id: str = Field(max_length=40)
    revision: int = Field(ge=1)
    # The memory revision the card was built against (`snapshot.shown.memory_revision`). When the
    # memory was forgotten after it, the result is not recorded. None for a result built without
    # the memory, which has nothing to compare.
    memory_revision: int | None = Field(default=None, ge=0)


class Another(BaseModel):
    """Same filters and exclusions, a fresh seed: the pinned songs stay and the rest are drawn
    again. `pinned_ids` replaces the revision's pins; omitted, they stay as they are."""

    model_config = ConfigDict(extra="forbid", strict=True)

    kind: Literal["another"]
    pinned_ids: list[SongId] | None = Field(default=None, max_length=SELECTION_LIMIT)


class AddSongs(BaseModel):
    """Keep every song and add up to `count` new ones that fit the same filters."""

    model_config = ConfigDict(extra="forbid", strict=True)

    kind: Literal["add"]
    count: int = Field(default=1, ge=1, le=SELECTION_LIMIT)


class RemoveSongs(BaseModel):
    """Take songs out, keep the rest in order, and never pick them again in this proposal."""

    model_config = ConfigDict(extra="forbid", strict=True)

    kind: Literal["remove"]
    ids: list[SongId] = Field(min_length=1, max_length=SELECTION_LIMIT)


class Edit(BaseModel):
    """A change to the latest revision, stored as the next one. The server writes the new
    intent from the stored one, so the filters and length carry over untouched."""

    model_config = ConfigDict(extra="forbid", strict=True)

    contract_version: int
    revision: int = Field(ge=1)
    operation_id: OperationId
    edit: Annotated[Another | AddSongs | RemoveSongs, Field(discriminator="kind")]


# The edit route arrived in version 5. Its body did not change in 6 or 7.
EDIT_VERSIONS = (5, 6, 7)


class PlaylistTarget(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    kind: Literal["playlist"]
    # The rule the playlist routes use.
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]


class QueueTarget(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    kind: Literal["queue"]


class Commit(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    contract_version: int
    revision: int = Field(ge=1)
    operation_id: OperationId
    target: Annotated[PlaylistTarget | QueueTarget, Field(discriminator="kind")]
    # Each says yes to something a client should not do by accident: commit a revision that is
    # no longer the latest, or commit a revision again to a target it already went to.
    older_revision: bool = False
    repeat: bool = False


class Receipt(BaseModel):
    """What a commit did. A queue receipt means the ids are ready for the browser's player,
    which owns the live queue; the server never knows whether audio started."""

    operation_id: OperationId
    proposal_id: str
    revision: int
    target: Literal["playlist", "queue"]
    ids: list[SongId]
    status: Literal["saved", "ready_for_player"]
    playlist_id: str | None = None
    playlist_name: str | None = None
    created: str


@dataclass(frozen=True)
class Capability:
    id: str
    group: Literal["action", "scope", "filter", "context"]
    available: bool
    note: str

    def public(self) -> dict[str, object]:
        return {
            "id": self.id,
            "group": self.group,
            "available": self.available,
            "note": self.note,
        }


# What is built but not yet allowed in an intent. None of these is a field of `Intent`.
NOT_BUILT = (
    Capability(
        "audio_certainty",
        "filter",
        available=False,
        note="No constraint is certified by audio evidence. A negated description such as no "
        "vocals is refused.",
    ),
    Capability("persona", "action", available=False, note="No persona renders the result."),
    Capability(
        "external_catalogue", "scope", available=False, note="Only the local library is searched."
    ),
)
_PLAYER_NOTE = "Reported to the client. The engine never changes playback."
_TAGS = (
    "artists",
    "exclude_artists",
    "genres",
    "exclude_genres",
    "albums",
    "year_from",
    "year_to",
    "favourites",
    "history",
    "exclude_played_days",
    "min_seconds",
    "max_seconds",
    "target_seconds",
    "limit",
)
_SCALAR_NOTE = "Needs a fresh measured row. Available while a scalar recipe is on."


def registry(scalar: Recipe | None, embedding: Recipe | None) -> list[Capability]:
    """Every capability, available or not, given the recipes the settings turn on."""
    text = embedding is not None and embedding.text_aligned
    return [
        Capability("search", "action", available=True, note="Resolves real library songs."),
        Capability("pause", "action", available=True, note=_PLAYER_NOTE),
        Capability("resume", "action", available=True, note=_PLAYER_NOTE),
        Capability("skip", "action", available=True, note=_PLAYER_NOTE),
        Capability("clarify", "action", available=True, note="Carries a question. No search runs."),
        Capability(
            "unsupported", "action", available=True, note="Carries a refusal. No search runs."
        ),
        Capability("library", "scope", available=True, note="All library songs."),
        Capability(
            "proposal", "scope", available=True, note="Refines the given proposal in its order."
        ),
        Capability(
            "proposal_edit",
            "action",
            available=True,
            note=(
                "Another set (pinned songs kept), add songs, or remove songs, as the next "
                "revision with the filters and length carried over. Once per operation id. "
                "Contract version 5."
            ),
        ),
        Capability("queue", "scope", available=True, note="Refines the given queue in its order."),
        Capability(
            "proposal_commit",
            "action",
            available=True,
            note=(
                "Saves a stored proposal revision as a new playlist, or hands its exact ids back "
                "for the browser's player. Nothing plays from the server."
            ),
        ),
        *(Capability(name, "filter", available=True, note="Saved library tags.") for name in _TAGS),
        Capability(
            "total_length",
            "filter",
            available=True,
            note="Under, at most, at least, over or about (within "
            f"{ABOUT_WINDOW // 60} minutes) a total of stored whole-song lengths. A bounded "
            f"search of {CANDIDATE_CAP} songs and {WORK_LIMIT:,} steps; not claimed to be the "
            "best total. Contract version 3.",
        ),
        Capability(
            "similar_to_current",
            "filter",
            available=True,
            note="Measured sound similarity."
            if embedding is not None
            else "Artist and saved genres.",
        ),
        *(
            Capability(name, "filter", scalar is not None, _SCALAR_NOTE)
            for name in ("tempo", "tempo_min", "tempo_max", "tempo_compared")
        ),
        *(
            Capability(
                name,
                "filter",
                scalar is not None and scalar.energy,
                _SCALAR_NOTE + " Energy also needs the audio_energy setting.",
            )
            for name in ("energy", "energy_compared")
        ),
        Capability(
            "sound",
            "filter",
            text,
            "Needs a text-aligned embedding recipe, and a phrase that is not only a negation.",
        ),
        Capability(
            "exclude_ids", "filter", available=True, note="Never picked. Contract version 5."
        ),
        Capability(
            "discovery",
            "filter",
            available=True,
            note="close, balanced (the default) or explore. A soft preference that only reorders "
            "songs that pass every filter, within each relevance tier: close leans to the "
            "artists and genres of the reference, playing and open proposal songs, explore to "
            "songs not played in Musimo by artists not shown lately or in the open proposal. "
            "Library scope only; refused on a refinement. Contract version 6.",
        ),
        Capability(
            "seed",
            "context",
            available=True,
            note="Repeats a library selection. Library scope only.",
        ),
        Capability(
            "current_id", "context", available=True, note="The playing song, for comparisons."
        ),
        Capability("reference_id", "context", available=True, note="The song to compare with."),
        Capability(
            "proposal_ids",
            "context",
            available=True,
            note="The selection a proposal scope refines.",
        ),
        Capability("queue_ids", "context", available=True, note="The queue a queue scope refines."),
        Capability(
            "shown_ids",
            "context",
            available=True,
            note="Shown songs go last. Never excluded. Library scope only. Omitted, contract "
            "version 4 uses the server's memory of presented results and version 3 or lower an "
            "empty list.",
        ),
        Capability(
            "keep_ids",
            "context",
            available=True,
            note="Kept first as they are, and must still play. Library scope. Contract version 5.",
        ),
        Capability(
            "pinned_ids",
            "context",
            available=True,
            note="The kept songs another set keeps. Library scope. Contract version 5.",
        ),
        Capability(
            "add_count",
            "context",
            available=True,
            note=(
                "At most this many new songs after the kept ones. Library scope. "
                "Contract version 5."
            ),
        ),
        *NOT_BUILT,
    ]


class ErrorField(BaseModel):
    field: str
    message: str


class EngineError(Exception):
    """A typed refusal. The code is the contract; the message is for a person."""

    def __init__(
        self,
        code: str,
        message: str,
        status: int = 422,
        fields: list[ErrorField] | None = None,
    ):
        super().__init__(message)
        self.code = code
        self.message = message
        self.status = status
        self.fields = fields or []

    def public(self) -> dict[str, object]:
        return {
            "contract_version": CONTRACT_VERSION,
            "status": "error",
            "error": {
                "code": self.code,
                "message": self.message,
                "fields": [item.model_dump() for item in self.fields],
            },
        }

"""Adapter between a small local model's JSON output and the engine's canonical intent.

`Interpretation` is the schema the model is asked to return. It is intentionally small and
flat: a few actions, a scope, filters named exactly as the engine contract names them,
named songs as `{title, artist}` rather than ids, and a small edit vocabulary.

`parse_model_output` turns raw model text into an `Interpretation` or a usable `Reply`.
`to_intent` validates an interpretation against the server's capability registry and catalogue,
turning named songs into `context.proposal_ids`. Anything the engine cannot honour is refused
as a `Reply` rather than loosened.
"""

import copy
import logging
import re
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from typing import Annotated, Literal

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    StringConstraints,
    ValidationError,
    model_validator,
)

from backend.core.text import normalize
from backend.library.duration import TotalLength
from backend.library.engine_contract import (
    CONTRACT_VERSION,
    Capability,
    Context,
    Filters,
    Intent,
    Scope,
    SearchFilters,
    conflicting_names,
    reversed_range,
)

_log = logging.getLogger("uvicorn.error")

Text = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]


class NamedSong(BaseModel):
    """A song the model named by its metadata, never by an opaque id."""

    model_config = ConfigDict(extra="forbid", strict=True)

    title: Text
    artist: Text | None = Field(default=None)


class TotalLengthModel(TotalLength):
    """The whole-list duration comparator, using the same names as `TotalLength`."""

    # `TotalLength` under the name and the description the model's schema has always shown.


MAX_SONG_SECONDS = 86400  # The longest song the contract's min_seconds and max_seconds take.


class SongLength(BaseModel):
    """One bound on each song's own length, as the person said it: a word and a round number.

    The contract's `min_seconds` and `max_seconds` are inclusive whole seconds, so "under 4
    minutes" is 239 and "over 6 minutes" is 361. Asked to do that sum, models were a second
    out one way or the other from run to run. They write the word here and `FilterSet` does
    the sum, the same split `total_length` has always had.
    """

    model_config = ConfigDict(extra="forbid", strict=True)

    mode: Literal["under", "at_most", "at_least", "over"]
    seconds: int = Field(ge=1, le=MAX_SONG_SECONDS)


def song_bounds(min_seconds: int, max_seconds: int | None) -> list[dict[str, object]]:
    """`min_seconds` and `max_seconds` as the `song_length` the model writes, so a follow-up
    is shown the earlier bounds in the shape it has to copy. Inclusive modes keep the numbers
    exact: 239 goes out as at most 239 and comes back as 239."""
    bounds: list[dict[str, object]] = []
    if min_seconds:
        bounds.append({"mode": "at_least", "seconds": min_seconds})
    if max_seconds is not None:
        bounds.append({"mode": "at_most", "seconds": max_seconds})
    return bounds


def shown_filters(filters: dict[str, object]) -> dict[str, object]:
    """Contract filters in the shape `model_schema` asks for: `song_length` stands where
    `min_seconds` and `max_seconds` were."""
    shown: dict[str, object] = {}
    for name, value in filters.items():
        if name == "min_seconds":
            longest = filters.get("max_seconds")
            shown["song_length"] = song_bounds(
                value if isinstance(value, int) else 0,
                longest if isinstance(longest, int) else None,
            )
        elif name != "max_seconds":
            shown[name] = value
    return shown


class FilterSet(SearchFilters):
    """The hard filters of a search, using the engine contract's field names.

    `exclude_ids` is omitted because the model expresses removals through the edit block.
    """

    # The fields are the contract's `SearchFilters`: only two are stated here. The total
    # length is restated because the schema the model is sent names this class. `song_length`
    # is how the model says `min_seconds` and `max_seconds`: it is folded into them as soon as
    # the answer is read, so nothing after this class ever sees it set.
    total_length: TotalLengthModel | None = None
    song_length: list[SongLength] = Field(default_factory=list, max_length=2)

    @model_validator(mode="before")
    @classmethod
    def no_limit(cls, data: object) -> object:
        """A null `limit` is no limit asked for. `model_schema` offers the model that null."""
        if isinstance(data, dict) and "limit" in data and data["limit"] is None:
            return {name: value for name, value in data.items() if name != "limit"}
        return data

    @model_validator(mode="after")
    def fold_song_length(self) -> "FilterSet":
        """Turn each `song_length` bound into the inclusive second it means.

        A bound given twice, or beside a `min_seconds` or `max_seconds` of its own, is refused:
        picking one would guess which the person meant.
        """
        for bound in self.song_length:
            if bound.mode in {"under", "at_most"}:
                longest = bound.seconds - 1 if bound.mode == "under" else bound.seconds
                if self.max_seconds is not None or longest < 1:
                    raise ValueError("Each song's longest length is set twice or is under a second")
                self.max_seconds = longest
            else:
                shortest = bound.seconds + 1 if bound.mode == "over" else bound.seconds
                if self.min_seconds or shortest > MAX_SONG_SECONDS:
                    raise ValueError("Each song's shortest length is set twice or is over a day")
                self.min_seconds = shortest
        self.song_length = []
        return self

    @model_validator(mode="after")
    def ranges(self) -> "FilterSet":
        conflict = reversed_range(self)
        if conflict is not None:
            raise ValueError(conflict)
        if self.total_length is not None and self.target_seconds:
            raise ValueError("Send total_length or target_seconds, not both")
        return self


class AnotherEdit(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    kind: Literal["another"]
    pinned: list[NamedSong] = Field(default_factory=list, max_length=500)


class AddEdit(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    kind: Literal["add"]
    count: int = Field(default=1, ge=1, le=500)


class RemoveEdit(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    kind: Literal["remove"]
    songs: list[NamedSong] = Field(min_length=1, max_length=500)


Edit = Annotated[AnotherEdit | AddEdit | RemoveEdit, Field(discriminator="kind")]


class Interpretation(BaseModel):
    """The JSON a local model returns for one user request."""

    model_config = ConfigDict(extra="forbid", strict=True)

    action: Literal["search", "edit", "pause", "resume", "skip", "clarify", "unsupported"]
    scope: Scope = "library"
    filters: FilterSet = Field(default_factory=FilterSet)
    named_songs: list[NamedSong] = Field(default_factory=list, max_length=10)
    edit: Edit | None = None
    question: str = Field(default="", max_length=400)
    reason: str = Field(default="", max_length=400)

    @model_validator(mode="after")
    def consistent(self) -> "Interpretation":
        if self.action == "edit" and self.edit is None:
            raise ValueError("edit needs an edit block")
        if self.action != "edit" and self.edit is not None:
            raise ValueError("edit block only belongs to action edit")
        return self


@dataclass(frozen=True)
class Reply:
    """A reply the chat can return instead of an intent."""

    action: Literal["clarify", "unsupported"]
    explanation: str


def _available(registry: list[Capability]) -> set[str]:
    return {item.id for item in registry if item.available}


def _normalize(value: str) -> str:
    """Use the same text normalisation as the engine."""
    return normalize(value)


def resolve_named_songs(
    songs: list[NamedSong], catalogue: Sequence[object]
) -> tuple[list[str], str | None]:
    """Find ids for named songs, or return a clarification question.

    A title with no artist matches only when exactly one catalogue song has that title.
    This is the same lookup to_intent uses, exposed for edits that name songs.
    """
    return _lookup(songs, catalogue)


def _lookup(songs: list[NamedSong], catalogue: Sequence[object]) -> tuple[list[str], str | None]:
    """Find ids for named songs, or return a clarification question.

    A title with no artist matches only when exactly one catalogue song has that title.
    """
    by_title: dict[str, list[object]] = {}
    for item in catalogue:
        title = getattr(item, "title", "")
        key = _normalize(title)
        by_title.setdefault(key, []).append(item)

    known_artists = frozenset(_normalize(str(getattr(item, "artist", ""))) for item in catalogue)
    ids: list[str] = []
    for song in songs:
        key = _normalize(song.title)
        candidates = by_title.get(key, [])
        if song.artist:
            wanted = _normalize(_artist_spelling(song.artist, known_artists))
            matches = [
                item for item in candidates if _normalize(getattr(item, "artist", "")) == wanted
            ]
        else:
            matches = candidates
        partial = None if song.artist or candidates else _partial_question(song.title, catalogue)
        if partial is not None:
            return [], partial
        if not matches:
            question = f'I couldn\'t find "{song.title}"' + (
                f" by {song.artist}." if song.artist else "."
            )
            return [], question
        if len(matches) > 1:
            artists = ", ".join(sorted({getattr(item, "artist", "") for item in matches}))
            return [], f'Which version of "{song.title}"? I see {artists}.'
        ids.append(str(getattr(matches[0], "song_id", "")))
    return ids, None


# The most artists, and the most albums, a filter holds, as `SearchFilters` allows.
_MAX_ARTISTS = 10
_MAX_ALBUMS = 10


@dataclass(frozen=True)
class _Names:
    """The library's titles, artists and albums, normalised, for telling a bare name apart.

    `albums` maps an album name to the artists whose album has that name (normalised, to the
    spelling shown), so "exactly one album" means exactly one entry there."""

    titles: frozenset[str]
    artists: frozenset[str]
    albums: dict[str, dict[str, str]]


def _album_owner(item: object) -> str:
    """Whose album a song is on, as the library groups albums: the album artist, Various
    Artists for an untagged compilation, then the song's own artist."""
    owner = str(getattr(item, "album_artist", "")).strip()
    if not owner and getattr(item, "compilation", False):
        return "Various Artists"
    return owner or str(getattr(item, "artist", "")).strip()


def _names(catalogue: Sequence[object]) -> _Names:
    albums: dict[str, dict[str, str]] = {}
    for item in catalogue:
        album = _normalize(str(getattr(item, "album", "")))
        if album:
            owner = _album_owner(item)
            albums.setdefault(album, {})[_normalize(owner)] = owner
    return _Names(
        frozenset(_normalize(str(getattr(item, "title", ""))) for item in catalogue),
        frozenset(_normalize(str(getattr(item, "artist", ""))) for item in catalogue),
        albums,
    )


def _which_album(name: str, owners: dict[str, str]) -> str:
    return f'Which album "{name}"? I see one by each of ' + ", ".join(sorted(owners.values())) + "."


# The most partial matches a "which do you mean" question lists.
_MAX_PARTIAL = 5


def _partial_question(name: str, catalogue: Sequence[object]) -> str | None:
    """A question naming the artists and titles that hold `name` as whole words, or None.

    Called only for a name that is no artist, title or album. The model never sees the
    library, so asked for "Delta" it cannot know that is part of an artist's name and part of
    a song's title. Searching "Delta" as an artist finds nothing, so the person is asked."""
    words = _normalize(name).split()
    if not words:
        return None
    found: dict[str, str] = {}
    for item in catalogue:
        for kind in ("artist", "title"):
            shown = str(getattr(item, kind, "")).strip()
            held = _normalize(shown).split()
            inside = any(held[at : at + len(words)] == words for at in range(len(held)))
            if inside and _normalize(shown) not in found:
                found[_normalize(shown)] = f"{shown} ({'artist' if kind == 'artist' else 'song'})"
    if not found:
        return None
    listed = sorted(found.values())[:_MAX_PARTIAL]
    return f'Which do you mean by "{name}": ' + ", ".join(listed) + "?"


def _names_among(
    songs: list[NamedSong], names: _Names
) -> tuple[list[NamedSong], list[str], list[str], str | None]:
    """Split named songs into titles to look up, bare names that are artists and bare names
    that are albums, or a question when a name is several albums.

    The model never sees the catalogue, so it cannot tell "play <an artist>" or "play <an
    album>" from "play <a title>" and files them all as a title. A name given with no artist
    that is no song's title is the artist of that name, and failing that the one album of that
    name. A title always wins, so no song is lost, an artist wins over an album, and a name
    that is none of these still ends in the "couldn't find" question. A leading "the" is tried
    off for an artist, then an album. A name given with its artist is the album only when it is
    no title and that artist's is the one album of that name (`_is_their_album`).
    """
    kept: list[NamedSong] = []
    artists: list[str] = []
    albums: list[str] = []
    for song in songs:
        key = _normalize(song.title)
        if song.artist is not None and _is_their_album(song.title, song.artist, names):
            albums.append(song.title)
        elif song.artist is not None or not key or key in names.titles:
            kept.append(song)
        elif key in names.artists:
            artists.append(song.title)
        elif key in names.albums:
            if len(names.albums[key]) > 1:
                return songs, [], [], _which_album(song.title, names.albums[key])
            albums.append(song.title)
        elif (bare := _artist_spelling(song.title, names.artists)) != song.title:
            artists.append(bare)
        elif (album := _album_spellings([song.title], names)[0]) != song.title:
            if len(names.albums[_normalize(album)]) > 1:
                return songs, [], [], _which_album(album, names.albums[_normalize(album)])
            albums.append(album)
        else:
            kept.append(song)
    return kept, artists, albums, None


def _is_their_album(title: str, artist: str, names: _Names) -> bool:
    """Whether `title` is no song's title but the one album of that name, and it is `artist`'s.

    "the <album> by <artist>" can come back as a named song with that artist, which matched no
    song and ended in "couldn't find"."""
    key = _normalize(title)
    owners = names.albums.get(key, {})
    owner = _normalize(_artist_spelling(artist, frozenset(owners)))
    return key not in names.titles and len(owners) == 1 and owner in owners


def _filed_in_filters(filters: FilterSet, names: _Names) -> tuple[FilterSet, list[NamedSong]]:
    """Move filter names that are not what they were filed as, and return the titles moved.

    An artist entry that is no artist and no album (the album case is `_albums_in_artists`) but
    is a song's title becomes a named song. An album entry that is no album becomes the artist
    of that name (a leading "the" dropped as `_artist_spelling` does), and failing that a named
    song when it is a title. Anything else stays where the model put it.

    A filter is a cue for many songs, so an artist or an album is tried before a single title
    here, unlike a bare named song, where a title wins. A name that is what it was filed as is
    never moved."""
    artists: list[str] = []
    albums: list[str] = []
    titles: list[str] = []
    for name in filters.artists:
        key = _normalize(name)
        if key not in names.artists and key not in names.albums and key in names.titles:
            titles.append(name)
        else:
            artists.append(name)
    for name in filters.albums:
        key = _normalize(name)
        bare = _artist_spelling(name, names.artists)
        if key in names.albums:
            albums.append(name)
        elif _normalize(bare) in names.artists and len(_joined(artists, [bare])) <= _MAX_ARTISTS:
            artists = _joined(artists, [bare])
        elif key in names.titles:
            titles.append(name)
        else:
            albums.append(name)
    if artists == filters.artists and albums == filters.albums:
        return filters, []
    moved = filters.model_copy(update={"artists": artists, "albums": albums})
    return moved, [NamedSong(title=title) for title in titles]


def _versions_by_filters(
    songs: list[NamedSong], filters: FilterSet, catalogue: Sequence[object]
) -> tuple[list[NamedSong], FilterSet]:
    """Pick the version of a named song that an artist or album beside it names.

    A title with no artist that several songs share asks which version. When the same answer
    also gives an artist or an album filter, and exactly one of those versions is by that
    artist or on that album, the answer has already said which: the named song takes that
    artist, and the name leaves the filter, since it only picked the version. A name that picks
    no version, or more than one, changes nothing, so the question is still asked."""
    wanted_artists = {_normalize(name): name for name in filters.artists}
    wanted_albums = {_normalize(name): name for name in filters.albums}
    if not songs or not (wanted_artists or wanted_albums):
        return songs, filters
    used_artists: set[str] = set()
    used_albums: set[str] = set()
    picked: list[NamedSong] = []
    for song in songs:
        key = _normalize(song.title)
        versions = [item for item in catalogue if _normalize(getattr(item, "title", "")) == key]
        if song.artist is not None or len(versions) <= 1:
            picked.append(song)
            continue
        fits = [
            item
            for item in versions
            if _normalize(str(getattr(item, "artist", ""))) in wanted_artists
            or _normalize(str(getattr(item, "album", ""))) in wanted_albums
        ]
        artist = str(getattr(fits[0], "artist", "")) if len(fits) == 1 else ""
        # The artist alone must name that one version, as `_lookup` finds it by artist.
        same_artist = [item for item in versions if getattr(item, "artist", "") == artist]
        if not artist or len(same_artist) != 1:
            picked.append(song)
            continue
        picked.append(NamedSong(title=song.title, artist=artist))
        used_artists.add(_normalize(artist))
        used_albums.add(_normalize(str(getattr(fits[0], "album", ""))))
    if not used_artists:
        return songs, filters
    update = {
        "artists": [name for key, name in wanted_artists.items() if key not in used_artists],
        "albums": [name for key, name in wanted_albums.items() if key not in used_albums],
    }
    return picked, filters.model_copy(update=update)


# "The" said before a name: "the Corner Store album", "a song by the Paper Lanterns".
_LEADING_THE = re.compile(r"^\s*the\s+", re.IGNORECASE)


def _artist_spelling(name: str, artists: frozenset[str]) -> str:
    """The artist name with a leading "the" dropped where only the name without it is an
    artist, else the name as written.

    The model never sees the library, and the words alone cannot say whether "the" belongs to
    a band's name (English puts it before most band names either way), so models keep it and
    the name then matches no one. A name that is an artist as written, "the" and all, is left
    alone, so a library artist called "The Long Hour" still wins over "Long Hour"."""
    bare = _LEADING_THE.sub("", name, count=1)
    if bare != name and _normalize(name) not in artists and _normalize(bare) in artists:
        return bare
    return name


def _album_spellings(albums: list[str], names: _Names) -> list[str]:
    """The albums with a leading "the" dropped where only the name without it is an album.

    Asked for "the <name> album by <artist>", models keep the "the", and the album filter
    then finds nothing. A name that is an album as written, "the" and all, is left alone."""
    fixed: list[str] = []
    for name in albums:
        bare = _LEADING_THE.sub("", name, count=1)
        known = _normalize(name) in names.albums
        if not known and bare != name and _normalize(bare) in names.albums:
            fixed.append(bare)
        else:
            fixed.append(name)
    return fixed


def _albums_in_artists(
    artists: list[str], names: _Names
) -> tuple[list[str], list[str], str | None]:
    """Move the names in `artists` that are no artist but exactly one album to the albums.

    The model is never told which names are albums, so "the one from <album>" can come back
    with the album under artists, and that search finds nothing. A name that is an artist
    stays an artist, and one that is neither stays where it is, as before."""
    kept: list[str] = []
    albums: list[str] = []
    for name in artists:
        key = _normalize(name)
        if key in names.artists or key not in names.albums:
            kept.append(name)
        elif len(names.albums[key]) > 1:
            return artists, [], _which_album(name, names.albums[key])
        else:
            albums.append(name)
    return kept, albums, None


def to_intent(
    interpretation: Interpretation,
    catalogue: Sequence[object],
    registry: list[Capability],
) -> Intent | Reply:
    """Validate an interpretation and turn it into an engine `Intent`.

    Named songs are looked up in `catalogue`, whose items expose `title`, `artist` and
    `song_id`. A missing or ambiguous song becomes a `clarify` reply. A filter the server
    does not support becomes an `unsupported` reply.
    """
    available = _available(registry)

    if interpretation.action in {"pause", "resume", "skip"}:
        if not {"pause", "resume", "skip"} <= available:
            return Reply("unsupported", "Transport commands are not available.")
        return Intent(
            contract_version=CONTRACT_VERSION,
            action=interpretation.action,
            scope="library",
            explanation="",
        )

    if interpretation.action == "unsupported":
        return Reply("unsupported", interpretation.reason or "I can't do that yet.")

    if interpretation.action == "clarify":
        return Reply("clarify", interpretation.question or "What do you mean?")

    if interpretation.action == "edit":
        # The adapter receives no previous proposal, so it cannot build the engine edit here.
        return Reply(
            "unsupported", "Edits need a previous proposal that the adapter does not have."
        )

    if "search" not in available:
        return Reply("unsupported", "Searching the library is not available.")

    if interpretation.scope not in available:
        return Reply("unsupported", f"Scope {interpretation.scope} is not available.")

    filters = interpretation.filters
    # Every filter the answer set must be one the registry offers under these settings.
    used = _filters_set(filters)
    unsupported = sorted(used - available)
    if unsupported:
        return Reply(
            "unsupported",
            "That request needs filters the server does not support: " + ", ".join(unsupported),
        )

    if filters.total_length is not None and "target_seconds" in used:
        return Reply(
            "unsupported",
            "Send total_length or target_seconds, not both.",
        )

    if filters.sound and ("sound" not in available or not filters.sound.strip()):
        # Handled by the registry check above; keep a clear refusal for negated descriptions.
        return Reply("unsupported", "That description cannot be used to search.")

    comparison = filters.similar_to_current or filters.energy_compared or filters.tempo_compared
    named = interpretation.named_songs
    names = _names(catalogue)
    # A "the" name that is an album as written is left for _albums_in_artists to move.
    spelled = {
        field: [
            name if _normalize(name) in names.albums else _artist_spelling(name, names.artists)
            for name in getattr(filters, field)
        ]
        for field in ("artists", "exclude_artists")
    }
    if any(spelled[field] != getattr(filters, field) for field in spelled):
        filters = filters.model_copy(update=spelled)
    kept_artists, moved, question = _albums_in_artists(filters.artists, names)
    if question is not None:
        return Reply("clarify", question)
    albums = _joined(_album_spellings(filters.albums, names), moved)
    if moved or albums != filters.albums:
        filters = filters.model_copy(update={"artists": kept_artists, "albums": albums})
    # Where a model can file a name, against what the name turns out to be, and what the server
    # does. The model never sees the library, so any cell can come back. "song + artist" is a
    # named song with its own artist, "song + filter" a bare named song beside an artist or
    # album filter in the same answer.
    #
    #   filed as       | a title       | an artist     | an album  | part of one | nothing
    #   ---------------+---------------+---------------+-----------+-------------+-----------
    #   named song     | that song (1) | artist filter | album (2) | asks which  | not found
    #   song + artist  | that version  | not found     | album (3) | not found   | not found
    #   song + filter  | by filter (4) | as above      | as above  | as above    | as above
    #   artist filter  | song (5)      | kept          | album (2) | asks which  | kept
    #   album filter   | song (5)      | artist (5)    | kept      | kept        | kept
    #
    # "not found" asks "I couldn't find", and "kept" searches the name as filed. (1) several
    # songs of that title ask which version. (2) several albums of that name ask which. A
    # leading "the" is dropped from an artist or album name only the name without it has. (3)
    # only when the one album of that name is that artist's. (4) when exactly one version is
    # by the artist or on the album beside it, else asks which version. (5) not under a
    # comparison, where an artist filter limits the songs found, not the song compared with.
    # Preference: a title wins for a named song, a filter name that is what it was filed as
    # stays, and a misfiled filter name tries an artist, then an album, then a title.
    if not comparison:
        filters, titles = _filed_in_filters(filters, names)
        named = [*named, *titles]
        # Before bare names join the filters: only a filter the model wrote picks a version.
        named, filters = _versions_by_filters(named, filters, catalogue)
        found, artists, albums, question = _names_among(named, names)
        if question is not None:
            return Reply("clarify", question)
        wanted = _joined(filters.artists, artists)
        on = _joined(filters.albums, albums)
        if (artists or albums) and len(wanted) <= _MAX_ARTISTS and len(on) <= _MAX_ALBUMS:
            named = found
            filters = filters.model_copy(update={"artists": wanted, "albums": on})

    for artist in filters.artists:
        key = _normalize(artist)
        if key not in names.artists and key not in names.albums:
            partial = _partial_question(artist, catalogue)
            if partial is not None:
                return Reply("clarify", partial)

    conflict = conflicting_names(filters)
    if conflict is not None:
        # Asked for and left out at once is a contradiction, which the person settles.
        return Reply("clarify", f"{conflict}. Should it be in or out?")

    song_ids, question = _lookup(named, catalogue)
    if question is not None:
        return Reply("clarify", question)

    # The contract has no title filter. A named song is either the song to compare with
    # ("songs like Night Bus", "calmer than Night Bus") or a request for those songs, which
    # becomes a preview of just them in scope proposal. The engine rejects proposal_ids
    # outside that scope. Every comparison takes the named song as its reference, so naming
    # one after "calmer" with nothing playing answers the question instead of asking again.
    scope = interpretation.scope
    context = Context()
    if song_ids and comparison:
        if len(song_ids) != 1:
            return Reply("clarify", "Which one song should I compare with?")
        context = Context(reference_id=song_ids[0])
    elif song_ids:
        if scope != "library":
            return Reply("unsupported", "I can't pick named songs out of this list yet.")
        if "proposal" not in available:
            return Reply("unsupported", "Previewing named songs is not available.")
        scope = "proposal"
        context = Context(proposal_ids=song_ids)

    total_length = (
        TotalLength.model_validate(
            {
                "mode": filters.total_length.mode,
                "seconds": filters.total_length.seconds,
            }
        )
        if filters.total_length is not None
        else None
    )

    # Field for field, so a filter added to the contract reaches the intent with no edit here.
    intent_filters = Filters(
        **{name: getattr(filters, name) for name in SearchFilters.model_fields}
        | {"total_length": total_length}
    )

    return Intent(
        contract_version=CONTRACT_VERSION,
        action="search",
        scope=scope,
        filters=intent_filters,
        context=context,
        explanation="",
    )


def _joined(first: list[str], more: list[str]) -> list[str]:
    """Both lists in order, each name once as spelled."""
    return list(dict.fromkeys([*first, *more]))


def _filters_set(filters: FilterSet) -> set[str]:
    """The filters the answer gave a value other than the empty one."""
    return {
        name
        for name, field in FilterSet.model_fields.items()
        if getattr(filters, name) != field.get_default(call_default_factory=True)
    }


def _extract_json(text: str) -> str | None:
    """Return the first brace-balanced JSON object in `text`, or None."""
    start = text.find("{")
    if start == -1:
        return None
    depth = 0
    for index, char in enumerate(text[start:], start=start):
        if char == "{":
            depth += 1
        elif char == "}":
            depth -= 1
            if depth == 0:
                return text[start : index + 1]
    return None


def model_schema(registry: list[Capability]) -> dict[str, object]:
    """The JSON schema sent to the model as Ollama's `format`. Validation never uses it.

    Every filter whose capability is off (tempo and energy with no scalar recipe, energy with
    `audio_energy` off, sound with no text-aligned embedding) is left out. A small model shown a
    key tends to fill it, and `to_intent` refuses an off filter, so a plain search came back
    refused. The prompt still tells the model to answer unsupported for those requests.

    The other top-level keys stay optional, as in `Interpretation`: requiring them made models
    write a leftover edit block on search and clarify replies and added latency. `scope` is
    required: left optional, models skipped it and a follow-up on the open list or the queue
    searched the whole library.

    Inside `filters` every key is required. Ollama holds the answer to the schema's key order,
    and a model writes keys in the order the request says them. Asked for "favourites from the
    70s" it wrote `favourites`, could not go back to `year_from`, and the years were dropped.
    Made to write every key in turn, it decides each one as it gets there. `limit` may be null
    here, which `FilterSet` reads as no limit: its real empty value is the engine's 500, and a
    model made to write a number invents one. `min_seconds` and `max_seconds` are not offered:
    the model writes `song_length` in their place (see `SongLength`).

    `Interpretation` still accepts every key, so an off filter sent anyway is still refused.
    """
    schema = copy.deepcopy(Interpretation.model_json_schema())
    defs = schema.get("$defs")
    filter_set = defs.get("FilterSet") if isinstance(defs, dict) else None
    properties = filter_set.get("properties") if isinstance(filter_set, dict) else None
    if not isinstance(filter_set, dict) or not isinstance(properties, dict):
        raise RuntimeError("Interpretation schema has no FilterSet properties")
    # The registry `to_intent` checks, so the schema offers a filter exactly when it is allowed.
    for item in registry:
        if item.group == "filter" and not item.available:
            properties.pop(item.id, None)
    limit = properties.get("limit")
    if isinstance(limit, dict):
        counted = {name: value for name, value in limit.items() if name not in {"default", "title"}}
        properties["limit"] = {"anyOf": [counted, {"type": "null"}], "default": None}
    # `song_length` takes the place of the two fields it stands for, so each song's length is
    # still written before the whole list's.
    song_length = properties.pop("song_length")
    ordered: dict[str, object] = {}
    for name, value in properties.items():
        if name == "min_seconds":
            ordered["song_length"] = song_length
        elif name != "max_seconds":
            ordered[name] = value
    filter_set["properties"] = ordered
    filter_set["required"] = list(ordered)
    schema["required"] = ["action", "scope"]
    return schema


def _checked(text: str) -> Interpretation | ValidationError | None:
    """`text` as an `Interpretation`, or why it is not one. None when it holds no JSON at all."""
    failure: ValidationError | None = None
    # The whole text first: the brace scan ignores strings, so a "}" inside a question would
    # cut a valid answer short.
    for source in dict.fromkeys(item for item in (text.strip(), _extract_json(text)) if item):
        try:
            return Interpretation.model_validate_json(source)
        except ValidationError as exc:
            failure = exc
    return failure


def _validate(text: str) -> Interpretation | str:
    """`text` as an `Interpretation`, or the validation error text when it is not one."""
    result = _checked(text)
    if isinstance(result, Interpretation):
        return result
    return "No JSON object found" if result is None else str(result)


# How much of the broken rules the model is told: the first few, as one short line.
_MAX_RULES = 3
_RULE_CHARS = 300


def broken_rules(text: str) -> str:
    """The rules `text` broke, as one short line for the model. Empty when it is valid.

    Pydantic's own error text quotes the whole answer and a help link. The model needs only
    where the fault is and what it is: "filters: Value error, year_from is after year_to".
    """
    result = _checked(text)
    if isinstance(result, Interpretation):
        return ""
    if result is None:
        return "No JSON object found"
    rules = []
    for error in result.errors(include_url=False, include_input=False)[:_MAX_RULES]:
        where = ".".join(str(part) for part in error["loc"])
        rules.append(f"{where}: {error['msg']}" if where else str(error["msg"]))
    return "; ".join(rules)[:_RULE_CHARS]


def validation_error(text: str) -> str | None:
    """Why `text` is not a valid `Interpretation`, or None when it is."""
    result = _validate(text)
    return result if isinstance(result, str) else None


def parse_model_output(
    text: str, repair: Callable[[str], str] | None = None
) -> Interpretation | Reply:
    """Parse raw model text into an `Interpretation`.

    If the text is not valid JSON or does not match the schema, `repair` is called once with
    the original text. If that still fails, a `Reply` is returned so the chat can answer the
    user instead of running an action.
    """
    result = _validate(text)
    if isinstance(result, Interpretation):
        return result
    # Debug only: the error can quote the model's reply, which can echo what the person typed.
    _log.debug("Model reply failed validation: %s", result)

    if repair is not None:
        try:
            repaired = repair(text)
        except Exception:
            # The repair is a second model call. A timeout or outage there must still end in a
            # reply, never an error the chat can't show.
            repaired = ""
        if isinstance(repaired, str):
            fixed = parse_model_output(repaired, repair=None)
            if isinstance(fixed, Interpretation):
                return fixed

    return Reply("unsupported", "The model's answer could not be read. Please try again.")

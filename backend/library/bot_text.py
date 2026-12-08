"""The sentences and reply dict the bot builds around a picked selection."""

from collections.abc import Sequence

from backend.core.text import normalize
from backend.library.audio_profile import ProfileSet
from backend.library.bot_plan import BotRequest, Kept, Search
from backend.library.engine_contract import Discovery
from backend.library.genres import matches_genres
from backend.library.player import LibraryView, StoredSong

SECONDS_PER_MINUTE = 60


def _artist_key(artist: str) -> str:
    """The artist the cap and the title rule count by. A name made only of punctuation, such
    as "!!!", normalizes to nothing, so it keeps its own spelling, spaced as `_same_artist`
    compares it. "" means no artist tag."""
    return normalize(artist) or " ".join(artist.casefold().split())


def _genre_tags(song: StoredSong) -> tuple[str, ...]:
    """A song's genres as the genre filter reads them."""
    return song.genres or ((song.genre,) if song.genre else ())


# A song in a discovery lean is by an artist already in view (close), or shares a genre with one.
_SAME_ARTIST, _SAME_GENRE, _ELSEWHERE = 0, 1, 2


def _lean(
    mode: Discovery,
    open_ids: Sequence[str],
    matched: list[StoredSong],
    view: LibraryView,
    request: BotRequest,
    kept: Kept,
) -> dict[str, int] | None:
    """Each match's place in the discovery lean, lower first among songs that fit as well, or
    None for no lean. It reads only songs that already passed every filter, so it can reorder
    them and never add one. `open_ids` are the songs of the proposal a refinement or an edit
    was made from, besides the kept songs, which count already.

    Explore counts what makes a song familiar: played in Musimo, and by an artist in the shown
    songs or the open proposal (0 is neither). Close puts songs by the artists of the reference,
    playing and open proposal songs first, then songs sharing one of their genres by the genre
    filter's rule. Close with no such artist or genre is no lean at all, so it is balanced."""
    if mode == "balanced":
        return None
    proposal = [*kept.ids, *open_ids]
    if mode == "explore":
        known = {
            key
            for sid in [*request.shown_ids, *proposal]
            if (song := view.stored.get(sid)) is not None and (key := _artist_key(song.artist))
        }
        return {
            song.song_id: int(song.play_count > 0) + int(_artist_key(song.artist) in known)
            for song in matched
        }
    anchors = [
        view.stored[sid]
        for sid in dict.fromkeys([request.reference_id or "", request.current_id or "", *proposal])
        if sid in view.stored
    ]
    artists = {key for song in anchors if (key := _artist_key(song.artist))}
    genres = tuple(dict.fromkeys(tag for song in anchors for tag in _genre_tags(song)))
    if not artists and not genres:
        return None

    def place(song: StoredSong) -> int:
        if _artist_key(song.artist) in artists:
            return _SAME_ARTIST
        if genres and matches_genres(genres, _genre_tags(song)):
            return _SAME_GENRE
        return _ELSEWHERE

    return {song.song_id: place(song) for song in matched}


def _lean_sentence(mode: Discovery, places: list[int]) -> str:
    """What the lean did to the songs it picked. Explore says when unfamiliar songs ran out;
    close says how many stayed near the songs in view."""
    count = len(places)
    if mode == "explore":
        unfamiliar = sum(1 for place in places if place == 0)
        if unfamiliar == count:
            return ""
        lead = f"Only {unfamiliar} of {count}" if unfamiliar else f"None of the {count}"
        return (
            f" {lead} picked songs are unfamiliar (not played in Musimo, by an artist not "
            "shown lately or in the proposal); not enough unfamiliar matches fit as well, and "
            "no filters were relaxed."
        )
    near = sum(1 for place in places if place != _ELSEWHERE)
    return (
        f" Staying close: {near} of {count} picked songs share an artist or genre with the "
        "reference, playing or proposal songs; no filters were relaxed."
    )


def _reply(
    search: Search,
    tracks: list[dict[str, object]],
    total: float,
    shortfall: float,
    summary: str,
    request: BotRequest,
    *,
    generation_seed: int | None = None,
    duration: dict[str, object] | None = None,
) -> dict[str, object]:
    """The chat reply. It carries the songs the plan was measured against, so Play can send
    them back to `validate` even after the player has moved on. generation_seed is set only
    when a library selection was drawn; sent back as BotRequest.generation_seed with the same
    plan, shown songs and library state, it repeats that selection."""
    return {
        "plan": search.plan(),
        "tracks": tracks,
        "total_seconds": total,
        "shortfall_seconds": shortfall,
        "summary": summary,
        "reference_id": request.reference_id,
        "current_id": request.current_id,
        "generation_seed": generation_seed,
        # Only with a total length, so the chat reply is as it was.
        **({"duration": duration} if duration is not None else {}),
    }


_MODE_WORDS = {
    "under": "under",
    "at_most": "at most",
    "at_least": "at least",
    "over": "over",
    "about": "about",
}


def _span(seconds: float) -> str:
    seconds = abs(seconds)
    if seconds < SECONDS_PER_MINUTE:
        count = round(seconds)
        return f"{count} second{'' if count == 1 else 's'}"
    return f"{round(seconds / 60, 1)} minutes"


def _duration_sentence(report: dict[str, object], fixed: int | None = None) -> str:
    """The total-length outcome in words. The structured fields say the same. `fixed` is the
    number of songs an edit was asked to add: nothing was searched for a closer total then, so
    "found within the search limit" would claim a search that did not happen."""
    target = report["target_seconds"]
    deviation = report["deviation_seconds"]
    unknown = report["unknown_length"]
    alternative = report["alternative"]
    assert isinstance(target, int) and isinstance(deviation, float)
    assert isinstance(unknown, int)
    asked = f"{_MODE_WORDS[str(report['mode'])]} {round(target / 60, 1)} minutes"
    if report["met"]:
        off = f"{_span(deviation)} {'over' if deviation > 0 else 'under'}" if deviation else "exact"
        sentence = f" Asked for {asked}: {off}."
    elif report["unmet_reason"] == "proven":
        sentence = f" No selection of whole songs here can be {asked}; no filters were relaxed."
        if report["kept"]:
            sentence = f" No selection that keeps those songs can be {asked}; none were dropped."
    elif fixed == 0:
        # Removing songs keeps exactly the rest, so nothing was added to make up the length.
        sentence = (
            f" The songs left are not {asked}; nothing was added in their place and no filters "
            "were relaxed."
        )
    elif fixed is not None:
        sentence = (
            f" Adding {fixed} {'song' if fixed == 1 else 'songs'} did not make it {asked}; "
            "the kept songs stayed as they were and no filters were relaxed."
        )
    else:
        sentence = (
            f" No selection that is {asked} was found within the search limit "
            f"({report['candidate_cap']} songs, {report['work_limit']:,} steps); no filters "
            "were relaxed."
        )
    if isinstance(alternative, dict):
        ids = alternative["ids"]
        seconds = alternative["total_seconds"]
        assert isinstance(ids, list) and isinstance(seconds, float)
        noun = "song" if len(ids) == 1 else "songs"
        lead = " Nothing shorter fits; the" if not report["total_seconds"] else " The"
        sentence += f"{lead} longer option is {len(ids)} {noun}, {round(seconds / 60, 1)} minutes."
    if unknown:
        noun = "song has" if unknown == 1 else "songs have"
        sentence += f" {unknown} matching {noun} no known length and could not count."
    return sentence


def _coverage(
    rows: ProfileSet | None, library: list[StoredSong], unmeasured: int, tempo: bool = False
) -> str:
    """How far analysis has reached, and how many matches it could not vouch for. With a
    tempo gate a song measured without a sure tempo is not covered."""
    done, total = rows.coverage(library, tempo) if rows is not None else (0, len(library))
    noun = "match was" if unmeasured == 1 else "matches were"
    return (
        f" {done:,} of {total:,} songs are measured; "
        f"{unmeasured:,} {noun} skipped without a measurement."
    )

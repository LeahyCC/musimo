"""The song model and the row helpers that build it and the browse dicts from it."""

import hashlib
import json
import re
import sqlite3
from collections.abc import Mapping
from dataclasses import dataclass, field
from pathlib import Path

from backend.jobs.account_listen import track_number
from backend.library.browse import ArtistSummary
from backend.library.tags import track_length

# Spaced separators only, so "AC/DC" stays one name.
ARTIST_SPLIT = re.compile(r" / | feat\. | & ", re.IGNORECASE)
DISC_FOLDER = re.compile(r"^(?:cd|disc)\s*\d+$", re.IGNORECASE)


class PlayerError(RuntimeError):
    """The player cannot complete the request. The route answers 503."""


class SongMissing(Exception):
    """No such song, album, artist or playlist. The route answers 404."""


class ShuffleExpired(Exception):
    """The server no longer has this shuffle's order. The queued window can still play."""


class PlaylistProtected(RuntimeError):
    pass


@dataclass(frozen=True, slots=True)
class StoredSong:
    song_id: str
    path: str
    root: str
    size: int
    mtime_ns: int
    title: str
    artist: str
    album: str
    duration: float
    track: int
    disc: int
    year: int
    genre: str
    genres: tuple[str, ...]
    album_artist: str
    compilation: bool
    track_gain: float | None
    album_gain: float | None
    track_peak: float | None
    album_peak: float | None
    suffix: str
    content_type: str
    bitrate: int
    sample_rate: int
    bit_depth: int | None
    channels: int
    has_art: bool
    labels: tuple[str, ...]
    play_count: int
    last_played: str | None
    added_at: str
    codec: str
    flac_id3: bool

    @property
    def playback_warning(self) -> str:
        if self.codec == "alac":
            return "ALAC may not play in this browser"
        if self.suffix in {"wma", "aiff"}:
            return f"{self.suffix.upper()} may not play in this browser"
        if self.flac_id3:
            return "FLAC with ID3 tags may not play in this browser"
        return ""


@dataclass(frozen=True)
class ArtSource:
    """Where a cover's bytes are, and the size and time that version the URL."""

    path: Path
    embedded: bool
    size: int
    mtime_ns: int


@dataclass(frozen=True)
class CoverBytes:
    body: bytes
    media_type: str
    etag: str


@dataclass(frozen=True)
class FolderCover:
    path: str
    size: int
    mtime_ns: int


@dataclass
class LibraryView:
    revision: int
    token: int
    tracks: list[dict[str, object]]
    albums: list[dict[str, object]]
    artists: list[dict[str, object]]
    summaries: dict[str, ArtistSummary]
    facets: dict[str, object]
    by_song: dict[str, dict[str, object]]
    stored: dict[str, StoredSong]
    album_songs: dict[str, list[StoredSong]]
    artist_albums: dict[str, list[dict[str, object]]]
    covers: dict[str, FolderCover]
    # Filled on first use. The dicts inside are the track rows, so a play count still shows.
    track_orders: dict[str, list[dict[str, object]]]
    track_facets: dict[str, object] | None
    album_orders: dict[str, list[dict[str, object]]] = field(default_factory=dict)
    artist_orders: dict[str, list[dict[str, object]]] = field(default_factory=dict)


def frozen_id(kind: str, *parts: str) -> str:
    """`al-` or `ar-` plus 16 hex characters. The prefix is part of the frozen input."""
    blob = b"\0".join(part.encode("utf-8") for part in (kind, *parts))
    digest = hashlib.sha256(b"musimo-id-v1\0" + blob).hexdigest()[:16]
    return f"{kind}-{digest}"


def artist_pieces(name: str) -> list[str]:
    return [part.strip() for part in ARTIST_SPLIT.split(name) if part.strip()]


def album_artist_name(song: StoredSong) -> str:
    """Compilation with no album artist is Various Artists. Otherwise the album artist,
    then the track artist."""
    if song.compilation and not song.album_artist.strip():
        return "Various Artists"
    if song.album_artist.strip():
        return song.album_artist.strip()
    if song.artist.strip():
        return song.artist.strip()
    return "Unknown artist"


def linked_artist(track_artist: str, album_artist: str, names_with_albums: set[str]) -> str:
    """The artist page a song should open.

    The song's own artist, when that name has albums. Otherwise the first piece split
    off on a spaced separator that has albums. Otherwise the album artist. "AC/DC" is
    never split, because the separators all contain spaces.
    """
    own = track_artist.strip()
    if own and own in names_with_albums:
        return own
    for part in artist_pieces(own):
        if part != own and part in names_with_albums:
            return part
    return album_artist


def json_strings(raw: object) -> tuple[str, ...]:
    if not isinstance(raw, str) or not raw:
        return ()
    try:
        parsed: object = json.loads(raw)
    except ValueError:
        return ()
    if not isinstance(parsed, list):
        return ()
    return tuple(item.strip() for item in parsed if isinstance(item, str) and item.strip())


def optional_float(value: object) -> float | None:
    """Zero is a real ReplayGain value. Only a missing column is absent."""
    if isinstance(value, bool) or value is None:
        return None
    if isinstance(value, (int, float)):
        return float(value)
    return None


def optional_int(value: object) -> int | None:
    if isinstance(value, bool) or not isinstance(value, int):
        return None
    return value


def cover_version(size: int, mtime_ns: int) -> str:
    return hashlib.sha256(f"{size}:{mtime_ns}".encode()).hexdigest()[:8]


def cover_etag(size: int, mtime_ns: int) -> str:
    return f'"{hashlib.sha256(f"{size}:{mtime_ns}".encode()).hexdigest()[:16]}"'


def cover_beside(covers: Mapping[str, FolderCover], folder: Path) -> FolderCover | None:
    """The image in this folder, or in the parent of a disc folder (`CD1`, `Disc 2`)."""
    found = covers.get(str(folder))
    if found is not None or not DISC_FOLDER.fullmatch(folder.name):
        return found
    parent = folder.parent
    if parent == folder:
        return None
    return covers.get(str(parent))


def unique_names(names: list[str]) -> list[str]:
    found: dict[str, str] = {}
    for name in names:
        text = name.strip()
        if text:
            found.setdefault(text.casefold(), text)
    return list(found.values())


def playlist_number(value: str) -> int | None:
    if not value.startswith("pl-"):
        return None
    rest = value[3:]
    if not rest.isdigit():
        return None
    return int(rest)


def owner_of(cover_id: str) -> str:
    """A cover id is the owner's id plus `_` and a version. The owner has no underscore."""
    if "_" not in cover_id:
        return cover_id
    owner, _version = cover_id.rsplit("_", 1)
    if owner.startswith(("tr-", "al-", "ar-")):
        return owner
    return cover_id


class Repeats:
    """Keeps one copy of a value that many songs repeat, such as an artist or a genre list.

    SQLite returns a new string for every row, which for a large library is most of its memory.
    """

    def __init__(self) -> None:
        self._texts: dict[str, str] = {}
        self._names: dict[object, tuple[str, ...]] = {}

    def text(self, value: object) -> str:
        text = str(value)
        return self._texts.setdefault(text, text)

    def names(self, raw: object) -> tuple[str, ...]:
        found = self._names.get(raw)
        if found is None:
            found = self._names[raw] = tuple(self.text(name) for name in json_strings(raw))
        return found


def song_row(row: sqlite3.Row, repeats: Repeats) -> StoredSong:
    depth = optional_int(row["bit_depth"])
    played = row["last_played"]
    return StoredSong(
        song_id=str(row["song_id"]),
        path=str(row["path"]),
        root=repeats.text(row["root"]),
        size=int(row["size"]),
        mtime_ns=int(row["mtime_ns"]),
        title=str(row["title"]),
        artist=repeats.text(row["artist"]),
        album=repeats.text(row["album"]),
        # Rows scanned before lengths were clamped can still hold inf.
        duration=track_length(row["duration"]),
        track=int(row["track"]),
        disc=int(row["disc"]),
        year=int(row["year"]),
        genre=repeats.text(row["genre"]),
        genres=repeats.names(row["genres"]),
        album_artist=repeats.text(row["album_artist"]),
        compilation=bool(row["compilation"]),
        track_gain=optional_float(row["replaygain_track_gain"]),
        album_gain=optional_float(row["replaygain_album_gain"]),
        track_peak=optional_float(row["replaygain_track_peak"]),
        album_peak=optional_float(row["replaygain_album_peak"]),
        suffix=repeats.text(row["suffix"]),
        content_type=repeats.text(row["content_type"]),
        bitrate=int(row["bitrate"]),
        sample_rate=int(row["sample_rate"]),
        bit_depth=depth,
        channels=int(row["channels"]),
        has_art=bool(row["has_art"]),
        labels=repeats.names(row["record_labels"]),
        play_count=int(row["play_count"]),
        last_played=str(played) if isinstance(played, str) and played else None,
        added_at=str(row["added_at"]),
        codec=repeats.text(row["codec"]),
        flac_id3=bool(row["flac_id3"]),
    )


def folder_identity(song: StoredSong) -> tuple[str, str]:
    """Untagged albums group per folder. The id uses the path; the screen uses the name."""
    parent = Path(song.path).parent
    try:
        relative = parent.relative_to(Path(song.root)).as_posix()
    except ValueError:
        relative = parent.as_posix()
    return "folder:" + relative, parent.name or "Unknown album"


def album_identity(song: StoredSong) -> tuple[str, str, str]:
    """Album artist, the frozen identity, and the name to show.

    A tagged album ignores its folder, so two copies of one album stay one album.
    """
    artist = album_artist_name(song)
    titled = song.album.strip()
    if titled:
        return artist, titled, titled
    identity, name = folder_identity(song)
    return artist, identity, name


def replay_fields(song: StoredSong) -> dict[str, float]:
    found: dict[str, float] = {}
    if song.track_gain is not None:
        found["trackGain"] = song.track_gain
    if song.album_gain is not None:
        found["albumGain"] = song.album_gain
    if song.track_peak is not None:
        found["trackPeak"] = song.track_peak
    if song.album_peak is not None:
        found["albumPeak"] = song.album_peak
    return found


def track_dict(
    song: StoredSong, album_name: str, album_id: str, artist_id: str, cover: str
) -> dict[str, object]:
    item: dict[str, object] = {
        "id": song.song_id,
        "title": song.title.strip() or "Unknown track",
        "artist": song.artist.strip() or "Unknown artist",
        "artistId": artist_id,
        "album": album_name,
        "albumId": album_id,
        "duration": song.duration,
        "created": song.added_at,
        "playCount": song.play_count,
        "codec": song.codec,
        "playbackWarning": song.playback_warning,
    }
    if song.track:
        item["track"] = song.track
    if song.disc:
        item["discNumber"] = song.disc
    if song.year:
        item["year"] = song.year
    if song.genre:
        item["genre"] = song.genre
    if cover:
        item["coverArt"] = cover
    gain = replay_fields(song)
    if gain:
        item["replayGain"] = gain
    return item


def row_number(row: Mapping[str, object]) -> int | None:
    value = row.get("id")
    if isinstance(value, int) and not isinstance(value, bool):
        return value
    return None


def song_list(detail: Mapping[str, object] | None) -> list[str]:
    if detail is None:
        return []
    raw = detail.get("song_ids")
    if not isinstance(raw, list):
        return []
    return [str(item) for item in raw]


def album_recency(row: dict[str, object]) -> tuple[int, str]:
    year = row.get("year")
    created = row.get("created")
    return (
        year if isinstance(year, int) and not isinstance(year, bool) else 0,
        created if isinstance(created, str) else "",
    )


def missing_track(song_id: str) -> dict[str, object]:
    """Keeps a playlist index stable when a saved id is not in the library.

    A dz- id is still an account song. Playing it through the library stream would
    look up a file that was never saved.
    """
    item: dict[str, object] = {
        "id": song_id,
        "title": "Unknown track",
        "artist": "Unknown artist",
        "album": "",
        "duration": 0,
        "playCount": 0,
    }
    number = track_number(song_id)
    if number is not None:
        item["origin"] = "deezer"
        item["deezerId"] = number
    return item


def relative_path(song: StoredSong) -> str:
    path = Path(song.path)
    root = Path(song.root)
    try:
        return path.relative_to(root).as_posix()
    except ValueError:
        return path.name

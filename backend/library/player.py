"""Playback from the music folders Musimo already indexes.

Album and artist ids are a frozen hash of the names, not `normalize()`, so a later
change to ownership matching cannot move them. A retag that changes the album or
artist name is a new id, and a favourite on the old name is left behind.
"""

import asyncio
import os
import random
import re
import secrets
import sqlite3
import threading
import time
from collections import OrderedDict
from collections.abc import Callable, Mapping
from dataclasses import replace
from pathlib import Path

import httpx

from backend.core.listener import current as current_listener
from backend.core.store import Store
from backend.jobs.account_listen import remembered_tracks
from backend.library.browse import (
    CatalogSnapshot,
    artist_facets,
    artist_letters,
    artist_summaries,
    filter_albums,
    filter_artists,
    filter_tracks,
    song_id,
    sort_albums,
    sort_artists,
    sort_tracks,
    track_facets,
    track_text,
)
from backend.library.embedded_media import (
    IMAGE_TYPES as IMAGE_TYPES,
)
from backend.library.embedded_media import (
    is_cover_image as is_cover_image,
)
from backend.library.embedded_media import (
    pick_picture as pick_picture,
)
from backend.library.embedded_media import (
    pictures_in as pictures_in,
)
from backend.library.embedded_media import (
    ranked_cover_names as ranked_cover_names,
)
from backend.library.listener_view import listener_view
from backend.library.player_covers import PlayerCovers
from backend.library.player_lyrics import PlayerLyrics
from backend.library.songs import (
    ArtSource,
    Repeats,
    album_identity,
    album_recency,
    cover_beside,
    cover_version,
    linked_artist,
    missing_track,
    relative_path,
    row_number,
    song_row,
    track_dict,
    unique_names,
)
from backend.library.songs import (
    FolderCover as FolderCover,
)
from backend.library.songs import (
    LibraryView as LibraryView,
)
from backend.library.songs import (
    PlayerError as PlayerError,
)
from backend.library.songs import (
    PlaylistProtected as PlaylistProtected,
)
from backend.library.songs import (
    ShuffleExpired as ShuffleExpired,
)
from backend.library.songs import (
    SongMissing as SongMissing,
)
from backend.library.songs import (
    StoredSong as StoredSong,
)
from backend.library.songs import (
    frozen_id as frozen_id,
)
from backend.library.songs import (
    playlist_number as playlist_number,
)
from backend.library.songs import (
    song_list as song_list,
)
from backend.library.tags import CONTENT_TYPES
from backend.version import VERSION

MIN_FTS_TOKEN_CHARS = 3  # The trigram index cannot match anything shorter.

# The request validator and the comparators share these names.
TRACK_SORTS = ("title", "artist", "album", "year", "duration", "newest")
ALBUM_SORTS = ("newest", "title", "artist", "year")
ARTIST_SORTS = ("name", "albums", "recent", "scramble")
ARTIST_SHOWS = ("favourites", "played", "unplayed")
# Shuffle keeps its order in memory. One pass, refreshed when the next window is asked for.
SHUFFLE_ORDER_SECONDS = 24 * 60 * 60
# Reaching this many songs is an error, so a huge library is not quietly cut short.
SHUFFLE_GUARD = 1_000_000
# Shared by every client. Capped by how many ids are held, not by how many passes.
SHUFFLE_ID_LIMIT = 2 * SHUFFLE_GUARD
LIKED_PLAYLIST_KEY = "liked"
LIKED_PLAYLIST_NAME = "Liked"
PLAYING = "Playing from your music folders"
UNMOUNTED = "No music folder is mounted"


def _fts_usable(text: str) -> bool:
    """FTS misses short names, punctuation and some non-ASCII. Those stay on a scan."""
    tokens = text.split()
    return bool(tokens) and all(
        len(token) >= MIN_FTS_TOKEN_CHARS and token.isalnum() for token in tokens
    )


class Player(PlayerLyrics, PlayerCovers):
    def __init__(
        self, store: Store, roots: list[Path], client: httpx.AsyncClient | None = None
    ) -> None:
        self.store = store
        self.roots = list(roots)
        self.client = client
        self._lock = threading.Lock()
        # One build at a time. A page opened while the background warm is running waits for it.
        self._build_lock = threading.Lock()
        self._token = 0
        self._cached: LibraryView | None = None
        # One view per name once names exist, each laid over the empty key's: zero counts.
        self._views: dict[str, LibraryView] = {}
        # Absolute play and star values applied onto a catalog built from an older read.
        self._plays: dict[str, tuple[int, str | None]] = {}
        self._stars: dict[str, str | None] = {}
        self._pending_plays: dict[str, dict[str, tuple[int, str | None]]] = {}
        self._pending_stars: dict[str, dict[str, str | None]] = {}
        self.shuffle_orders: OrderedDict[str, tuple[float, list[str]]] = OrderedDict()

    def _invalidate(self) -> None:
        with self._lock:
            self._token += 1
            self._cached = None
            self._views.clear()

    async def _catalog(self) -> LibraryView:
        """Browse data from the index. Cover rows come from the scan, so folders are not listed."""
        return await asyncio.to_thread(self.view)

    def view(self) -> LibraryView:
        """The shared catalog, or the caller's counts and stars once any name exists."""
        if self.store.has_listeners():
            return self._view_for(current_listener())
        return self._view_shared()

    def _view_for(self, who: str) -> LibraryView:
        found = self._current(self._views.get(who), self.store.library_revision())
        if found is not None:
            return found
        with self._build_lock:
            # Read again: another build may have caught up while this one waited.
            revision = self.store.library_revision()
            found = self._current(self._views.get(who), revision)
            if found is not None:
                return found
            shared = self._current(self._views.get(""), revision) or self._build_unplayed(revision)
            if not who:
                return shared
            built = listener_view(
                shared, self.store.plays_for(who), self.store.artist_favourites_for(who)
            )
            with self._lock:
                self._overlay_listener(built, who)
                if self._token == built.token:
                    self._views[who] = built
                return built

    def _current(self, view: LibraryView | None, revision: int) -> LibraryView | None:
        """This view, unless the library changed after it was built."""
        with self._lock:
            if view is not None and view.revision == revision and view.token == self._token:
                return view
            return None

    def _build_unplayed(self, revision: int) -> LibraryView:
        """The view every name shares. Zero counts, so it cannot leak one person's plays."""
        token = self._drop_views()
        songs = [
            replace(song, play_count=0, last_played=None)
            if song.play_count or song.last_played
            else song
            for song in self._load_rows()
        ]
        built = self._build(songs, self._load_covers(), {}, revision, token)
        with self._lock:
            if self._token == token:
                self._views[""] = built
        return built

    def _drop_views(self) -> int:
        """Let go of outdated views before a build, so two whole libraries are not held at once.

        Nobody is served from them: every reader checks the revision and waits for the build.
        """
        with self._lock:
            self._cached = None
            self._views.clear()
            return self._token

    def _overlay_listener(self, snapshot: LibraryView, who: str) -> None:
        for played_id, (count, played) in self._pending_plays.get(who, {}).items():
            self._write_play(snapshot, played_id, count, played)
        for artist_id, starred in self._pending_stars.get(who, {}).items():
            self._write_star(snapshot, artist_id, starred)

    def _view_shared(self) -> LibraryView:
        found = self._current(self._cached, self.store.library_revision())
        if found is not None:
            return found
        with self._build_lock:
            revision = self.store.library_revision()
            found = self._current(self._cached, revision)
            if found is not None:
                return found
            token = self._drop_views()
            built = self._build(
                self._load_rows(),
                self._load_covers(),
                self.store.artist_favourites(),
                revision,
                token,
            )
            with self._lock:
                self._overlay(built)
                if self._token == token:
                    self._cached = built
                return built

    async def warm(self) -> None:
        """Build the browse snapshot, and the sorts the home page and Tracks open with."""
        await asyncio.to_thread(self._warm_catalog)

    def _warm_catalog(self) -> None:
        snapshot = self.view()
        self._cached_order(snapshot.track_orders, "title", snapshot.tracks, sort_tracks)
        self._cached_order(snapshot.album_orders, "newest", snapshot.albums, sort_albums)
        self._facets(snapshot)

    async def keep_ready(self) -> None:
        """Rebuild after the index changes, so the next page is already in memory."""
        seen: int | None = None
        while True:
            try:
                revision = await asyncio.to_thread(self.store.library_revision)
                cached = self._warm_cached()
                if cached is None or cached.revision != revision or seen != revision:
                    await self.warm()
                    cached = self._warm_cached()
                    seen = cached.revision if cached is not None else None
            except asyncio.CancelledError:
                raise
            except Exception:
                # A failed warm leaves the next request to build the page itself.
                seen = None
            await asyncio.sleep(2)

    def _warm_cached(self) -> LibraryView | None:
        if self.store.has_listeners():
            return self._views.get("")
        return self._cached

    def _overlay(self, snapshot: LibraryView) -> None:
        """Play counts and stars that landed while this catalog was being built."""
        for played_id, (count, played) in self._plays.items():
            self._write_play(snapshot, played_id, count, played)
        for artist_id, starred in self._stars.items():
            self._write_star(snapshot, artist_id, starred)

    def _write_play(
        self, snapshot: LibraryView | None, song_id: str, count: int, played: str | None
    ) -> None:
        if snapshot is None:
            return
        song = snapshot.stored.get(song_id)
        if song is None:
            return
        updated = replace(song, play_count=count, last_played=played)
        snapshot.stored[song_id] = updated
        track = snapshot.by_song.get(song_id)
        if track is not None:
            track["playCount"] = count
            if played:
                track["played"] = played
            else:
                track.pop("played", None)
        album_id = track.get("albumId") if track is not None else None
        if not isinstance(album_id, str):
            return
        songs = snapshot.album_songs.get(album_id)
        if songs is None:
            return
        snapshot.album_songs[album_id] = [
            updated if item.song_id == song_id else item for item in songs
        ]
        total = sum(item.play_count for item in snapshot.album_songs[album_id])
        for album in snapshot.albums:
            if album.get("id") != album_id:
                continue
            album["playCount"] = total
            artist_id = album.get("artistId")
            if isinstance(artist_id, str) and total > 0:
                summary = snapshot.summaries.get(artist_id)
                if summary is not None:
                    summary.played = True
            break

    def _write_star(
        self, snapshot: LibraryView | None, artist_id: str, starred: str | None
    ) -> None:
        if snapshot is None:
            return
        for row in snapshot.artists:
            if row.get("id") != artist_id:
                continue
            if starred:
                row["starred"] = starred
            else:
                row.pop("starred", None)
            break

    def _load_rows(self) -> list[StoredSong]:
        with self.store.lock:
            rows = self.store.db.execute(
                """
                SELECT f.song_id, f.path, f.root, f.size, f.mtime_ns, f.title, f.artist, f.album,
                    f.duration, f.track, f.disc, f.year, f.genre, f.genres, f.album_artist,
                    f.compilation, f.replaygain_track_gain, f.replaygain_album_gain,
                    f.replaygain_track_peak, f.replaygain_album_peak, f.suffix, f.content_type,
                    f.bitrate, f.sample_rate, f.bit_depth, f.channels, f.has_art,
                    f.record_labels, f.play_count, f.last_played, f.added_at, f.codec, f.flac_id3
                FROM library_files f
                JOIN library_roots r ON r.path = f.root AND r.enabled = 1
                WHERE f.song_id != ''
                """
            ).fetchall()
        repeats = Repeats()
        return [song_row(row, repeats) for row in rows]

    def _load_covers(self) -> dict[str, FolderCover]:
        return {
            folder: FolderCover(path, size, mtime_ns)
            for folder, (path, size, mtime_ns) in self.store.folder_covers().items()
        }

    def _cached_order(
        self,
        orders: dict[str, list[dict[str, object]]],
        sort: str,
        rows: list[dict[str, object]],
        order_fn: Callable[[list[dict[str, object]], str], list[dict[str, object]]],
    ) -> list[dict[str, object]]:
        """One sort of these rows, reused by later pages. A filter sorts its own rows."""
        with self._lock:
            found = orders.get(sort)
        if found is not None:
            return found
        ordered = order_fn(rows, sort)
        with self._lock:
            return orders.setdefault(sort, ordered)

    async def _page_order(
        self,
        plain: bool,
        orders: dict[str, list[dict[str, object]]],
        sort: str,
        everything: list[dict[str, object]],
        chosen: list[dict[str, object]],
        order_fn: Callable[[list[dict[str, object]], str], list[dict[str, object]]],
    ) -> list[dict[str, object]]:
        """The cached whole-library order, or a sort of the filtered rows."""
        if not plain:
            return order_fn(chosen, sort)
        found = orders.get(sort)
        if found is None:
            found = await asyncio.to_thread(self._cached_order, orders, sort, everything, order_fn)
        return found

    def _facets(self, snapshot: LibraryView) -> dict[str, object]:
        with self._lock:
            if snapshot.track_facets is not None:
                return snapshot.track_facets
        facets = track_facets(snapshot.tracks)
        with self._lock:
            if snapshot.track_facets is None:
                snapshot.track_facets = facets
            return snapshot.track_facets

    def _build(
        self,
        songs: list[StoredSong],
        covers: dict[str, FolderCover],
        favourites: Mapping[str, str],
        revision: int,
        token: int,
    ) -> LibraryView:
        grouped: dict[tuple[str, str], list[StoredSong]] = {}
        names: dict[tuple[str, str], str] = {}
        for song in songs:
            artist, identity, name = album_identity(song)
            key = (artist, identity)
            grouped.setdefault(key, []).append(song)
            names[key] = name
        album_artists = {artist for artist, _identity in grouped}
        artist_ids = {artist: frozen_id("ar", artist) for artist in album_artists}
        albums: list[dict[str, object]] = []
        tracks: list[dict[str, object]] = []
        by_song: dict[str, dict[str, object]] = {}
        stored = {song.song_id: song for song in songs}
        album_songs: dict[str, list[StoredSong]] = {}
        artist_album_rows: dict[str, list[dict[str, object]]] = {}

        for key, members in grouped.items():
            artist, identity = key
            ordered = sorted(
                members, key=lambda song: (song.disc, song.track, song.title.casefold(), song.path)
            )
            album_id = frozen_id("al", artist, identity)
            album_songs[album_id] = ordered
            source = self._album_art(ordered, covers)
            cover = f"{album_id}_{cover_version(source.size, source.mtime_ns)}" if source else ""
            genre_names = [
                name
                for song in ordered
                for name in (song.genres or ((song.genre,) if song.genre else ()))
            ]
            genres = unique_names(genre_names)
            labels = unique_names([label for song in ordered for label in song.labels])
            years = [song.year for song in ordered if song.year]
            album: dict[str, object] = {
                "id": album_id,
                "name": names[key],
                "artist": artist,
                "artistId": artist_ids[artist],
                "songCount": len(ordered),
                "duration": sum(song.duration for song in ordered),
                "playCount": sum(song.play_count for song in ordered),
                "created": max(song.added_at for song in ordered),
            }
            if cover:
                album["coverArt"] = cover
            if years:
                album["year"] = max(years)
            if genres:
                album["genre"] = genres[0]
                album["genres"] = [{"name": name} for name in genres]
            if labels:
                album["recordLabels"] = [{"name": name} for name in labels]
            for song in ordered:
                chosen = linked_artist(song.artist, artist, album_artists)
                song_cover = self._song_cover_id(song, covers)
                item = track_dict(song, names[key], album_id, artist_ids[chosen], song_cover)
                by_song[song.song_id] = item
                tracks.append(item)
            albums.append(album)
            artist_album_rows.setdefault(artist, []).append(album)

        artists: list[dict[str, object]] = []
        artist_albums: dict[str, list[dict[str, object]]] = {}
        for name, rows in artist_album_rows.items():
            artist_id = artist_ids[name]
            ordered_albums = sorted(rows, key=album_recency, reverse=True)
            artist_albums[artist_id] = ordered_albums
            artist_row: dict[str, object] = {
                "id": artist_id,
                "name": name,
                "albumCount": len(ordered_albums),
            }
            starred = favourites.get(artist_id)
            if starred:
                artist_row["starred"] = starred
            for album_row in ordered_albums:
                cover_id = album_row.get("coverArt")
                if isinstance(cover_id, str) and cover_id:
                    version = cover_id.rsplit("_", 1)[-1]
                    artist_row["coverArt"] = f"{artist_id}_{version}"
                    break
            artists.append(artist_row)

        return LibraryView(
            revision,
            token,
            tracks,
            albums,
            artists,
            artist_summaries(albums),
            artist_facets(albums),
            by_song,
            stored,
            album_songs,
            artist_albums,
            covers,
            {},
            None,
        )

    def _song_art(self, song: StoredSong, covers: Mapping[str, FolderCover]) -> ArtSource | None:
        """Embedded picture, otherwise the cover image the scan recorded for the folder."""
        if song.has_art:
            return ArtSource(Path(song.path), embedded=True, size=song.size, mtime_ns=song.mtime_ns)
        found = cover_beside(covers, Path(song.path).parent)
        if found is None:
            return None
        return ArtSource(Path(found.path), embedded=False, size=found.size, mtime_ns=found.mtime_ns)

    def _song_cover_id(self, song: StoredSong, covers: Mapping[str, FolderCover]) -> str:
        source = self._song_art(song, covers)
        if source is None:
            return ""
        return f"{song.song_id}_{cover_version(source.size, source.mtime_ns)}"

    def _album_art(
        self, songs: list[StoredSong], covers: Mapping[str, FolderCover]
    ) -> ArtSource | None:
        """The folder image beside the first track, otherwise the first track that has a picture."""
        if not songs:
            return None
        found = cover_beside(covers, Path(songs[0].path).parent)
        if found is not None:
            return ArtSource(
                Path(found.path), embedded=False, size=found.size, mtime_ns=found.mtime_ns
            )
        for song in songs:
            if song.has_art:
                return ArtSource(
                    Path(song.path), embedded=True, size=song.size, mtime_ns=song.mtime_ns
                )
        return None

    def _safe_file(self, path: Path) -> Path | None:
        """A regular file inside a configured root. A symlink is refused, even after a scan."""
        try:
            if path.is_symlink():
                return None
            resolved = path.resolve(strict=True)
        except OSError:
            return None
        if not resolved.is_file():
            return None
        for root in self.roots:
            try:
                if resolved.is_relative_to(root.resolve()):
                    return resolved
            except OSError:
                continue
        return None

    def local_file(self, song_id: str) -> Path | None:
        with self.store.lock:
            row = self.store.db.execute(
                """
                SELECT f.path FROM library_files f
                JOIN library_roots r ON r.path = f.root AND r.enabled = 1
                WHERE f.song_id = ?
                """,
                (song_id,),
            ).fetchone()
        if row is None:
            return None
        return self._safe_file(Path(str(row["path"])))

    def _narrow(self, tracks: list[dict[str, object]], query: str) -> list[dict[str, object]]:
        text = query.strip()
        if not text:
            return tracks
        if _fts_usable(text):
            ids = self._fts_ids(text)
            if ids:
                matched = [row for row in tracks if song_id(row) in ids]
                if matched:
                    return matched
        needle = text.casefold()
        return [
            row
            for row in tracks
            if needle in track_text(row, "title")
            or needle in track_text(row, "artist")
            or needle in track_text(row, "album")
        ]

    def _fts_ids(self, text: str) -> set[str]:
        tokens = re.findall(r"\w+", text, flags=re.UNICODE)
        if not tokens:
            return set()
        match = " AND ".join(f'"{token}"' for token in tokens)
        try:
            with self.store.lock:
                rows = self.store.db.execute(
                    """
                    SELECT f.song_id FROM library_fts
                    JOIN library_files f ON f.path = library_fts.path
                    JOIN library_roots r ON r.path = f.root AND r.enabled = 1
                    WHERE library_fts MATCH ?
                    """,
                    (match,),
                ).fetchall()
        except sqlite3.OperationalError:
            return set()
        return {str(row[0]) for row in rows if row[0]}

    async def capabilities(self) -> dict[str, object]:
        if not self.roots:
            return {
                "configured": False,
                "available": False,
                "version": VERSION,
                "detail": UNMOUNTED,
            }
        readable = False
        for root in self.roots:
            try:
                if root.is_dir() and os.access(root, os.R_OK):
                    readable = True
                    break
            except OSError:
                continue
        if readable:
            return {
                "configured": True,
                "available": True,
                "version": VERSION,
                "detail": PLAYING,
            }
        return {
            "configured": True,
            "available": False,
            "version": VERSION,
            "detail": UNMOUNTED,
        }

    async def browse_albums(
        self,
        query: str,
        sort: str,
        genres: list[str],
        years: list[int],
        offset: int,
        size: int,
    ) -> dict[str, object]:
        snapshot = await self._catalog()
        plain = not query and not genres and not years
        chosen = snapshot.albums if plain else filter_albums(snapshot.albums, query, genres, years)
        ordered = await self._page_order(
            plain, snapshot.album_orders, sort, snapshot.albums, chosen, sort_albums
        )
        end = offset + size
        return {
            "items": ordered[offset:end],
            "next_offset": end if end < len(ordered) else None,
            "total": len(ordered),
            **snapshot.facets,
        }

    async def browse_artists(
        self,
        query: str,
        sort: str,
        genres: list[str],
        years: list[int],
        show: str,
        offset: int,
        size: int,
        seed: int = 0,
    ) -> dict[str, object]:
        snapshot = await self._catalog()
        plain = not query and not genres and not years and not show
        if plain:
            # Like albums and tracks, the unfiltered order is sorted once and kept:
            # paging through artists used to re-sort the whole list on every page.
            # A scramble is kept per seed, so each seed's order is dealt once.
            cache_key = f"scramble:{seed}" if sort == "scramble" else sort
            ordered = await self._page_order(
                plain,
                snapshot.artist_orders,
                cache_key,
                snapshot.artists,
                snapshot.artists,
                lambda rows, _order: sort_artists(rows, snapshot.summaries, sort, seed),
            )
        else:
            catalog = CatalogSnapshot(
                0, snapshot.artists, snapshot.albums, snapshot.summaries, snapshot.facets
            )
            ordered = sort_artists(
                filter_artists(catalog, query, genres, years, show),
                snapshot.summaries,
                sort,
                seed,
            )
        end = offset + size
        return {
            "items": ordered[offset:end],
            "next_offset": end if end < len(ordered) else None,
            "total": len(ordered),
            # Only a name order has letters worth jumping to, and only the first page
            # carries them — the rail reads that copy, not every page's.
            "letters": artist_letters(ordered) if sort == "name" and offset == 0 else [],
            **snapshot.facets,
        }

    async def favourite_artist(self, artist_id: str, favourite: bool) -> None:
        # One hop off the event loop: every store call here waits on the store lock.
        await asyncio.to_thread(self._star_artist, artist_id, favourite)

    def _star_artist(self, artist_id: str, favourite: bool) -> None:
        starred = self.store.set_artist_favourite(artist_id, favourite)
        if self.store.has_listeners():
            who = current_listener()
            with self._lock:
                self._pending_stars.setdefault(who, {})[artist_id] = starred
                self._write_star(self._views.get(who), artist_id, starred)
            return
        with self._lock:
            self._stars[artist_id] = starred
            self._write_star(self._cached, artist_id, starred)

    async def browse_tracks(
        self,
        query: str,
        sort: str,
        genres: list[str],
        years: list[int],
        offset: int,
        size: int,
    ) -> dict[str, object]:
        snapshot = await self._catalog()
        plain = not query and not genres and not years
        rows = snapshot.tracks if plain else self._narrow(snapshot.tracks, query)
        chosen = rows if plain else filter_tracks(rows, genres, years)
        ordered = await self._page_order(
            plain, snapshot.track_orders, sort, snapshot.tracks, chosen, sort_tracks
        )
        if query:
            facets = track_facets(rows)
        elif snapshot.track_facets is None:
            facets = await asyncio.to_thread(self._facets, snapshot)
        else:
            facets = snapshot.track_facets
        end = offset + size
        return {
            "items": ordered[offset:end],
            "next_offset": end if end < len(ordered) else None,
            "total": len(ordered),
            **facets,
        }

    async def tracks(self, query: str, offset: int, size: int) -> list[dict[str, object]]:
        return self._narrow((await self._catalog()).tracks, query)[offset : offset + size]

    async def select_tracks(
        self,
        query: str,
        sort: str,
        genres: list[str],
        years: list[int],
        shuffle: bool,
        limit: int,
    ) -> dict[str, object]:
        snapshot = await self._catalog()
        plain = not query and not genres and not years
        matched = (
            snapshot.tracks
            if plain
            else filter_tracks(self._narrow(snapshot.tracks, query), genres, years)
        )
        if not shuffle:
            order = await self._page_order(
                plain, snapshot.track_orders, sort, snapshot.tracks, matched, sort_tracks
            )
            return {
                "items": order[:limit],
                "rest": [],
                "total": len(matched),
                "seed": "",
                "cursor": 0,
            }
        if len(matched) > SHUFFLE_GUARD:
            raise PlayerError("This library is too large to shuffle")
        seen: set[str] = set()
        ids: list[str] = []
        by_id: dict[str, dict[str, object]] = {}
        for row in matched:
            text = song_id(row)
            if not text or text in seen:
                continue
            seen.add(text)
            ids.append(text)
            by_id[text] = row
        random.shuffle(ids)
        cursor = min(limit, len(ids))
        seed = ""
        if len(ids) > limit:
            seed = secrets.token_urlsafe(16)
            # The key reads the store (is this a named listener?), so it is built off the
            # loop. The order table itself is only touched here on the loop.
            self._keep_shuffle(await asyncio.to_thread(self._deck_key, seed), ids)
        return {
            "items": [by_id[text] for text in ids[:cursor] if text in by_id],
            "rest": [],
            "total": len(ids),
            "seed": seed,
            "cursor": cursor,
        }

    def _deck_key(self, seed: str) -> str:
        """The client still sees the raw seed. Another name's seed misses."""
        who = current_listener()
        if who and self.store.has_listeners():
            return f"{who}\n{seed}"
        return seed

    def remember_shuffle(self, seed: str, ids: list[str], replaces: str = "") -> None:
        """Keep a pass under its seed. `replaces` is the finished pass this one follows."""
        self._keep_shuffle(
            self._deck_key(seed), ids, self._deck_key(replaces) if replaces else None
        )

    def _keep_shuffle(self, key: str, ids: list[str], replaced_key: str | None = None) -> None:
        """remember_shuffle with the deck keys already built, so it never touches the store."""
        now = time.monotonic()
        self.expire_shuffles(now)
        if replaced_key is not None:
            self.shuffle_orders.pop(replaced_key, None)
        self.shuffle_orders[key] = (now, ids)
        self.shuffle_orders.move_to_end(key)
        held = sum(len(order) for _fetched, order in self.shuffle_orders.values())
        while held > SHUFFLE_ID_LIMIT and len(self.shuffle_orders) > 1:
            _seed, (_fetched, oldest) = self.shuffle_orders.popitem(last=False)
            held -= len(oldest)

    def expire_shuffles(self, now: float) -> None:
        stale = [
            key
            for key, (fetched, _ids) in self.shuffle_orders.items()
            if now - fetched > SHUFFLE_ORDER_SECONDS
        ]
        for key in stale:
            del self.shuffle_orders[key]

    def borrow_shuffle(self, seed: str) -> list[str]:
        return self._borrow_deck(self._deck_key(seed))

    def _borrow_deck(self, key: str) -> list[str]:
        now = time.monotonic()
        self.expire_shuffles(now)
        found = self.shuffle_orders.get(key)
        if found is None:
            raise ShuffleExpired("That shuffle is no longer on the server")
        _fetched, ids = found
        self.shuffle_orders[key] = (now, ids)
        self.shuffle_orders.move_to_end(key)
        return ids

    async def shuffle_window(
        self, seed: str, cursor: int, limit: int, skip: list[str]
    ) -> dict[str, object]:
        """The next songs in a shuffle, or a new pass once that order is used up.

        Songs still in the queue are left out of the new pass so the join does not repeat them.
        """
        # Deck keys read the store, so they are built off the loop; the order table is only
        # touched on the loop, which keeps its bookkeeping single threaded.
        key = await asyncio.to_thread(self._deck_key, seed)
        ids = self._borrow_deck(key)
        if cursor >= len(ids):
            skip_set = set(skip)
            nxt = [text for text in ids if text not in skip_set]
            if not nxt:
                return {
                    "items": [],
                    "missing": [],
                    "seed": seed,
                    "cursor": len(ids),
                    "total": len(ids),
                }
            random.shuffle(nxt)
            seed = secrets.token_urlsafe(16)
            self._keep_shuffle(await asyncio.to_thread(self._deck_key, seed), nxt, key)
            ids = nxt
            cursor = 0
        chunk = ids[cursor : cursor + limit]
        if not chunk:
            return {"items": [], "missing": [], "seed": seed, "cursor": cursor, "total": len(ids)}
        looked = await self.tracks_by_ids(chunk)
        return {
            "items": looked["items"],
            "missing": looked["missing"],
            "seed": seed,
            "cursor": cursor + len(chunk),
            "total": len(ids),
        }

    async def tracks_by_ids(self, ids: list[str]) -> dict[str, object]:
        found = (await self._catalog()).by_song
        return {
            "items": [found[text] for text in ids if text in found],
            "missing": [text for text in ids if text not in found],
        }

    async def playlists(self) -> list[dict[str, object]]:
        snapshot = await self._catalog()
        # Every playlist read waits on the store lock, so it runs off the event loop.
        return await asyncio.to_thread(self._playlist_items, snapshot)

    def _playlist_items(self, snapshot: LibraryView) -> list[dict[str, object]]:
        items: list[dict[str, object]] = []
        for row in self.store.list_playlists():
            number = row_number(row)
            if number is None:
                continue
            detail = self.store.playlist(number)
            items.append(self._playlist_item(row, song_list(detail), snapshot, with_entry=False))
        return items

    def liked_id(self) -> str:
        """The liked playlist's id, after a dead stored link is dropped or replaced.

        An older database can still hold an id from the previous playback server. Listing
        playlists has to return an id the screen can match, or Liked can be deleted.
        """
        stored = self.store.linked_playlist(LIKED_PLAYLIST_KEY) or ""
        number = playlist_number(stored) if stored else None
        if number is not None and self.store.playlist(number) is not None:
            return stored
        # An empty link is not a playlist the listener named Liked. Only a dead
        # stored id is replaced, so that name can still be deleted on its own.
        if not stored:
            return ""
        self.store.clear_linked_playlist(LIKED_PLAYLIST_KEY)
        for row in self.store.list_playlists():
            if str(row["name"]) == LIKED_PLAYLIST_NAME:
                adopted = f"pl-{row['id']}"
                self.store.set_linked_playlist(LIKED_PLAYLIST_KEY, adopted)
                return adopted
        return ""

    async def linked_playlist(self) -> dict[str, object]:
        current = await asyncio.to_thread(self.liked_id)
        if current:
            return await self.playlist(current)
        created = await self.create_playlist(LIKED_PLAYLIST_NAME, [])
        created_id = created.get("id")
        if isinstance(created_id, str) and created_id:
            await asyncio.to_thread(self.store.set_linked_playlist, LIKED_PLAYLIST_KEY, created_id)
        return created

    async def playlist(self, playlist_id: str) -> dict[str, object]:
        number = playlist_number(playlist_id)
        if number is None:
            raise SongMissing("Playlist not found")
        snapshot = await self._catalog()
        return await asyncio.to_thread(self._playlist_detail, number, snapshot)

    def _playlist_detail(self, number: int, snapshot: LibraryView) -> dict[str, object]:
        detail = self.store.playlist(number)
        if detail is None:
            raise SongMissing("Playlist not found")
        return self._playlist_item(detail, song_list(detail), snapshot, with_entry=True)

    def _playlist_item(
        self,
        row: Mapping[str, object],
        song_ids: list[str],
        snapshot: LibraryView,
        with_entry: bool,
    ) -> dict[str, object]:
        remembered = remembered_tracks(
            self.store, [text for text in song_ids if text not in snapshot.by_song]
        )
        entry = [
            snapshot.by_song.get(text) or remembered.get(text) or missing_track(text)
            for text in song_ids
        ]
        duration = 0.0
        for track in entry:
            length = track.get("duration")
            if isinstance(length, (int, float)) and not isinstance(length, bool):
                duration += float(length)
        item: dict[str, object] = {
            "id": f"pl-{row['id']}",
            "name": str(row["name"]),
            "songCount": len(song_ids),
            "duration": duration,
            "public": bool(row["public"]),
            "owner": "",
            "changed": str(row["changed"]),
        }
        for track in entry:
            cover = track.get("coverArt")
            if isinstance(cover, str) and cover:
                item["coverArt"] = cover
                break
        if with_entry:
            item["entry"] = entry
        return item

    async def create_playlist(self, name: str, song_ids: list[str]) -> dict[str, object]:
        created = await asyncio.to_thread(self.store.create_playlist, name, song_ids)
        return await self.playlist(f"pl-{created['id']}")

    async def update_playlist(self, playlist_id: str, name: str) -> dict[str, object]:
        number = playlist_number(playlist_id)
        if (
            number is None
            or await asyncio.to_thread(self.store.rename_playlist, number, name) is None
        ):
            raise SongMissing("Playlist not found")
        return await self.playlist(playlist_id)

    async def add_playlist_song(self, playlist_id: str, song_id: str) -> dict[str, object]:
        number = playlist_number(playlist_id)
        if (
            number is None
            or await asyncio.to_thread(self.store.add_playlist_song, number, song_id) is None
        ):
            raise SongMissing("Playlist not found")
        return await self.playlist(playlist_id)

    async def remove_playlist_song(self, playlist_id: str, song_index: int) -> dict[str, object]:
        number = playlist_number(playlist_id)
        if (
            number is None
            or await asyncio.to_thread(self.store.remove_playlist_song, number, song_index) is None
        ):
            raise SongMissing("Playlist not found")
        return await self.playlist(playlist_id)

    async def delete_playlist(self, playlist_id: str) -> None:
        await asyncio.to_thread(self._delete_playlist, playlist_id)

    def _delete_playlist(self, playlist_id: str) -> None:
        if playlist_id and playlist_id == self.liked_id():
            raise PlaylistProtected("The liked playlist cannot be deleted")
        number = playlist_number(playlist_id)
        if number is None or not self.store.delete_playlist(number):
            raise SongMissing("Playlist not found")

    async def album(self, album_id: str) -> dict[str, object]:
        snapshot = await self._catalog()
        songs = snapshot.album_songs.get(album_id)
        if songs is None:
            raise SongMissing("Album not found")
        for row in snapshot.albums:
            if row.get("id") == album_id:
                detail = dict(row)
                detail["song"] = [
                    snapshot.by_song[song.song_id]
                    for song in songs
                    if song.song_id in snapshot.by_song
                ]
                return detail
        raise SongMissing("Album not found")

    async def artist(self, artist_id: str) -> dict[str, object]:
        snapshot = await self._catalog()
        for row in snapshot.artists:
            if row.get("id") == artist_id:
                detail = dict(row)
                detail["album"] = list(snapshot.artist_albums.get(artist_id, []))
                return detail
        raise SongMissing("Artist not found")

    async def album_song_ids(self, album_id: str) -> list[str]:
        snapshot = await self._catalog()
        songs = snapshot.album_songs.get(album_id)
        if songs is None:
            raise SongMissing("Album not found")
        return [song.song_id for song in songs]

    async def artist_song_ids(self, artist_id: str) -> list[str]:
        """Every song on the artist's albums. A guest spot on someone else's album stays."""
        return [str(track["id"]) for track in await self.artist_tracks(artist_id)]

    async def artist_tracks(self, artist_id: str) -> list[dict[str, object]]:
        snapshot = await self._catalog()
        if not any(row.get("id") == artist_id for row in snapshot.artists):
            raise SongMissing("Artist not found")
        tracks: list[dict[str, object]] = []
        seen: set[str] = set()
        for album in snapshot.artist_albums.get(artist_id, []):
            album_id = album.get("id")
            if not isinstance(album_id, str):
                continue
            for song in snapshot.album_songs.get(album_id, []):
                item = snapshot.by_song.get(song.song_id)
                if item is not None and song.song_id not in seen:
                    seen.add(song.song_id)
                    tracks.append(item)
        return tracks

    async def song(self, song_id: str) -> dict[str, object]:
        snapshot = await self._catalog()
        stored = snapshot.stored.get(song_id)
        if stored is None:
            raise SongMissing("Track not found")
        item: dict[str, object] = {"id": song_id, "path": relative_path(stored)}
        item["codec"] = stored.codec
        item["playbackWarning"] = stored.playback_warning
        if stored.suffix:
            item["suffix"] = stored.suffix
        if stored.content_type:
            item["contentType"] = stored.content_type
        if stored.bitrate:
            item["bitRate"] = stored.bitrate
        if stored.sample_rate:
            item["samplingRate"] = stored.sample_rate
        if stored.bit_depth:
            item["bitDepth"] = stored.bit_depth
        if stored.channels:
            item["channelCount"] = stored.channels
        if stored.size:
            item["size"] = stored.size
        if stored.track:
            item["track"] = stored.track
        if stored.disc:
            item["discNumber"] = stored.disc
        if stored.year:
            item["year"] = stored.year
        if stored.genre:
            item["genre"] = stored.genre
        if stored.genres:
            item["genres"] = [{"name": name} for name in stored.genres]
        item["playCount"] = stored.play_count
        if stored.last_played:
            item["played"] = stored.last_played
        return item

    def media_type(self, song_id: str) -> str:
        """The row's content type. Streaming must not build the catalog to learn it."""
        with self.store.lock:
            row = self.store.db.execute(
                """
                SELECT f.content_type, f.suffix FROM library_files f
                JOIN library_roots r ON r.path = f.root AND r.enabled = 1
                WHERE f.song_id = ?
                """,
                (song_id,),
            ).fetchone()
        if row is None:
            return "application/octet-stream"
        content = str(row["content_type"] or "")
        if content:
            return content
        return CONTENT_TYPES.get(f".{row['suffix']}", "application/octet-stream")

    async def play_queue(self) -> dict[str, object]:
        # Store calls run off the event loop: they wait for the store lock, and a scan or a
        # download holding it would otherwise stall every request, audio streams included.
        # to_thread carries the bound listener with it.
        saved = await asyncio.to_thread(self.store.read_play_queue)
        snapshot = await self._catalog()
        raw_ids = saved.get("song_ids")
        ids = [str(item) for item in raw_ids] if isinstance(raw_ids, list) else []
        position = saved.get("position")
        remembered = await asyncio.to_thread(
            remembered_tracks, self.store, [text for text in ids if text not in snapshot.by_song]
        )
        entry: list[dict[str, object]] = []
        for text in ids:
            if text in snapshot.by_song:
                entry.append(snapshot.by_song[text])
            elif text in remembered:
                entry.append(remembered[text])
        return {
            "current": str(saved.get("current") or ""),
            "position": position
            if isinstance(position, int) and not isinstance(position, bool)
            else 0,
            "entry": entry,
        }

    async def save_play_queue(
        self,
        ids: list[str],
        current: str,
        position: int,
        epoch: int | None = None,
        sequence: int | None = None,
    ) -> bool:
        return await asyncio.to_thread(
            self.store.write_play_queue, ids, current, position, epoch, sequence
        )

    async def scrobble(self, song_id: str, submission: bool) -> None:
        if not submission:
            return
        # An account listen is not a library play. The count stays on the file.
        if song_id.startswith("dz-"):
            return
        # This runs at every song end, as the next stream starts, so all of its store work
        # is one hop off the loop. to_thread (unlike run_in_executor) copies the context,
        # so current_listener() still names the right listener inside the thread.
        await asyncio.to_thread(self._record_scrobble, song_id)

    def _record_scrobble(self, song_id: str) -> None:
        if not self.store.record_play(song_id):
            raise SongMissing("Track not found")
        if self.store.has_listeners():
            who = current_listener()
            count, when = self.store.play_of(who, song_id)
            with self._lock:
                self._pending_plays.setdefault(who, {})[song_id] = (count, when)
                self._write_play(self._views.get(who), song_id, count, when)
            return
        with self.store.lock:
            row = self.store.db.execute(
                "SELECT play_count, last_played FROM library_files WHERE song_id=?",
                (song_id,),
            ).fetchone()
        if row is None:
            return
        played = row["last_played"]
        count, when = int(row["play_count"]), str(played) if played else None
        with self._lock:
            self._plays[song_id] = (count, when)
            self._write_play(self._cached, song_id, count, when)

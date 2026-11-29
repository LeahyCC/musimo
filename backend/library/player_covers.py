"""Cover art for songs, albums and artists, read off the event loop."""

import asyncio
from collections.abc import Mapping
from pathlib import Path
from typing import TYPE_CHECKING

from backend.library.embedded_media import IMAGE_TYPES, pick_picture, pictures_in
from backend.library.songs import (
    ArtSource,
    CoverBytes,
    FolderCover,
    LibraryView,
    StoredSong,
    cover_etag,
    owner_of,
)


class PlayerCovers:
    """Mixed into `Player`. It reads the helpers below from the player."""

    if TYPE_CHECKING:
        # Declared for mypy only. `Player` supplies the real ones.
        def view(self) -> LibraryView: ...

        def _safe_file(self, path: Path) -> Path | None: ...

        def _song_art(
            self, song: StoredSong, covers: Mapping[str, FolderCover]
        ) -> ArtSource | None: ...

        def _album_art(
            self, songs: list[StoredSong], covers: Mapping[str, FolderCover]
        ) -> ArtSource | None: ...

    async def cover(self, cover_id: str) -> CoverBytes | None:
        # Parsing a picture stays off the event loop, and off the store lock.
        return await asyncio.to_thread(self._cover, cover_id)

    def _cover(self, cover_id: str) -> CoverBytes | None:
        owner = owner_of(cover_id)
        if owner.startswith("tr-"):
            return self._cover_song(owner)
        if owner.startswith("al-"):
            return self._cover_album(owner)
        if owner.startswith("ar-"):
            return self._cover_artist(owner)
        return None

    def _cover_song(self, song_id: str) -> CoverBytes | None:
        snapshot = self.view()
        song = snapshot.stored.get(song_id)
        if song is None:
            return None
        return self._read_art(self._song_art(song, snapshot.covers))

    def _cover_album(self, album_id: str) -> CoverBytes | None:
        snapshot = self.view()
        songs = snapshot.album_songs.get(album_id)
        if not songs:
            return None
        return self._read_art(self._album_art(songs, snapshot.covers))

    def _cover_artist(self, artist_id: str) -> CoverBytes | None:
        snapshot = self.view()
        for album in snapshot.artist_albums.get(artist_id, []):
            if not album.get("coverArt"):
                continue
            album_id = album.get("id")
            if isinstance(album_id, str):
                found = self._cover_album(album_id)
                if found is not None:
                    return found
        return None

    def _read_art(self, source: ArtSource | None) -> CoverBytes | None:
        if source is None:
            return None
        safe = self._safe_file(source.path)
        if safe is None:
            return None
        try:
            stat = safe.stat()
        except OSError:
            return None
        if source.embedded:
            picture = pick_picture(pictures_in(safe))
            if picture is None:
                return None
            mime, body = picture
            return CoverBytes(body, mime, cover_etag(stat.st_size, stat.st_mtime_ns))
        try:
            body = safe.read_bytes()
        except OSError:
            return None
        mime = IMAGE_TYPES.get(safe.suffix.casefold(), "application/octet-stream")
        return CoverBytes(body, mime, cover_etag(stat.st_size, stat.st_mtime_ns))

"""Lyrics for one song: a sidecar or embedded file first, then LRCLIB."""

import asyncio
from http import HTTPStatus
from pathlib import Path
from typing import TYPE_CHECKING

import httpx
import mutagen

from backend.library.embedded_media import lyric_payload, plain_lyrics, synced_lyrics
from backend.library.lyrics import lyric_lines
from backend.library.songs import LibraryView, SongMissing, StoredSong


class PlayerLyrics:
    """Mixed into `Player`. It reads the attributes and helpers below from the player."""

    if TYPE_CHECKING:
        # Declared for mypy only. `Player` supplies the real ones.
        client: httpx.AsyncClient | None

        async def _catalog(self) -> LibraryView: ...

        def _safe_file(self, path: Path) -> Path | None: ...

        def local_file(self, song_id: str) -> Path | None: ...

    async def lyrics(self, song_id: str) -> list[dict[str, object]]:
        snapshot = await self._catalog()
        stored = snapshot.stored.get(song_id)
        if stored is None:
            raise SongMissing("Track not found")
        artist = stored.artist.strip() or "Unknown artist"
        title = stored.title.strip() or "Unknown track"
        # The store lock is not held while the lyric file is read.
        own = await asyncio.to_thread(self._own_lyrics, song_id, artist, title)
        if own is not None:
            return [own]
        remote = await self._lrclib(stored, artist, title)
        return [remote] if remote is not None else []

    def _own_lyrics(self, song_id: str, artist: str, title: str) -> dict[str, object] | None:
        path = self.local_file(song_id)
        if path is None:
            raise SongMissing("Track not found")
        return self._file_lyrics(path, artist, title)

    def _file_lyrics(self, path: Path, artist: str, title: str) -> dict[str, object] | None:
        sidecar = self._safe_file(path.with_suffix(".lrc"))
        if sidecar is not None:
            try:
                text = sidecar.read_text(encoding="utf-8-sig", errors="replace")
            except OSError:
                text = ""
            lines, synced = lyric_lines(text, text)
            if lines:
                return lyric_payload(artist, title, lines, synced)
        try:
            audio = mutagen.File(path)
        except (OSError, mutagen.MutagenError):
            audio = None
        if audio is None:
            return None
        synced_lines = synced_lyrics(audio)
        if synced_lines:
            return lyric_payload(artist, title, synced_lines, synced=True)
        plain = plain_lyrics(audio)
        if not plain:
            return None
        lines, synced = lyric_lines(plain, plain)
        if not lines:
            return None
        return lyric_payload(artist, title, lines, synced)

    async def _lrclib(self, song: StoredSong, artist: str, title: str) -> dict[str, object] | None:
        if self.client is None:
            return None
        try:
            response = await self.client.get(
                "https://lrclib.net/api/get",
                params={
                    "track_name": title,
                    "artist_name": artist,
                    "album_name": song.album,
                    "duration": round(song.duration),
                },
                timeout=4,
            )
            if response.status_code == HTTPStatus.NOT_FOUND:
                return None
            response.raise_for_status()
            raw: object = response.json()
        except (httpx.HTTPError, ValueError, TypeError):
            return None
        if not isinstance(raw, dict):
            return None
        lines, synced = lyric_lines(
            str(raw.get("syncedLyrics") or ""), str(raw.get("plainLyrics") or "")
        )
        if not lines:
            return None
        return lyric_payload(artist, title, lines, synced)

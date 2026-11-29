"""Readers for the art and lyrics stored inside audio files and music folders."""

import base64
import binascii
from pathlib import Path

import mutagen
from mutagen.flac import Picture
from mutagen.id3 import ID3
from mutagen.mp4 import MP4Cover

IMAGE_NAMES = ("cover", "folder", "front", "album")
IMAGE_TYPES = {
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
    ".webp": "image/webp",
}
FRONT_COVER = 3
LYRIC_TUPLE_LEN = 2  # (text, start milliseconds)


def is_cover_image(path: Path) -> bool:
    """A cover the art route will serve: cover, folder, front, or album."""
    if path.suffix.casefold() not in IMAGE_TYPES:
        return False
    stem = path.stem.casefold()
    return any(stem == name or stem.startswith(name + ".") for name in IMAGE_NAMES)


def ranked_cover_names(names: list[str]) -> list[str]:
    """Cover filenames, preferred first. `cover.jpg` comes before `cover.1.jpg`."""
    ranked: list[tuple[tuple[int, int, str], str]] = []
    for name in names:
        if not is_cover_image(Path(name)):
            continue
        stem = Path(name).stem.casefold()
        for index, image_name in enumerate(IMAGE_NAMES):
            if stem == image_name or stem.startswith(image_name + "."):
                ranked.append(((index, 0 if stem == image_name else 1, stem), name))
                break
    ranked.sort(key=lambda item: item[0])
    return [name for _rank, name in ranked]


def pictures_in(path: Path) -> list[tuple[int, str, bytes]]:
    try:
        audio = mutagen.File(path)
    except (OSError, mutagen.MutagenError):
        return []
    if audio is None:
        return []
    found: list[tuple[int, str, bytes]] = []
    tags = getattr(audio, "tags", None)
    if tags is not None and hasattr(tags, "getall"):
        for frame in tags.getall("APIC"):
            data = getattr(frame, "data", b"")
            if isinstance(data, bytes) and data:
                mime = str(getattr(frame, "mime", "") or "image/jpeg")
                kind = getattr(frame, "type", 0)
                found.append((kind if isinstance(kind, int) else 0, mime, data))
    pictures = getattr(audio, "pictures", None)
    if isinstance(pictures, list):
        for picture in pictures:
            data = getattr(picture, "data", b"")
            if isinstance(data, bytes) and data:
                mime = str(getattr(picture, "mime", "") or "image/jpeg")
                kind = getattr(picture, "type", 0)
                found.append((kind if isinstance(kind, int) else 0, mime, data))
    if tags is not None and hasattr(tags, "get"):
        # Opus and Vorbis store FLAC picture blocks inside base64-encoded comments.
        blocks = tags.get("metadata_block_picture", [])
        if isinstance(blocks, list):
            for block in blocks:
                if not isinstance(block, str):
                    continue
                try:
                    picture = Picture(base64.b64decode(block, validate=True))
                except (ValueError, binascii.Error, mutagen.MutagenError):
                    continue
                if picture.data:
                    found.append((picture.type, picture.mime, picture.data))
        covers = tags.get("covr")
        if isinstance(covers, list):
            for cover in covers:
                if isinstance(cover, bytes) and cover:
                    imageformat = getattr(cover, "imageformat", None)
                    mime = "image/png" if imageformat == MP4Cover.FORMAT_PNG else "image/jpeg"
                    found.append((FRONT_COVER, mime, bytes(cover)))
    return found


def pick_picture(pictures: list[tuple[int, str, bytes]]) -> tuple[str, bytes] | None:
    """Front cover (type 3) wins. Otherwise the first picture."""
    for kind, mime, data in pictures:
        if kind == FRONT_COVER and data:
            return mime or "image/jpeg", data
    for _kind, mime, data in pictures:
        if data:
            return mime or "image/jpeg", data
    return None


def plain_lyrics(audio: object) -> str:
    tags = getattr(audio, "tags", None)
    if isinstance(tags, ID3):
        for frame in tags.getall("USLT"):
            text = getattr(frame, "text", "")
            if isinstance(text, str) and text.strip():
                return text
        return ""
    if tags is not None and hasattr(tags, "get"):
        lyr = tags.get("\xa9lyr")
        if isinstance(lyr, list):
            for item in lyr:
                if isinstance(item, str) and item.strip():
                    return item
    getter = getattr(audio, "get", None)
    if getter is None:
        return ""
    for key in ("lyrics", "unsyncedlyrics", "LYRICS", "UNSYNCEDLYRICS"):
        try:
            values = getter(key)
        except (KeyError, TypeError):
            continue
        if isinstance(values, list):
            for item in values:
                if str(item).strip():
                    return str(item)
        elif isinstance(values, str) and values.strip():
            return values
    return ""


def synced_lyrics(audio: object) -> list[dict[str, object]]:
    tags = getattr(audio, "tags", None)
    if not isinstance(tags, ID3):
        return []
    for frame in tags.getall("SYLT"):
        text = getattr(frame, "text", None)
        if not isinstance(text, list):
            continue
        lines: list[dict[str, object]] = []
        for item in text:
            if (
                isinstance(item, tuple)
                and len(item) >= LYRIC_TUPLE_LEN
                and isinstance(item[1], int)
            ):
                lines.append({"start": item[1], "value": str(item[0]).strip()})
        if lines:
            return lines
    return []


def lyric_payload(
    artist: str, title: str, lines: list[dict[str, object]], synced: bool
) -> dict[str, object]:
    return {
        "displayArtist": artist,
        "displayTitle": title,
        "synced": synced,
        "line": lines,
    }

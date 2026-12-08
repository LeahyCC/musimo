"""The temporary eval library, and the state each case starts from."""

import asyncio
import hashlib
import os
import wave
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import UTC, datetime, timedelta
from pathlib import Path
from types import SimpleNamespace
from typing import cast
from unittest import mock

from mutagen.id3 import TALB, TCON, TDRC, TIT2, TPE1
from mutagen.wave import WAVE

from backend.core import proposal_records
from backend.core.audio_recipes import Recipe
from backend.core.store import Store
from backend.library.engine_contract import CONTRACT_VERSION, Context, Filters, Intent
from backend.library.index import Library
from backend.library.music_bot import BotRequest
from backend.library.player import Player
from scripts.interpreter_eval_suite import SUITE, _as_dict, _ids, first_spelling, read_json

SOUND_RECIPE = Recipe("eval-sound-v1", "embedding", dim=3, text_aligned=True)


def write_wav(path: Path) -> None:
    with wave.open(str(path), "wb") as handle:
        handle.setnchannels(1)
        handle.setsampwidth(2)
        handle.setframerate(8000)
        handle.writeframes(b"\0\0" * 800)


def tag(path: Path, song: dict[str, object]) -> None:
    audio = WAVE(path)
    audio.add_tags()
    assert audio.tags is not None
    for frame in [
        TIT2(text=str(song["title"])),
        TPE1(text=str(song["artist"])),
        TALB(text=str(song["album"])),
        TDRC(text=str(song["year"])),
        TCON(text=[str(song["genre"])]),
    ]:
        audio.tags.add(frame)
    audio.save()


def _timestamp(days_ago: int | None) -> str | None:
    if days_ago is None:
        return None
    when = datetime.now(UTC) - timedelta(days=days_ago)
    return when.strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z"


def open_store(path: Path) -> Store:
    """A fresh store seeded from app defaults only.

    `Store` seeds missing settings from `MUSIMO_*` variables and locks them, so a variable left
    set in the shell (say a context cap) would leak into the eval and make the runner's own
    settings refuse to apply. Hiding them while the store seeds keeps the run reproducible.
    """
    hidden = {name: os.environ.pop(name) for name in list(os.environ) if name.startswith("MUSIMO_")}
    try:
        return Store(path)
    finally:
        os.environ.update(hidden)


def fixed_id(prefix: str, name: str) -> str:
    """An id made from a name, so the same case sends the model the same text on every run.

    The app gives songs and proposals random ids, and the model reads those ids in its context.
    With random ids the same commit and model answered a case differently from one run to the
    next (qwen3.5:9b on d035, 7 December 2026), so a small gain could not be told from noise.
    """
    return prefix + hashlib.sha256(f"interpreter-eval:{name}".encode()).hexdigest()[:16]


@contextmanager
def proposal_named(case_id: str) -> Iterator[None]:
    """Give a proposal stored inside this block an id made from the case, not a random one."""
    token = fixed_id("", f"proposal:{case_id}")
    stand_in = SimpleNamespace(token_hex=lambda _size: token)
    with mock.patch.object(proposal_records, "secrets", stand_in):
        yield


async def build_library(root: Path) -> tuple[Store, Player, dict[str, str]]:
    """The invented library, scanned into its own temp folder and sqlite database.

    The scan gives each song a random id. Each is replaced with `fixed_id` of the song's key
    before anything else refers to it.
    """
    data = cast(dict[str, list[dict[str, object]]], read_json(SUITE / "library.json"))
    songs = data["songs"]
    music = root / "music"
    music.mkdir()
    for song in songs:
        path = music / f"{song['key']}.wav"
        write_wav(path)
        tag(path, song)
    store = open_store(root / "state.sqlite3")
    store.update({"music_timezone": "UTC"})
    library = Library(store, [music], asyncio.Event())
    library.scan()
    player = Player(store, [music])
    found = {
        (str(track["title"]), str(track["artist"])): str(track["id"])
        for track in player.view().tracks
    }
    scanned = {str(song["key"]): found[(str(song["title"]), str(song["artist"]))] for song in songs}
    ids = {key: fixed_id("tr-", f"song:{key}") for key in scanned}
    with store.lock:
        for song in songs:
            store.db.execute(
                "UPDATE library_files SET song_id=?, duration=?, play_count=?, last_played=? "
                "WHERE song_id=?",
                (
                    ids[str(song["key"])],
                    float(str(song["seconds"])),
                    int(str(song["plays"])),
                    _timestamp(
                        int(str(song["played_days_ago"]))
                        if song["played_days_ago"] is not None
                        else None
                    ),
                    scanned[str(song["key"])],
                ),
            )
        store.db.commit()
    store.bump_library_revision()
    liked = await player.linked_playlist()
    for song in songs:
        if song["favourite"] is True:
            await player.add_playlist_song(str(liked["id"]), ids[str(song["key"])])
    return store, player, ids


def playback_state(store: Store, player: Player) -> tuple[object, ...]:
    queue = store.read_play_queue()
    with store.lock:
        playlists = int(store.db.execute("SELECT COUNT(*) FROM playlists").fetchone()[0])
        songs_in = int(store.db.execute("SELECT COUNT(*) FROM playlist_songs").fetchone()[0])
        plays = int(
            store.db.execute("SELECT COALESCE(SUM(play_count), 0) FROM library_files").fetchone()[0]
        )
    return (
        str(queue.get("current") or ""),
        tuple(_ids(queue.get("song_ids"))),
        int(str(queue.get("position") or 0)),
        player.liked_id(),
        playlists,
        songs_in,
        plays,
    )


def reset_case(store: Store, case: dict[str, object], ids: dict[str, str]) -> str | None:
    """Make one case independent: clear proposals and the queue, then set its state."""
    with store.lock:
        store.db.execute("DELETE FROM bot_receipts")
        store.db.execute("DELETE FROM bot_proposal_revisions")
        store.db.execute("DELETE FROM bot_proposals")
        store.db.commit()
    store.forget_shown()
    recipes = {str(item) for item in _ids(case.get("recipes"))}
    store.update(
        {
            "audio_scalar_recipe": "tempo-beat-v1" if "tempo_energy" in recipes else "",
            "audio_energy": "tempo_energy" in recipes,
            "audio_embedding_recipe": SOUND_RECIPE.id if "sound" in recipes else "",
        }
    )
    playing = str(case.get("playing") or "")
    queue = _ids(case.get("queue"))
    song_ids = ([ids[playing]] if playing else []) + [ids[key] for key in queue]
    store.write_play_queue(song_ids, ids[playing] if playing else "", 0)
    proposal_id: str | None = None
    previous = _as_dict(case.get("previous"))
    if previous:
        previous_ids = [ids[key] for key in _ids(previous.get("songs"))]
        scope = str(previous.get("scope") or "library")
        context = Context(proposal_ids=previous_ids) if scope != "library" else Context()
        intent = Intent(
            contract_version=CONTRACT_VERSION,
            action="search",
            scope=scope,  # type: ignore[arg-type]
            filters=Filters.model_validate(first_spelling(_as_dict(previous.get("filters")))),
            context=context,
        )
        with proposal_named(str(case.get("id") or "")):
            saved = store.save_proposal(
                None,
                0,
                {
                    "intent": intent.model_dump(),
                    "seed": 0,
                    "ids": previous_ids,
                    "snapshot": {},
                    "checks": [],
                    "totals": {
                        "total_seconds": 0,
                        "shortfall_seconds": 0,
                        "duration": None,
                        "summary": "",
                        "dropped_ids": [],
                    },
                },
            )
        if isinstance(saved, tuple):
            proposal_id = saved[0]
    return proposal_id


def request_for(
    case: dict[str, object], ids: dict[str, str], proposal_id: str | None
) -> BotRequest:
    playing = str(case.get("playing") or "")
    current = ids[playing] if playing else None
    return BotRequest(
        prompt=str(case.get("prompt") or ""),
        proposal_id=proposal_id,
        current_id=current,
        reference_id=current,
        queue_ids=[ids[key] for key in _ids(case.get("queue"))],
    )

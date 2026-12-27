"""One user of the Deezer account cookie at a time, and one library download at a time.

`hold` covers only the requests that carry the cookie: the sign-in, the song lookup and the
audio address, about a second in all. The audio itself comes from an address that needs no
cookie, so it downloads with the account free. Held for the whole file, a long download queue
kept the account taken for good and every Play was told it was busy.

`hold_download` keeps library downloads one after another. Play never takes it.
"""

import os
import sys
import tempfile
import threading
import time
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path
from typing import BinaryIO, cast

from backend.integrations import deezer_cookie

ACCOUNT_LOCK = "deezer-account.lock"
DOWNLOAD_LOCK = "deezer-download.lock"
# The file lock covers the worker processes, these the threads inside one process.
_local = {ACCOUNT_LOCK: threading.Lock(), DOWNLOAD_LOCK: threading.Lock()}
# How often a wait that has an end looks again.
POLL_SECONDS = 0.05


class AccountBusy(Exception):
    """Someone else is using the account. This caller did not interrupt them."""


def lock_path(data: Path | None = None, name: str = ACCOUNT_LOCK) -> Path:
    published = os.environ.get(deezer_cookie.ENV, "").strip()
    if published:
        return Path(published).resolve().parent / name
    if data is not None:
        return data / name
    data_dir = os.environ.get("MUSIMO_DATA_DIR", "").strip()
    if data_dir:
        return Path(data_dir) / name
    return Path(tempfile.gettempdir()) / f"musimo-{name}"


@contextmanager
def hold(
    data: Path | None = None, *, wait: bool = True, limit: float | None = None
) -> Iterator[None]:
    """Hold the account. AccountBusy at once if `wait` is false, or after `limit` seconds."""
    with _held(ACCOUNT_LOCK, data, limit if wait else 0):
        yield


@contextmanager
def hold_download() -> Iterator[None]:
    """Hold the one library download slot for as long as the file takes."""
    with _held(DOWNLOAD_LOCK, None, None):
        yield


@contextmanager
def _held(name: str, data: Path | None, limit: float | None) -> Iterator[None]:
    deadline = None if limit is None else time.monotonic() + limit
    local = _local[name]
    if not local.acquire(timeout=-1 if limit is None else limit):
        raise AccountBusy("The Deezer account is busy.")
    try:
        path = lock_path(data, name)
        path.parent.mkdir(parents=True, exist_ok=True)
        with path.open("a+b") as handle:
            _wait_for_file(handle, deadline)
            try:
                yield
            finally:
                try:
                    _unlock_file(handle)
                except OSError:
                    pass
    finally:
        local.release()


def _wait_for_file(handle: BinaryIO, deadline: float | None) -> None:
    # A blocking msvcrt lock gives up by itself after ten seconds, so Windows always polls.
    if deadline is None and sys.platform != "win32":
        _lock_file(handle, block=True)
        return
    while True:
        try:
            _lock_file(handle, block=False)
            return
        except OSError as exc:
            if deadline is not None and time.monotonic() >= deadline:
                raise AccountBusy("The Deezer account is busy.") from exc
        time.sleep(POLL_SECONDS)


def _lock_file(handle: object, *, block: bool) -> None:
    assert hasattr(handle, "fileno") and hasattr(handle, "seek") and hasattr(handle, "write")
    file = cast(BinaryIO, handle)
    file.seek(0, os.SEEK_END)
    if file.tell() < 1:
        file.write(b"\0")
        file.flush()
    file.seek(0)
    if sys.platform == "win32":
        import msvcrt

        mode = msvcrt.LK_LOCK if block else msvcrt.LK_NBLCK
        msvcrt.locking(file.fileno(), mode, 1)
        return
    import fcntl

    fcntl.flock(file.fileno(), fcntl.LOCK_EX if block else fcntl.LOCK_EX | fcntl.LOCK_NB)


def _unlock_file(handle: object) -> None:
    assert hasattr(handle, "fileno") and hasattr(handle, "seek")
    file = cast(BinaryIO, handle)
    file.seek(0)
    if sys.platform == "win32":
        import msvcrt

        msvcrt.locking(file.fileno(), msvcrt.LK_UNLCK, 1)
        return
    import fcntl

    fcntl.flock(file.fileno(), fcntl.LOCK_UN)

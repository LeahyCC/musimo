import json
import os
import secrets
import sqlite3
import threading
from pathlib import Path

from backend.core.listener import (
    UNCLAIMED,
    ListenerNameError,
    clean_name,
    new_listener_id,
)
from backend.core.listener import current as bound_listener
from backend.core.models import CATALOG_ORDER, Settings, clean_arl, clean_spotify_token
from backend.core.proposal_records import (
    SHOWN_IDS as SHOWN_IDS,
)
from backend.core.proposal_records import (
    SHOWN_RESULTS as SHOWN_RESULTS,
)
from backend.core.proposal_records import (
    ProposalGone as ProposalGone,
)
from backend.core.proposal_records import (
    ProposalRecords,
)
from backend.core.schema import create_schema, migrate
from backend.core.sources import source_label

RETAIN_EVENTS = 5000
SCHEMA_VERSION = 15
SHOWN_PROFILE = "default"
# Rows that stay in the settings table but are not settings. Each is stripped before validation,
# because Settings refuses keys it does not know.
# deezer_arl held the Deezer cookie. The cookie is a file now and the row stays empty, so a
# first-start seed from MUSIMO_DEEZER_ARL does not run again after the cookie is removed.
SECRET_KEYS = frozenset({"deezer_arl", "spotify_client_id", "spotify_client_secret"})
# soundcloud_fallback was the old SoundCloud switch. It only feeds the source_order migration.
RETIRED_KEYS = frozenset({"soundcloud_fallback"})
# Playback used to ask a separate server. The version 6 upgrade deletes these rows.
# They are not settings: Settings refuses keys it does not know, so leaving a row would
# stop the database from opening.
REMOVED_SETTING_KEYS = ("navidrome_url", "navidrome_mode", "navidrome_library_id")


def new_song_id() -> str:
    """Opaque song id: `tr-` plus 16 hex characters, inside the player's id rule."""
    return "tr-" + secrets.token_hex(8)


def note_library_change(db: sqlite3.Connection) -> None:
    """Bump the library revision. The caller holds the store lock and a write transaction."""
    db.execute("UPDATE library_revision SET value=value+1 WHERE id=1")


def drop_song_references(db: sqlite3.Connection, song_ids: list[str]) -> None:
    """Drop playlist, queue, waveform, audio profile and holding rows for songs that just left.

    The caller holds the store lock and a write transaction. Positions are packed
    again so a playlist index still matches the row the browser asked to remove.
    """
    ids = [song_id for song_id in song_ids if song_id]
    if not ids:
        return
    payload = json.dumps(ids)
    playlists = [
        int(row[0])
        for row in db.execute(
            "SELECT DISTINCT playlist_id FROM playlist_songs "
            "WHERE song_id IN (SELECT value FROM json_each(?))",
            (payload,),
        )
    ]
    db.execute(
        "DELETE FROM playlist_songs WHERE song_id IN (SELECT value FROM json_each(?))",
        (payload,),
    )
    for playlist_id in playlists:
        _repack_playlist(db, playlist_id)
    db.execute(
        "DELETE FROM play_queue_songs WHERE song_id IN (SELECT value FROM json_each(?))",
        (payload,),
    )
    db.execute(
        "DELETE FROM waveforms WHERE song_id IN (SELECT value FROM json_each(?))",
        (payload,),
    )
    db.execute(
        "DELETE FROM audio_profile WHERE song_id IN (SELECT value FROM json_each(?))",
        (payload,),
    )
    db.execute(
        "DELETE FROM audio_job WHERE song_id IN (SELECT value FROM json_each(?))",
        (payload,),
    )
    db.execute(
        "DELETE FROM holdings WHERE song_id IN (SELECT value FROM json_each(?))",
        (payload,),
    )
    db.execute(
        "DELETE FROM listener_plays WHERE song_id IN (SELECT value FROM json_each(?))",
        (payload,),
    )
    _repack_queue(db)


def _repack_playlist(db: sqlite3.Connection, playlist_id: int) -> None:
    songs = [
        str(row[0])
        for row in db.execute(
            "SELECT song_id FROM playlist_songs WHERE playlist_id=? ORDER BY position",
            (playlist_id,),
        )
    ]
    db.execute("DELETE FROM playlist_songs WHERE playlist_id=?", (playlist_id,))
    db.executemany(
        "INSERT INTO playlist_songs VALUES (?,?,?)",
        [(playlist_id, index, song_id) for index, song_id in enumerate(songs)],
    )


def _repack_queue(db: sqlite3.Connection) -> None:
    """Pack each name's queue. A song that left the index leaves every queue in this transaction."""
    listeners = [str(row[0]) for row in db.execute("SELECT listener_id FROM play_queue")]
    for listener_id in listeners:
        songs = [
            str(row[0])
            for row in db.execute(
                "SELECT song_id FROM play_queue_songs WHERE listener_id=? ORDER BY position",
                (listener_id,),
            )
        ]
        current = str(
            db.execute(
                "SELECT current_id FROM play_queue WHERE listener_id=?", (listener_id,)
            ).fetchone()[0]
        )
        db.execute("DELETE FROM play_queue_songs WHERE listener_id=?", (listener_id,))
        db.executemany(
            "INSERT INTO play_queue_songs (listener_id, position, song_id) VALUES (?,?,?)",
            [(listener_id, index, song_id) for index, song_id in enumerate(songs)],
        )
        if current not in songs:
            db.execute(
                "UPDATE play_queue SET current_id='', position_ms=0 WHERE listener_id=?",
                (listener_id,),
            )


def settings_only(values: dict[str, object]) -> dict[str, object]:
    return {
        key: value
        for key, value in values.items()
        if key not in SECRET_KEYS and key not in RETIRED_KEYS
    }


# Same rows the queue shows, each arm on its own index: active work, finished
# siblings of an active batch, the latest 50 no-match failures, the latest 50 other
# failures, and the latest 50 other finished jobs. One OR across the payload parsed
# the whole history (about half a second at 50k jobs). A no-match album must not
# push a real failure out of that window. Each arm names its index: the app never
# runs ANALYZE, and without statistics SQLite served every arm from
# jobs_inactive_recent and parsed the whole history again.
VISIBLE_ID_SQL = """
SELECT id FROM jobs INDEXED BY jobs_active_identity WHERE active=1
UNION
SELECT j.id FROM (
    SELECT DISTINCT json_extract(payload,'$.batch_id') AS batch_id
    FROM jobs INDEXED BY jobs_active_identity
    WHERE active=1 AND json_extract(payload,'$.batch_id') != ''
) batches
CROSS JOIN jobs j INDEXED BY jobs_batch_id
    ON json_extract(j.payload,'$.batch_id') = batches.batch_id
WHERE j.active=0
UNION
SELECT id FROM (
    SELECT id FROM jobs INDEXED BY jobs_shown_nomatch
    WHERE active=0 AND json_extract(payload,'$.hidden')=0
      AND json_extract(payload,'$.stage')='failed'
      AND json_extract(payload,'$.error_code')='NO_MATCH'
    ORDER BY created_at DESC LIMIT 50
)
UNION
SELECT id FROM (
    SELECT id FROM jobs INDEXED BY jobs_shown_other_fail
    WHERE active=0 AND json_extract(payload,'$.hidden')=0
      AND json_extract(payload,'$.stage')='failed'
      AND coalesce(json_extract(payload,'$.error_code'),'')!='NO_MATCH'
    ORDER BY created_at DESC LIMIT 50
)
UNION
SELECT id FROM (
    SELECT id FROM jobs INDEXED BY jobs_shown_other
    WHERE active=0 AND json_extract(payload,'$.hidden')=0
      AND json_extract(payload,'$.stage')!='failed'
    ORDER BY created_at DESC LIMIT 50
)
"""


def seeded(default: object, raw: str) -> object:
    """An environment value in the type its setting keeps. `bool` is checked before `int`."""
    if isinstance(default, bool):
        return raw.strip().lower() in {"1", "true", "yes", "on"}
    if isinstance(default, int):
        return int(raw)
    if isinstance(default, list):
        # Comma-separated, the same form the worker reads. A plain string failed the strict
        # list setting and stopped the app from starting.
        # An empty value means the default, as it would if it were unset.
        return [part.strip() for part in raw.split(",") if part.strip()] or default
    return raw


class LockedSetting(ValueError):
    pass


class Store(ProposalRecords):
    def __init__(self, path: Path) -> None:
        self.lock = threading.RLock()
        path.parent.mkdir(parents=True, exist_ok=True)
        self.db = sqlite3.connect(path, isolation_level=None, check_same_thread=False)
        self.db.row_factory = sqlite3.Row
        self.db.execute("PRAGMA journal_mode=WAL")
        self.db.execute("PRAGMA busy_timeout=5000")
        self.db.execute("PRAGMA foreign_keys=ON")
        version = self.db.execute("PRAGMA user_version").fetchone()[0]
        if version > SCHEMA_VERSION:
            # Close first. Windows keeps the file until this connection goes.
            self.db.close()
            raise RuntimeError("Database is newer than this application; do not downgrade in place")
        create_schema(self.db)
        migrate(self.db, version)
        self.seed()

    def paused_sources(self) -> list[str]:
        with self.lock:
            return [
                str(row[0])
                for row in self.db.execute(
                    "SELECT source FROM source_control WHERE paused!=0 ORDER BY source"
                )
            ]

    def controls(self) -> dict[str, object]:
        """Queue pause plus the sources paused by blocking errors.

        `source_paused` stays as the YouTube flag so clients from before per-source pausing
        keep reading it.
        """
        with self.lock:
            row = self.db.execute(
                "SELECT paused, pace_until FROM queue_control WHERE id=1"
            ).fetchone()
            sources = self.paused_sources()
        return {
            "paused": bool(row["paused"]),
            "source_paused": "youtube" in sources,
            "paused_sources": sources,
            # The names to show for them and for the catalog rows, so the browser does not keep a
            # table of its own. A queued card names its first catalog row before anything else
            # has loaded, and read "Youtube" without this.
            "source_labels": {
                source: source_label(source) for source in (*CATALOG_ORDER, *sources)
            },
            # Unix time the pause between groups ends. 0 means the queue is not waiting.
            "pace_until": float(row["pace_until"]),
        }

    def pace(self) -> tuple[int, float]:
        """Tracks started since the last pause, and the unix time that pause ends."""
        with self.lock:
            row = self.db.execute(
                "SELECT pace_started, pace_until FROM queue_control WHERE id=1"
            ).fetchone()
        return int(row["pace_started"]), float(row["pace_until"])

    def set_pace(self, started: int, until: float, *, announce: bool) -> None:
        """Store the pause between groups. `announce` publishes it on the queue stream."""
        with self.lock:
            self.db.execute("BEGIN IMMEDIATE")
            try:
                self.db.execute(
                    "UPDATE queue_control SET pace_started=?, pace_until=? WHERE id=1",
                    (started, until),
                )
                if announce:
                    self._event("queue.updated", self.controls())
                self.db.commit()
            except Exception:
                self.db.rollback()
                raise

    def save_library_status(self, payload: dict[str, object]) -> None:
        with self.lock:
            self.db.execute("BEGIN IMMEDIATE")
            try:
                self.db.execute(
                    "INSERT OR REPLACE INTO library_state VALUES (1,?)", (json.dumps(payload),)
                )
                self._event("library.updated", payload)
                self.db.commit()
            except Exception:
                self.db.rollback()
                raise

    def seed(self) -> None:
        with self.lock:
            existing = {row["key"] for row in self.db.execute("SELECT key FROM settings")}
            values = Settings().model_dump()
            seeds: list[tuple[str, str, str, int]] = []
            # Environment values only seed missing keys, so restarts cannot overwrite UI choices.
            for key, default in values.items():
                if key in existing:
                    continue
                env = f"MUSIMO_{key.upper()}"
                raw = os.environ.get(env)
                if (
                    raw is not None
                    and not raw.strip()
                    and (isinstance(default, list) or key == "search_catalog")
                ):
                    # Compose passes an unset list, or an unset search catalog, as "".
                    # That is no choice, so nothing is locked.
                    raw = None
                values[key] = default if raw is None else seeded(default, raw)
                seeds.append(
                    (
                        key,
                        json.dumps(values[key]),
                        "default" if raw is None else env,
                        int(raw is not None),
                    )
                )
            if "deezer_arl" not in existing:
                # The account cookie can start from the environment. The app moves it into its
                # file at startup and empties this row, and Settings can replace it later.
                cookie = clean_arl(os.environ.get("MUSIMO_DEEZER_ARL", ""))
                seeds.append(("deezer_arl", json.dumps(cookie), "default", 0))
            if "spotify_client_id" not in existing and "spotify_client_secret" not in existing:
                # Both seed together, then startup moves them into the app file and empties
                # the rows. One without the other is refused so a secret is not stored alone.
                client_id = clean_spotify_token(os.environ.get("MUSIMO_SPOTIFY_CLIENT_ID", ""))
                client_secret = clean_spotify_token(
                    os.environ.get("MUSIMO_SPOTIFY_CLIENT_SECRET", "")
                )
                if bool(client_id) != bool(client_secret):
                    raise ValueError(
                        "Set both MUSIMO_SPOTIFY_CLIENT_ID and MUSIMO_SPOTIFY_CLIENT_SECRET, "
                        "or neither."
                    )
                seeds.append(("spotify_client_id", json.dumps(client_id), "default", 0))
                seeds.append(("spotify_client_secret", json.dumps(client_secret), "default", 0))
            # The old SoundCloud switch becomes a row in the order, once, when the order first
            # appears. Taking it off the list later stays off.
            if "source_order" not in existing and not os.environ.get("MUSIMO_SOURCE_ORDER"):
                raw_fallback = os.environ.get("MUSIMO_SOUNDCLOUD_FALLBACK")
                fallback = (
                    raw_fallback is not None and seeded(default=False, raw=raw_fallback) is True
                )
                if "soundcloud_fallback" in existing:
                    row = self.db.execute(
                        "SELECT value FROM settings WHERE key='soundcloud_fallback'"
                    ).fetchone()
                    fallback = json.loads(row["value"]) is True
                if fallback:
                    order = ["deezer", "youtube", "soundcloud"]
                    values["source_order"] = order
                    seeds = [
                        (
                            key,
                            json.dumps(order) if key == "source_order" else payload,
                            origin,
                            locked,
                        )
                        for key, payload, origin, locked in seeds
                    ]
            Settings.model_validate(values)
            self.db.execute("BEGIN IMMEDIATE")
            try:
                self.db.executemany("INSERT INTO settings VALUES (?,?,?,?)", seeds)
                self.db.commit()
            except Exception:
                self.db.rollback()
                raise

    def current(self) -> Settings:
        with self.lock:
            rows = self.db.execute("SELECT key,value FROM settings").fetchall()
        return Settings.model_validate(
            settings_only({row["key"]: json.loads(row["value"]) for row in rows})
        )

    def stored_secret(self, key: str) -> str:
        """A secret an older version kept in the settings table, or "" when the row is empty."""
        with self.lock:
            row = self.db.execute("SELECT value FROM settings WHERE key=?", (key,)).fetchone()
        if row is None:
            return ""
        value: object = json.loads(row["value"])
        return value.strip() if isinstance(value, str) else ""

    def clear_secret(self, key: str) -> None:
        with self.lock:
            self.db.execute("BEGIN IMMEDIATE")
            try:
                self.db.execute(
                    "UPDATE settings SET value=?,origin='default',locked=0 WHERE key=?",
                    (json.dumps(""), key),
                )
                self.db.commit()
            except Exception:
                self.db.rollback()
                raise

    def settings(self) -> dict[str, object]:
        with self.lock:
            rows = []
            for row in self.db.execute("SELECT * FROM settings ORDER BY key"):
                if row["key"] in RETIRED_KEYS:
                    continue
                value: object = json.loads(row["value"])
                # A secret row is empty after startup. Blank it here too, so a leftover
                # value cannot leave through a settings event.
                if row["key"] in SECRET_KEYS:
                    value = ""
                rows.append(
                    (
                        row["key"],
                        {"value": value, "origin": row["origin"], "locked": bool(row["locked"])},
                    )
                )
            return dict(rows)

    def _event(self, kind: str, payload: object) -> int:
        cur = self.db.execute(
            "INSERT INTO job_events (kind,payload) VALUES (?,?)", (kind, json.dumps(payload))
        )
        event_id = int(cur.lastrowid or 0)
        self.db.execute("DELETE FROM job_events WHERE id <= ?", (event_id - RETAIN_EVENTS,))
        return event_id

    def _listener(self) -> str:
        return bound_listener()

    def _has_listeners(self) -> bool:
        """True once any name exists. The caller holds the store lock."""
        return self.db.execute("SELECT 1 FROM listeners LIMIT 1").fetchone() is not None

    def has_listeners(self) -> bool:
        with self.lock:
            return self._has_listeners()

    def listener_exists(self, listener_id: str) -> bool:
        with self.lock:
            return (
                self.db.execute("SELECT 1 FROM listeners WHERE id=?", (listener_id,)).fetchone()
                is not None
            )

    def list_listeners(self) -> list[dict[str, str]]:
        with self.lock:
            return [
                {"id": str(row["id"]), "name": str(row["name"])}
                for row in self.db.execute("SELECT id, name FROM listeners ORDER BY created, rowid")
            ]

    def import_target(self, listener: str | None) -> str:
        """The name an import writes. The caller holds the store lock and a transaction.

        No names: the unclaimed pool, so the first later create still adopts the import.
        One name: that name. Several, and none was given: refuse.
        """
        rows = self.db.execute(
            "SELECT id, name, name_key FROM listeners ORDER BY created"
        ).fetchall()
        if listener:
            folded = listener.casefold()
            for row in rows:
                if row["id"] == listener or str(row["name_key"]) == folded:
                    return str(row["id"])
            raise ValueError("No listener by that name")
        if not rows:
            return UNCLAIMED
        if len(rows) == 1:
            return str(rows[0]["id"])
        raise ValueError("Name the listener to import into")

    def create_listener(self, name: str) -> dict[str, str]:
        """Save a name. The first one takes today's listener data. A later one starts empty."""
        cleaned = clean_name(name)
        key = cleaned.casefold()
        with self.lock:
            self.db.execute("BEGIN IMMEDIATE")
            try:
                count = int(self.db.execute("SELECT count(*) FROM listeners").fetchone()[0])
                listener_id = new_listener_id()
                try:
                    self.db.execute(
                        "INSERT INTO listeners (id, name, name_key, created) "
                        "VALUES (?,?,?,strftime('%Y-%m-%dT%H:%M:%fZ','now'))",
                        (listener_id, cleaned, key),
                    )
                except sqlite3.IntegrityError as exc:
                    raise ListenerNameError("That name is already in use.", 409) from exc
                if count == 0:
                    self._adopt_unclaimed(listener_id)
                else:
                    self._start_empty(listener_id)
                self.db.commit()
                return {"id": listener_id, "name": cleaned}
            except Exception:
                self.db.rollback()
                raise

    def _adopt_unclaimed(self, listener_id: str) -> None:
        """Move the pool onto this name. Not a second copy. The caller holds the transaction."""
        self.db.execute("UPDATE playlists SET listener_id=? WHERE listener_id=''", (listener_id,))
        self.db.execute(
            "UPDATE linked_playlists SET listener_id=? WHERE listener_id=''", (listener_id,)
        )
        self.db.execute(
            "UPDATE artist_favourites SET listener_id=? WHERE listener_id=''", (listener_id,)
        )
        self.db.execute("UPDATE play_queue SET listener_id=? WHERE listener_id=''", (listener_id,))
        self.db.execute(
            "UPDATE play_queue_songs SET listener_id=? WHERE listener_id=''", (listener_id,)
        )
        self.db.execute("INSERT OR IGNORE INTO play_queue (listener_id) VALUES (?)", (listener_id,))
        self.db.execute(
            """
            INSERT INTO listener_plays (listener_id, song_id, play_count, last_played)
            SELECT ?, song_id, play_count, last_played FROM library_files
            WHERE play_count > 0 OR last_played IS NOT NULL
            """,
            (listener_id,),
        )
        self.db.execute(
            "UPDATE bot_memory SET profile=? WHERE profile=?", (listener_id, SHOWN_PROFILE)
        )
        self.db.execute(
            "UPDATE bot_proposals SET listener_id=? WHERE listener_id=''", (listener_id,)
        )
        self.db.execute(
            "UPDATE bot_receipts SET listener_id=? WHERE listener_id=''", (listener_id,)
        )

    def _start_empty(self, listener_id: str) -> None:
        """A later name: an empty queue, an empty Liked, and empty bot memory."""
        now = self._timestamp()
        self.db.execute("INSERT INTO play_queue (listener_id) VALUES (?)", (listener_id,))
        cur = self.db.execute(
            "INSERT INTO playlists (name, public, created, changed, listener_id) "
            "VALUES ('Liked', 0, ?, ?, ?)",
            (now, now, listener_id),
        )
        playlist_id = int(cur.lastrowid or 0)
        self.db.execute(
            "INSERT INTO linked_playlists (listener_id, key, playlist_id) VALUES (?,?,?)",
            (listener_id, "liked", f"pl-{playlist_id}"),
        )
        self.db.execute(
            "INSERT INTO bot_memory (profile, revision, generations, acked, changed) "
            "VALUES (?, 0, '[]', '[]', ?)",
            (listener_id, now),
        )

    def shown_profile(self) -> str:
        """The bot memory key. `default` until a name is bound, then that name's id."""
        with self.lock:
            return self._profile()

    def _profile(self) -> str:
        who = self._listener()
        if who and self._has_listeners():
            return who
        return SHOWN_PROFILE

    def plays_for(self, listener_id: str) -> dict[str, tuple[int, str | None]]:
        with self.lock:
            rows = self.db.execute(
                "SELECT song_id, play_count, last_played FROM listener_plays WHERE listener_id=?",
                (listener_id,),
            ).fetchall()
        return {str(row[0]): (int(row[1]), str(row[2]) if row[2] else None) for row in rows}

    def play_of(self, listener_id: str, song_id: str) -> tuple[int, str | None]:
        with self.lock:
            row = self.db.execute(
                "SELECT play_count, last_played FROM listener_plays "
                "WHERE listener_id=? AND song_id=?",
                (listener_id, song_id),
            ).fetchone()
        if row is None:
            return 0, None
        return int(row[0]), str(row[1]) if row[1] else None

    def artist_favourites_for(self, listener_id: str) -> dict[str, str]:
        with self.lock:
            return {
                str(row[0]): str(row[1])
                for row in self.db.execute(
                    "SELECT artist_id, starred_at FROM artist_favourites WHERE listener_id=?",
                    (listener_id,),
                )
            }

    def linked_playlist(self, key: str) -> str | None:
        with self.lock:
            row = self.db.execute(
                "SELECT playlist_id FROM linked_playlists WHERE listener_id=? AND key=?",
                (self._listener(), key),
            ).fetchone()
            return str(row[0]) if row else None

    def set_linked_playlist(self, key: str, playlist_id: str) -> None:
        with self.lock:
            self.db.execute("BEGIN IMMEDIATE")
            try:
                who = self._listener()
                self.db.execute(
                    """
                    INSERT INTO linked_playlists (listener_id, key, playlist_id) VALUES (?,?,?)
                    ON CONFLICT(listener_id, key) DO UPDATE SET playlist_id=excluded.playlist_id
                    """,
                    (who, key, playlist_id),
                )
                self.db.commit()
            except Exception:
                self.db.rollback()
                raise

    def clear_linked_playlist(self, key: str) -> None:
        with self.lock:
            self.db.execute(
                "DELETE FROM linked_playlists WHERE listener_id=? AND key=?",
                (self._listener(), key),
            )

    def waveform(self, song_id: str, fingerprint: str) -> bytes | None:
        """Cached peaks, only while the fingerprint (file size and time) is still the file's."""
        with self.lock:
            row = self.db.execute(
                "SELECT peaks FROM waveforms WHERE song_id=? AND fingerprint=?",
                (song_id, fingerprint),
            ).fetchone()
            return bytes(row[0]) if row else None

    def save_waveform(self, song_id: str, fingerprint: str, peaks: bytes) -> None:
        # One row per song, so a changed file replaces its old peaks instead of adding to them.
        with self.lock:
            self.db.execute("BEGIN IMMEDIATE")
            try:
                self.db.execute(
                    """
                    INSERT INTO waveforms VALUES (?, ?, ?)
                    ON CONFLICT(song_id) DO UPDATE SET
                        fingerprint=excluded.fingerprint, peaks=excluded.peaks
                    """,
                    (song_id, fingerprint, peaks),
                )
                self.db.commit()
            except Exception:
                self.db.rollback()
                raise

    def update(self, changes: dict[str, object]) -> dict[str, object]:
        with self.lock:
            self.db.execute("BEGIN IMMEDIATE")
            try:
                current = {
                    r["key"]: json.loads(r["value"])
                    for r in self.db.execute("SELECT * FROM settings")
                }
                Settings.model_validate(settings_only(current | changes))
                for key, value in changes.items():
                    if key in SECRET_KEYS or key in RETIRED_KEYS:
                        raise ValueError(f"{key} is not a setting")
                    row = self.db.execute(
                        "SELECT locked FROM settings WHERE key=?", (key,)
                    ).fetchone()
                    if row is None or row["locked"]:
                        raise LockedSetting(f"{key} is locked by its bootstrap environment")
                    self.db.execute(
                        "UPDATE settings SET value=?,origin='database' WHERE key=?",
                        (json.dumps(value), key),
                    )
                result = self.settings()
                if changes:
                    self._event("settings.updated", result)
                self.db.commit()
                return result
            except Exception:
                self.db.rollback()
                raise

    def announce_settings(self) -> None:
        """Tell listeners the settings changed. Secrets are blank in the payload."""
        with self.lock:
            self.db.execute("BEGIN IMMEDIATE")
            try:
                self._event("settings.updated", self.settings())
                self.db.commit()
            except Exception:
                self.db.rollback()
                raise

    def snapshot(self) -> dict[str, object]:
        # Keep cursor and state in one critical section: a new subscriber must not miss a write.
        with self.lock:
            jobs = [
                json.loads(row[0])
                for row in self.db.execute(
                    "SELECT json_remove(payload,'$.meta.lyrics','$.meta.synced_lyrics') FROM jobs "
                    f"WHERE id IN ({VISIBLE_ID_SQL}) ORDER BY created_at DESC"
                )
            ]
            return {
                "settings": self.settings(),
                "jobs": jobs,
                "summary": self.job_summary(),
                "cursor": self.bounds()[1],
                "controls": self.controls(),
            }

    def job_summary(self) -> dict[str, object]:
        with self.lock:
            rows = self.db.execute(
                "SELECT json_extract(payload,'$.stage') stage,"
                "json_extract(payload,'$.error_code') error_code,"
                "json_extract(payload,'$.error') error,"
                "json_extract(payload,'$.error_hint') error_hint,"
                "json_extract(payload,'$.error_fix') error_fix,"
                "count(*) amount FROM jobs INDEXED BY jobs_summary "
                "WHERE coalesce(json_extract(payload,'$.hidden'),0)=0 "
                "GROUP BY stage,error_code,error,error_hint,error_fix ORDER BY amount DESC"
            ).fetchall()
        active = sum(
            int(row["amount"])
            for row in rows
            if row["stage"] not in {"done", "failed", "cancelled"}
        )
        failures = [
            {
                "code": str(row["error_code"] or ""),
                "message": str(row["error"] or ""),
                "count": int(row["amount"]),
                "hint": str(row["error_hint"] or ""),
                "fix": str(row["error_fix"] or ""),
            }
            for row in rows
            if row["stage"] == "failed"
        ]
        return {
            "active": active,
            "failed": sum(int(row["amount"]) for row in rows if row["stage"] == "failed"),
            "failure_reasons": failures,
        }

    def bounds(self) -> tuple[int, int]:
        with self.lock:
            row = self.db.execute(
                "SELECT coalesce(min(id),0),coalesce(max(id),0) FROM job_events"
            ).fetchone()
            return int(row[0]), int(row[1])

    def events(self, after: int, limit: int = 500) -> list[dict[str, object]]:
        with self.lock:
            return [
                {
                    "id": r["id"],
                    "kind": r["kind"],
                    "payload": json.loads(r["payload"]),
                    "created_at": r["created_at"],
                }
                for r in self.db.execute(
                    "SELECT * FROM job_events WHERE id>? ORDER BY id LIMIT ?", (after, limit)
                )
            ]

    def source_health(self) -> list[dict[str, object]]:
        with self.lock:
            return [dict(r) for r in self.db.execute("SELECT * FROM sources_health")]

    def activity(self) -> dict[str, object]:
        with self.lock:
            cutoff = self.db.execute(
                "SELECT cleared_through FROM activity_state WHERE id=1"
            ).fetchone()[0]
            rows = self.db.execute(
                "SELECT * FROM job_events WHERE id>? AND kind!='activity.cleared' "
                "ORDER BY id DESC LIMIT 100",
                (cutoff,),
            ).fetchall()
            count = self.db.execute(
                "SELECT count(*) FROM job_events WHERE id>? AND kind!='activity.cleared'", (cutoff,)
            ).fetchone()[0]
            return {
                "events": [
                    {
                        "id": row["id"],
                        "kind": row["kind"],
                        "created_at": row["created_at"],
                        "payload": json.loads(row["payload"]),
                    }
                    for row in rows
                ],
                "count": count,
                "cursor": self.bounds()[1],
            }

    def clear_activity(self, through: int) -> dict[str, object]:
        # Keep replay events intact for connected tabs. A durable cutoff clears only the feed
        # the user saw; events arriving after their snapshot remain visible.
        with self.lock:
            self.db.execute("BEGIN IMMEDIATE")
            try:
                cutoff = min(through, self.bounds()[1])
                self.db.execute(
                    "UPDATE activity_state SET cleared_through=max(cleared_through,?) WHERE id=1",
                    (cutoff,),
                )
                self._event("activity.cleared", {"through": cutoff})
                self.db.commit()
                return self.activity()
            except Exception:
                self.db.rollback()
                raise

    def record_probe(
        self, status: str, latency: float, detail: str, source: str = "deezer"
    ) -> dict[str, object]:
        with self.lock:
            self.db.execute("BEGIN IMMEDIATE")
            try:
                self.db.execute(
                    """
                    INSERT INTO sources_health VALUES
                    (?,?,?,?,strftime('%Y-%m-%dT%H:%M:%fZ','now'))
                    ON CONFLICT(source) DO UPDATE SET status=excluded.status,
                    latency_ms=excluded.latency_ms,detail=excluded.detail,checked_at=excluded.checked_at
                """,
                    (source, status, latency, detail),
                )
                result = next(row for row in self.source_health() if row["source"] == source)
                self._event("source.updated", result)
                self.db.commit()
                return result
            except Exception:
                self.db.rollback()
                raise

    def _timestamp(self) -> str:
        return str(self.db.execute("SELECT strftime('%Y-%m-%dT%H:%M:%fZ','now')").fetchone()[0])

    def library_revision(self) -> int:
        with self.lock:
            row = self.db.execute("SELECT value FROM library_revision WHERE id=1").fetchone()
            return int(row[0])

    def folder_covers(self) -> dict[str, tuple[str, int, int]]:
        with self.lock:
            rows = self.db.execute(
                "SELECT folder, path, size, mtime_ns FROM library_covers"
            ).fetchall()
        return {str(row[0]): (str(row[1]), int(row[2]), int(row[3])) for row in rows}

    def folder_cover(self, folder: str) -> tuple[str, int, int] | None:
        with self.lock:
            row = self.db.execute(
                "SELECT path, size, mtime_ns FROM library_covers WHERE folder=?",
                (folder,),
            ).fetchone()
        if row is None:
            return None
        return (str(row[0]), int(row[1]), int(row[2]))

    def apply_folder_covers(
        self,
        updates: list[tuple[str, str, int, int]],
        drops: list[str],
        baseline: dict[str, tuple[str, int, int]] | None = None,
    ) -> None:
        """Write cover rows that changed, and forget folders that no longer have one.

        `baseline` is the snapshot the caller diffed against. A row written since then,
        such as a download landing while a scan walks, is left alone. An empty change
        does not bump the library revision, so an unchanged scan leaves the browse cache.
        """
        if not updates and not drops:
            return
        with self.lock:
            self.db.execute("BEGIN IMMEDIATE")
            try:
                changed = False
                for folder in drops:
                    row = self.db.execute(
                        "SELECT path, size, mtime_ns FROM library_covers WHERE folder=?",
                        (folder,),
                    ).fetchone()
                    if row is None:
                        continue
                    current = (str(row[0]), int(row[1]), int(row[2]))
                    if baseline is not None and baseline.get(folder) != current:
                        continue
                    self.db.execute("DELETE FROM library_covers WHERE folder=?", (folder,))
                    changed = True
                for folder, path, size, mtime_ns in updates:
                    new = (path, size, mtime_ns)
                    row = self.db.execute(
                        "SELECT path, size, mtime_ns FROM library_covers WHERE folder=?",
                        (folder,),
                    ).fetchone()
                    stored = None if row is None else (str(row[0]), int(row[1]), int(row[2]))
                    if stored == new:
                        continue
                    if (
                        baseline is not None
                        and stored is not None
                        and baseline.get(folder) != stored
                    ):
                        continue
                    self.db.execute(
                        """
                        INSERT INTO library_covers(folder, path, size, mtime_ns)
                        VALUES (?,?,?,?)
                        ON CONFLICT(folder) DO UPDATE SET
                            path=excluded.path, size=excluded.size, mtime_ns=excluded.mtime_ns
                        """,
                        (folder, path, size, mtime_ns),
                    )
                    changed = True
                if changed:
                    note_library_change(self.db)
                self.db.commit()
            except Exception:
                self.db.rollback()
                raise

    def delete_covers_under(self, folder: str) -> None:
        child = folder + os.sep
        with self.lock:
            self.db.execute("BEGIN IMMEDIATE")
            try:
                cursor = self.db.execute(
                    "DELETE FROM library_covers WHERE folder=? OR substr(folder, 1, ?)=?",
                    (folder, len(child), child),
                )
                if cursor.rowcount:
                    note_library_change(self.db)
                self.db.commit()
            except Exception:
                self.db.rollback()
                raise

    def bump_library_revision(self) -> int:
        with self.lock:
            self.db.execute("BEGIN IMMEDIATE")
            try:
                note_library_change(self.db)
                value = int(
                    self.db.execute("SELECT value FROM library_revision WHERE id=1").fetchone()[0]
                )
                self.db.commit()
                return value
            except Exception:
                self.db.rollback()
                raise

    def _playlist(self, playlist_id: int) -> dict[str, object] | None:
        row = self.db.execute(
            "SELECT * FROM playlists WHERE id=? AND listener_id=?",
            (playlist_id, self._listener()),
        ).fetchone()
        if row is None:
            return None
        songs = [
            str(item[0])
            for item in self.db.execute(
                "SELECT song_id FROM playlist_songs WHERE playlist_id=? ORDER BY position",
                (playlist_id,),
            )
        ]
        return {
            "id": int(row["id"]),
            "name": str(row["name"]),
            "public": bool(row["public"]),
            "created": str(row["created"]),
            "changed": str(row["changed"]),
            "song_ids": songs,
        }

    def create_playlist(self, name: str, song_ids: list[str]) -> dict[str, object]:
        with self.lock:
            self.db.execute("BEGIN IMMEDIATE")
            try:
                now = self._timestamp()
                cur = self.db.execute(
                    "INSERT INTO playlists (name, public, created, changed, listener_id) "
                    "VALUES (?,?,?,?,?)",
                    (name, 0, now, now, self._listener()),
                )
                playlist_id = int(cur.lastrowid or 0)
                self.db.executemany(
                    "INSERT INTO playlist_songs VALUES (?,?,?)",
                    [(playlist_id, index, song_id) for index, song_id in enumerate(song_ids)],
                )
                result = self._playlist(playlist_id)
                self.db.commit()
            except Exception:
                self.db.rollback()
                raise
        if result is None:
            raise RuntimeError("Playlist insert did not return a row")
        return result

    def playlist(self, playlist_id: int) -> dict[str, object] | None:
        with self.lock:
            return self._playlist(playlist_id)

    def list_playlists(self) -> list[dict[str, object]]:
        with self.lock:
            rows = self.db.execute(
                """
                SELECT p.id, p.name, p.public, p.created, p.changed,
                    count(s.song_id) AS song_count,
                    coalesce(sum(f.duration), 0) AS duration
                FROM playlists p
                LEFT JOIN playlist_songs s ON s.playlist_id=p.id
                LEFT JOIN library_files f ON f.song_id=s.song_id AND s.song_id!=''
                WHERE p.listener_id=?
                GROUP BY p.id
                ORDER BY p.id
                """,
                (self._listener(),),
            ).fetchall()
        return [
            {
                "id": int(row["id"]),
                "name": str(row["name"]),
                "public": bool(row["public"]),
                "created": str(row["created"]),
                "changed": str(row["changed"]),
                "song_count": int(row["song_count"]),
                "duration": float(row["duration"]),
            }
            for row in rows
        ]

    def rename_playlist(self, playlist_id: int, name: str) -> dict[str, object] | None:
        with self.lock:
            self.db.execute("BEGIN IMMEDIATE")
            try:
                if self._playlist(playlist_id) is None:
                    self.db.rollback()
                    return None
                self.db.execute(
                    "UPDATE playlists SET name=?, changed=? WHERE id=?",
                    (name, self._timestamp(), playlist_id),
                )
                result = self._playlist(playlist_id)
                self.db.commit()
                return result
            except Exception:
                self.db.rollback()
                raise

    def add_playlist_song(self, playlist_id: int, song_id: str) -> dict[str, object] | None:
        with self.lock:
            self.db.execute("BEGIN IMMEDIATE")
            try:
                if self._playlist(playlist_id) is None:
                    self.db.rollback()
                    return None
                position = int(
                    self.db.execute(
                        "SELECT count(*) FROM playlist_songs WHERE playlist_id=?",
                        (playlist_id,),
                    ).fetchone()[0]
                )
                self.db.execute(
                    "INSERT INTO playlist_songs VALUES (?,?,?)",
                    (playlist_id, position, song_id),
                )
                self.db.execute(
                    "UPDATE playlists SET changed=? WHERE id=?",
                    (self._timestamp(), playlist_id),
                )
                result = self._playlist(playlist_id)
                self.db.commit()
                return result
            except Exception:
                self.db.rollback()
                raise

    def remove_playlist_song(self, playlist_id: int, index: int) -> dict[str, object] | None:
        """Remove the song at a dense index and pack the positions that follow it."""
        with self.lock:
            self.db.execute("BEGIN IMMEDIATE")
            try:
                songs = [
                    str(row[0])
                    for row in self.db.execute(
                        "SELECT song_id FROM playlist_songs WHERE playlist_id=? ORDER BY position",
                        (playlist_id,),
                    )
                ]
                if self._playlist(playlist_id) is None or index < 0 or index >= len(songs):
                    self.db.rollback()
                    return None
                del songs[index]
                self.db.execute("DELETE FROM playlist_songs WHERE playlist_id=?", (playlist_id,))
                self.db.executemany(
                    "INSERT INTO playlist_songs VALUES (?,?,?)",
                    [(playlist_id, position, song_id) for position, song_id in enumerate(songs)],
                )
                self.db.execute(
                    "UPDATE playlists SET changed=? WHERE id=?",
                    (self._timestamp(), playlist_id),
                )
                result = self._playlist(playlist_id)
                self.db.commit()
                return result
            except Exception:
                self.db.rollback()
                raise

    def delete_playlist(self, playlist_id: int) -> bool:
        with self.lock:
            self.db.execute("BEGIN IMMEDIATE")
            try:
                cur = self.db.execute(
                    "DELETE FROM playlists WHERE id=? AND listener_id=?",
                    (playlist_id, self._listener()),
                )
                self.db.commit()
                return cur.rowcount > 0
            except Exception:
                self.db.rollback()
                raise

    def set_artist_favourite(self, artist_id: str, favourite: bool) -> str | None:
        """Star an artist, or clear the star. A second star keeps the original time."""
        with self.lock:
            self.db.execute("BEGIN IMMEDIATE")
            try:
                who = self._listener()
                if favourite:
                    self.db.execute(
                        """
                        INSERT INTO artist_favourites (listener_id, artist_id, starred_at)
                        VALUES (?,?,?)
                        ON CONFLICT(listener_id, artist_id) DO NOTHING
                        """,
                        (who, artist_id, self._timestamp()),
                    )
                    row = self.db.execute(
                        "SELECT starred_at FROM artist_favourites "
                        "WHERE listener_id=? AND artist_id=?",
                        (who, artist_id),
                    ).fetchone()
                    starred = str(row[0]) if row else None
                else:
                    self.db.execute(
                        "DELETE FROM artist_favourites WHERE listener_id=? AND artist_id=?",
                        (who, artist_id),
                    )
                    starred = None
                self.db.commit()
                return starred
            except Exception:
                self.db.rollback()
                raise

    def artist_favourites(self) -> dict[str, str]:
        return self.artist_favourites_for(self._listener())

    def record_play(self, song_id: str) -> bool:
        """Add one play. last_played only moves forward.

        Once any name exists the count is that name's, and the file columns are left as they
        were. An account listen never reaches here.
        """
        with self.lock:
            self.db.execute("BEGIN IMMEDIATE")
            try:
                now = self._timestamp()
                if self._has_listeners():
                    who = self._listener()
                    if not who:
                        self.db.rollback()
                        return False
                    exists = self.db.execute(
                        "SELECT 1 FROM library_files WHERE song_id=?", (song_id,)
                    ).fetchone()
                    if exists is None:
                        self.db.rollback()
                        return False
                    self.db.execute(
                        """
                        INSERT INTO listener_plays (listener_id, song_id, play_count, last_played)
                        VALUES (?, ?, 1, ?)
                        ON CONFLICT(listener_id, song_id) DO UPDATE SET
                            play_count = listener_plays.play_count + 1,
                            last_played = CASE
                                WHEN listener_plays.last_played IS NULL
                                  OR listener_plays.last_played < excluded.last_played
                                THEN excluded.last_played
                                ELSE listener_plays.last_played
                            END
                        """,
                        (who, song_id, now),
                    )
                    self.db.commit()
                    return True
                cur = self.db.execute(
                    """
                    UPDATE library_files
                    SET play_count=play_count+1,
                        last_played=CASE
                            WHEN last_played IS NULL OR last_played < ? THEN ?
                            ELSE last_played
                        END
                    WHERE song_id=?
                    """,
                    (now, now, song_id),
                )
                self.db.commit()
                return cur.rowcount > 0
            except Exception:
                self.db.rollback()
                raise

    def begin_queue_writer(self) -> int:
        """A new browser writer invalidates delayed saves from a previous writer of this name."""
        with self.lock, self.db:
            who = self._listener()
            self.db.execute("INSERT OR IGNORE INTO play_queue (listener_id) VALUES (?)", (who,))
            row = self.db.execute(
                "UPDATE play_queue SET writer_epoch=writer_epoch+1, write_sequence=0 "
                "WHERE listener_id=? RETURNING writer_epoch",
                (who,),
            ).fetchone()
            return int(row[0])

    def write_play_queue(
        self,
        song_ids: list[str],
        current: str,
        position_ms: int,
        epoch: int | None = None,
        sequence: int | None = None,
    ) -> bool:
        with self.lock:
            self.db.execute("BEGIN IMMEDIATE")
            try:
                who = self._listener()
                self.db.execute("INSERT OR IGNORE INTO play_queue (listener_id) VALUES (?)", (who,))
                if epoch is not None:
                    changed = self.db.execute(
                        "UPDATE play_queue SET write_sequence=? WHERE listener_id=? "
                        "AND writer_epoch=? AND write_sequence<?",
                        (sequence, who, epoch, sequence),
                    ).rowcount
                    if not changed:
                        self.db.rollback()
                        return False
                else:
                    # Older clients/imports still work, but invalidate outstanding tokened saves.
                    self.db.execute(
                        "UPDATE play_queue SET writer_epoch=writer_epoch+1, "
                        "write_sequence=0 WHERE listener_id=?",
                        (who,),
                    )
                self.db.execute("DELETE FROM play_queue_songs WHERE listener_id=?", (who,))
                self.db.executemany(
                    "INSERT INTO play_queue_songs (listener_id, position, song_id) VALUES (?,?,?)",
                    [(who, index, song_id) for index, song_id in enumerate(song_ids)],
                )
                self.db.execute(
                    "UPDATE play_queue SET current_id=?, position_ms=?, changed=? "
                    "WHERE listener_id=?",
                    (current, position_ms, self._timestamp(), who),
                )
                self.db.commit()
                return True
            except Exception:
                self.db.rollback()
                raise

    def read_play_queue(self) -> dict[str, object]:
        """The saved queue, without songs the index no longer has.

        A missing current song is cleared. The cleaned queue is written back.
        """
        with self.lock:
            self.db.execute("BEGIN IMMEDIATE")
            try:
                who = self._listener()
                rows = self.db.execute(
                    "SELECT song_id FROM play_queue_songs WHERE listener_id=? ORDER BY position",
                    (who,),
                ).fetchall()
                header = self.db.execute(
                    "SELECT current_id, position_ms, changed FROM play_queue WHERE listener_id=?",
                    (who,),
                ).fetchone()
                if header is None:
                    self.db.rollback()
                    return {"current": "", "position": 0, "changed": "", "song_ids": []}
                song_ids = [str(row[0]) for row in rows]
                if song_ids:
                    present = {
                        str(row[0])
                        for row in self.db.execute(
                            "SELECT song_id FROM library_files "
                            "WHERE song_id IN (SELECT value FROM json_each(?)) AND song_id!=''",
                            (json.dumps(song_ids),),
                        )
                    }
                    present.update(
                        str(row[0])
                        for row in self.db.execute(
                            "SELECT song_id FROM account_tracks "
                            "WHERE song_id IN (SELECT value FROM json_each(?))",
                            (json.dumps(song_ids),),
                        )
                    )
                else:
                    present = set()
                kept = [song_id for song_id in song_ids if song_id in present]
                current = str(header["current_id"])
                position = int(header["position_ms"])
                if current not in kept:
                    current = ""
                    position = 0
                if kept != song_ids or current != str(header["current_id"]):
                    self.db.execute("DELETE FROM play_queue_songs WHERE listener_id=?", (who,))
                    self.db.executemany(
                        "INSERT INTO play_queue_songs (listener_id, position, song_id) "
                        "VALUES (?,?,?)",
                        [(who, index, song_id) for index, song_id in enumerate(kept)],
                    )
                    self.db.execute(
                        "UPDATE play_queue SET current_id=?, position_ms=? WHERE listener_id=?",
                        (current, position, who),
                    )
                changed = str(header["changed"])
                self.db.commit()
                return {
                    "current": current,
                    "position": position,
                    "changed": changed,
                    "song_ids": kept,
                }
            except Exception:
                self.db.rollback()
                raise

    def close(self) -> None:
        with self.lock:
            self.db.close()

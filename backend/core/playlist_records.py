"""Playlist, linked-playlist and play-queue records: the Store methods that keep them."""

import json
import sqlite3
import threading
from typing import TYPE_CHECKING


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


class PlaylistRecords:
    """Mixin for Store. It reads the connection, lock and name helpers Store provides."""

    if TYPE_CHECKING:
        # Declared for mypy only. Store defines them. A runtime stub here could shadow them.
        lock: threading.RLock
        db: sqlite3.Connection

        def _listener(self) -> str: ...
        def _timestamp(self) -> str: ...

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

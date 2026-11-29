"""Proposal, receipt and shown-memory records: the Store methods that keep bot suggestion state."""

import json
import secrets
import sqlite3
import threading
from typing import TYPE_CHECKING, Literal, NamedTuple

from backend.core.listener import ForeignListener

# Music bot proposals kept, newest first by last use, and revisions kept per proposal. They are
# suggestion state, not history: a dropped one is only a preview the client has to ask for again.
PROPOSAL_LIMIT = 20
REVISION_LIMIT = 20
# Commit receipts kept, newest first. They outlive their proposal, so a retry after the
# proposal was dropped still gets its first receipt instead of saving again.
RECEIPT_LIMIT = 200
# Recent shown-song memory: the last few presented library results, and the most ids a search
# reads from them. The same bound the browser kept in its tab before the server held it.
SHOWN_RESULTS = 3
SHOWN_IDS = 500
# Presentation keys remembered so a late duplicate is still recognised after its result has aged
# out of the last SHOWN_RESULTS. Opaque keys only, no songs.
SHOWN_ACKS = 50


class _Memory(NamedTuple):
    revision: int
    kept: list[dict[str, object]]
    acked: list[str]
    # The revision of the last forget. A result made against an earlier one is not recorded.
    forgotten: int


# What recording a presented result did: added it, found it already recorded, or refused it
# because the memory was forgotten after the result was made.
Recorded = Literal["recorded", "duplicate", "forgotten"]


def _shown_ids(kept: list[dict[str, object]]) -> list[str]:
    """The songs of the kept results as one list, newest first, each once, at most SHOWN_IDS."""
    ids: list[str] = []
    for entry in kept:
        found = entry["ids"]
        assert isinstance(found, list)
        ids += [str(sid) for sid in found]
    return list(dict.fromkeys(ids))[:SHOWN_IDS]


class ProposalGone(LookupError):
    """The proposal revision a commit was about to record is no longer stored."""


class ProposalRecords:
    """Mixin for Store. It reads the connection, lock and name helpers Store provides."""

    if TYPE_CHECKING:
        # Declared for mypy only. Store defines them. A runtime stub here could shadow them.
        lock: threading.RLock
        db: sqlite3.Connection

        def _listener(self) -> str: ...
        def _has_listeners(self) -> bool: ...
        def _profile(self) -> str: ...
        def _timestamp(self) -> str: ...

    def shown_memory(self) -> tuple[int, list[str]]:
        """The memory revision and the songs a library search reads: those of the last
        SHOWN_RESULTS presented results, newest first, each once, at most SHOWN_IDS."""
        revision, _, ids = self.shown_state()
        return revision, ids

    def shown_state(self) -> tuple[int, int, list[str]]:
        """The memory revision, how many presented results are kept and the songs they give,
        read together, for the forget control to say what it holds."""
        with self.lock:
            memory = self._memory_row()
        return memory.revision, len(memory.kept), _shown_ids(memory.kept)

    def record_shown(
        self, key: str, ids: list[str], built_at: int | None = None
    ) -> tuple[int, Recorded]:
        """Remember one presented library result, newest first. `key` names the presentation,
        so recording it again changes nothing, even after its result has aged out. `built_at`
        is the memory revision the result was made against: when the memory was forgotten
        after that, the result is not recorded, because the person asked to forget everything
        shown before that and this card was still on its way. The read, the change and the
        revision rise are one transaction, so overlapping writes each land whole and the list
        stays within its bounds. Returns the revision and what happened."""
        with self.lock:
            self.db.execute("BEGIN IMMEDIATE")
            try:
                memory = self._memory_row()
                if key in memory.acked:
                    self.db.rollback()
                    return memory.revision, "duplicate"
                if built_at is not None and memory.forgotten > built_at:
                    self.db.rollback()
                    return memory.revision, "forgotten"
                newest: dict[str, object] = {"key": key, "ids": ids[:SHOWN_IDS]}
                revision = self._save_memory(
                    memory._replace(
                        revision=memory.revision + 1,
                        kept=[newest, *memory.kept][:SHOWN_RESULTS],
                        acked=[key, *memory.acked][:SHOWN_ACKS],
                    )
                )
                self.db.commit()
                return revision, "recorded"
            except Exception:
                self.db.rollback()
                raise

    def forget_shown(self) -> int:
        """Empty the memory for every device. Only this row changes: play counts, likes,
        playlists and proposals are not touched. The revision rises even when there was
        nothing to forget, and is kept as the last forget, so a result still in flight that was
        made against an earlier revision is not recorded after it. The presentation keys stay,
        so a late duplicate cannot bring a forgotten result back."""
        with self.lock:
            self.db.execute("BEGIN IMMEDIATE")
            try:
                memory = self._memory_row()
                revision = memory.revision + 1
                self._save_memory(memory._replace(revision=revision, kept=[], forgotten=revision))
                self.db.commit()
                return revision
            except Exception:
                self.db.rollback()
                raise

    def _memory_row(self) -> "_Memory":
        row = self.db.execute(
            "SELECT revision, generations, acked, forgotten FROM bot_memory WHERE profile=?",
            (self._profile(),),
        ).fetchone()
        # A row someone deleted by hand reads as an empty memory and is written back on the next
        # change, so a manual reset cannot leave the routes failing.
        if row is None:
            return _Memory(0, [], [], 0)
        return _Memory(int(row[0]), json.loads(row[1]), json.loads(row[2]), int(row[3]))

    def _save_memory(self, memory: "_Memory") -> int:
        self.db.execute(
            "INSERT INTO bot_memory (profile, revision, generations, acked, forgotten, changed) "
            "VALUES (?,?,?,?,?,?) ON CONFLICT(profile) DO UPDATE SET revision=excluded.revision, "
            "generations=excluded.generations, acked=excluded.acked, "
            "forgotten=excluded.forgotten, changed=excluded.changed",
            (
                self._profile(),
                memory.revision,
                json.dumps(memory.kept),
                json.dumps(memory.acked),
                memory.forgotten,
                self._timestamp(),
            ),
        )
        return memory.revision

    def _touch(self) -> int:
        """The next use number. The newest PROPOSAL_LIMIT proposals by it are kept."""
        return int(
            self.db.execute("SELECT coalesce(max(touched), 0) + 1 FROM bot_proposals").fetchone()[0]
        )

    def save_proposal(
        self,
        proposal_id: str | None,
        base: int,
        row: dict[str, object],
        edit: dict[str, object] | None = None,
    ) -> tuple[str, int] | dict[str, object] | None:
        """Store revision 1 of a new proposal when `proposal_id` is None, otherwise the
        revision after `base`. None when `base` is no longer the latest, so two refinements of
        one revision cannot both land. Proposals and revisions past the limits go in the same
        transaction.

        `edit` is an edit's receipt (its operation id and body). It is written with the
        revision, so a retried edit finds it; when its operation id already has a receipt,
        nothing is written and that first receipt is returned instead."""
        with self.lock:
            self.db.execute("BEGIN IMMEDIATE")
            try:
                now = self._timestamp()
                revision = base + 1
                who = self._listener()
                if edit is not None:
                    found = self.db.execute(
                        "SELECT receipt, listener_id FROM bot_receipts WHERE operation_id=?",
                        (edit["operation_id"],),
                    ).fetchone()
                    if found is not None:
                        if self._foreign(str(found["listener_id"])):
                            self.db.rollback()
                            raise ForeignListener(str(edit["operation_id"]))
                        self.db.rollback()
                        first: dict[str, object] = json.loads(found[0])
                        return first
                if proposal_id is None:
                    proposal_id = "pr-" + secrets.token_hex(8)
                    self.db.execute(
                        "INSERT INTO bot_proposals (id, latest, touched, created, listener_id) "
                        "VALUES (?,?,?,?,?)",
                        (proposal_id, revision, self._touch(), now, who),
                    )
                elif not self.db.execute(
                    "UPDATE bot_proposals SET latest=?, touched=? "
                    "WHERE id=? AND latest=? AND listener_id=?",
                    (revision, self._touch(), proposal_id, base, who),
                ).rowcount:
                    self.db.rollback()
                    return None
                self.db.execute(
                    "INSERT INTO bot_proposal_revisions VALUES (?,?,?,?,?,?,?,?,?)",
                    (
                        proposal_id,
                        revision,
                        json.dumps(row["intent"]),
                        row["seed"],
                        json.dumps(row["ids"]),
                        json.dumps(row["snapshot"]),
                        json.dumps(row["checks"]),
                        json.dumps(row["totals"]),
                        now,
                    ),
                )
                if edit is not None:
                    receipt = edit | {"made": revision, "created": now}
                    self.db.execute(
                        "INSERT INTO bot_receipts "
                        "(operation_id, proposal_id, revision, target, receipt, listener_id) "
                        "VALUES (?,?,?,?,?,?)",
                        (
                            edit["operation_id"],
                            proposal_id,
                            base,
                            "edit",
                            json.dumps(receipt),
                            who,
                        ),
                    )
                    self._prune_receipts(who)
                self.db.execute(
                    "DELETE FROM bot_proposal_revisions WHERE proposal_id=? AND revision<=?",
                    (proposal_id, revision - REVISION_LIMIT),
                )
                self._prune_proposals(who)
                self.db.commit()
                return proposal_id, revision
            except Exception:
                self.db.rollback()
                raise

    def proposal_revision(self, proposal_id: str, revision: int | None) -> dict[str, object] | None:
        """One stored revision, the latest when `revision` is None. None for an unknown
        proposal; `revision` None in the result for a revision it does not hold."""
        with self.lock:
            head = self.db.execute(
                "SELECT latest, listener_id FROM bot_proposals WHERE id=?", (proposal_id,)
            ).fetchone()
            if head is None or self._foreign(str(head["listener_id"])):
                return None
            latest = int(head["latest"])
            row = self.db.execute(
                "SELECT * FROM bot_proposal_revisions WHERE proposal_id=? AND revision=?",
                (proposal_id, latest if revision is None else revision),
            ).fetchone()
        if row is None:
            return {"id": proposal_id, "latest": latest, "revision": None}
        return {
            "id": proposal_id,
            "latest": latest,
            "revision": int(row["revision"]),
            "intent": json.loads(row["intent"]),
            "seed": row["seed"],
            "ids": json.loads(row["song_ids"]),
            "snapshot": json.loads(row["snapshot"]),
            "checks": json.loads(row["checks"]),
            "totals": json.loads(row["totals"]),
            "created": str(row["created"]),
        }

    def _foreign(self, owner: str) -> bool:
        """True when names exist and this row is not the caller's. The caller holds the lock."""
        return self._has_listeners() and owner != self._listener()

    def latest_proposal(self) -> tuple[str, int] | None:
        """The most recently touched proposal and its latest revision for the current name."""
        with self.lock:
            row = self.db.execute(
                "SELECT id, latest FROM bot_proposals WHERE listener_id=? "
                "ORDER BY touched DESC LIMIT 1",
                (self._listener(),),
            ).fetchone()
        if row is None:
            return None
        return str(row["id"]), int(row["latest"])

    def _prune_proposals(self, listener_id: str) -> None:
        self.db.execute(
            "DELETE FROM bot_proposals WHERE listener_id=? AND id NOT IN "
            "(SELECT id FROM bot_proposals WHERE listener_id=? ORDER BY touched DESC LIMIT ?)",
            (listener_id, listener_id, PROPOSAL_LIMIT),
        )

    def _prune_receipts(self, listener_id: str) -> None:
        self.db.execute(
            "DELETE FROM bot_receipts WHERE listener_id=? AND rowid NOT IN "
            "(SELECT rowid FROM bot_receipts WHERE listener_id=? ORDER BY rowid DESC LIMIT ?)",
            (listener_id, listener_id, RECEIPT_LIMIT),
        )

    def proposal_receipt(self, operation_id: str) -> dict[str, object] | None:
        with self.lock:
            row = self.db.execute(
                "SELECT receipt, listener_id FROM bot_receipts WHERE operation_id=?",
                (operation_id,),
            ).fetchone()
            if row is None:
                return None
            if self._foreign(str(row["listener_id"])):
                raise ForeignListener(operation_id)
            found: dict[str, object] = json.loads(row["receipt"])
        return found

    def proposal_receipts(self, proposal_id: str, revision: int, target: str) -> list[str]:
        """The operation ids that already committed this revision to this kind of target."""
        with self.lock:
            rows = self.db.execute(
                "SELECT operation_id FROM bot_receipts "
                "WHERE proposal_id=? AND revision=? AND target=? AND listener_id=? "
                "ORDER BY rowid",
                (proposal_id, revision, target, self._listener()),
            ).fetchall()
        return [str(row[0]) for row in rows]

    def record_receipt(
        self, receipt: dict[str, object], playlist_name: str | None
    ) -> tuple[dict[str, object], bool]:
        """Write a commit's receipt once, and for a playlist commit the playlist in the same
        transaction. An operation id that already has a receipt gets that receipt back with
        True and nothing is written, so a retry after a lost reply never saves twice. A
        revision pruned since it was checked raises ProposalGone and writes nothing."""
        with self.lock:
            self.db.execute("BEGIN IMMEDIATE")
            try:
                who = self._listener()
                found = self.db.execute(
                    "SELECT receipt, listener_id FROM bot_receipts WHERE operation_id=?",
                    (receipt["operation_id"],),
                ).fetchone()
                if found is not None:
                    if self._foreign(str(found["listener_id"])):
                        self.db.rollback()
                        raise ForeignListener(str(receipt["operation_id"]))
                    self.db.rollback()
                    first: dict[str, object] = json.loads(found[0])
                    return first, True
                owned = self.db.execute(
                    "SELECT listener_id FROM bot_proposals WHERE id=?",
                    (receipt["proposal_id"],),
                ).fetchone()
                if owned is None or self._foreign(str(owned[0])):
                    self.db.rollback()
                    raise ForeignListener(str(receipt["proposal_id"]))
                if (
                    self.db.execute(
                        "SELECT 1 FROM bot_proposal_revisions WHERE proposal_id=? AND revision=?",
                        (receipt["proposal_id"], receipt["revision"]),
                    ).fetchone()
                    is None
                ):
                    self.db.rollback()
                    raise ProposalGone
                now = self._timestamp()
                if playlist_name is not None:
                    cur = self.db.execute(
                        "INSERT INTO playlists (name, public, created, changed, listener_id) "
                        "VALUES (?,?,?,?,?)",
                        (playlist_name, 0, now, now, who),
                    )
                    playlist_id = int(cur.lastrowid or 0)
                    ids = receipt["ids"]
                    assert isinstance(ids, list)
                    self.db.executemany(
                        "INSERT INTO playlist_songs VALUES (?,?,?)",
                        [(playlist_id, index, str(sid)) for index, sid in enumerate(ids)],
                    )
                    receipt = receipt | {
                        "playlist_id": f"pl-{playlist_id}",
                        "playlist_name": playlist_name,
                    }
                receipt = receipt | {"created": now}
                self.db.execute(
                    "INSERT INTO bot_receipts "
                    "(operation_id, proposal_id, revision, target, receipt, listener_id) "
                    "VALUES (?,?,?,?,?,?)",
                    (
                        receipt["operation_id"],
                        receipt["proposal_id"],
                        receipt["revision"],
                        receipt["target"],
                        json.dumps(receipt),
                        who,
                    ),
                )
                self.db.execute(
                    "UPDATE bot_proposals SET touched=? WHERE id=? AND listener_id=?",
                    (self._touch(), receipt["proposal_id"], who),
                )
                self._prune_receipts(who)
                self.db.commit()
                return receipt, False
            except ProposalGone:
                raise
            except Exception:
                self.db.rollback()
                raise

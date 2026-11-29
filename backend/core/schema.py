"""Table creation and schema migrations for the SQLite store."""

import sqlite3

# Each migration step runs for a file whose user_version is below it. Named so the steps read
# as versions, not as bare numbers.
VERSION_4 = 4
VERSION_5 = 5
VERSION_6 = 6
VERSION_7 = 7
VERSION_8 = 8
VERSION_9 = 9
VERSION_10 = 10
VERSION_11 = 11
VERSION_12 = 12
VERSION_13 = 13
VERSION_14 = 14
VERSION_15 = 15


def _columns(db: sqlite3.Connection, table: str) -> set[str]:
    return {str(row[1]) for row in db.execute(f"PRAGMA table_info({table})")}


def _migrate_v15(db: sqlite3.Connection) -> None:
    """One queue, playlist set, star list, and play count per name.

    Idempotent when a test rewinds user_version on a file that already has these columns.
    The unclaimed pool is listener_id ''. The first created name moves that pool onto itself.
    """
    db.execute("BEGIN IMMEDIATE")
    try:
        db.execute(
            """
            CREATE TABLE IF NOT EXISTS listeners (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                name_key TEXT NOT NULL UNIQUE,
                created TEXT NOT NULL
            )
            """
        )
        if "listener_id" not in _columns(db, "playlists"):
            db.execute("ALTER TABLE playlists ADD COLUMN listener_id TEXT NOT NULL DEFAULT ''")
        db.execute("CREATE INDEX IF NOT EXISTS playlists_listener ON playlists(listener_id)")
        if "listener_id" not in _columns(db, "linked_playlists"):
            db.execute(
                """
                CREATE TABLE linked_playlists_v15 (
                    listener_id TEXT NOT NULL DEFAULT '',
                    key TEXT NOT NULL,
                    playlist_id TEXT NOT NULL,
                    PRIMARY KEY (listener_id, key)
                )
                """
            )
            db.execute(
                "INSERT INTO linked_playlists_v15 (listener_id, key, playlist_id) "
                "SELECT '', key, playlist_id FROM linked_playlists"
            )
            db.execute("DROP TABLE linked_playlists")
            db.execute("ALTER TABLE linked_playlists_v15 RENAME TO linked_playlists")
        if "listener_id" not in _columns(db, "artist_favourites"):
            db.execute(
                """
                CREATE TABLE artist_favourites_v15 (
                    listener_id TEXT NOT NULL DEFAULT '',
                    artist_id TEXT NOT NULL,
                    starred_at TEXT NOT NULL,
                    PRIMARY KEY (listener_id, artist_id)
                )
                """
            )
            db.execute(
                "INSERT INTO artist_favourites_v15 (listener_id, artist_id, starred_at) "
                "SELECT '', artist_id, starred_at FROM artist_favourites"
            )
            db.execute("DROP TABLE artist_favourites")
            db.execute("ALTER TABLE artist_favourites_v15 RENAME TO artist_favourites")
        if "listener_id" not in _columns(db, "play_queue"):
            cols = _columns(db, "play_queue")
            db.execute(
                """
                CREATE TABLE play_queue_v15 (
                    listener_id TEXT PRIMARY KEY,
                    current_id TEXT NOT NULL DEFAULT '',
                    position_ms INTEGER NOT NULL DEFAULT 0,
                    changed TEXT NOT NULL DEFAULT '',
                    writer_epoch INTEGER NOT NULL DEFAULT 0,
                    write_sequence INTEGER NOT NULL DEFAULT 0
                )
                """
            )
            if "writer_epoch" in cols:
                db.execute(
                    "INSERT INTO play_queue_v15 (listener_id, current_id, position_ms, changed, "
                    "writer_epoch, write_sequence) "
                    "SELECT '', current_id, position_ms, changed, writer_epoch, write_sequence "
                    "FROM play_queue"
                )
            else:
                db.execute(
                    "INSERT INTO play_queue_v15 (listener_id, current_id, position_ms, changed) "
                    "SELECT '', current_id, position_ms, changed FROM play_queue"
                )
            db.execute("DROP TABLE play_queue")
            db.execute("ALTER TABLE play_queue_v15 RENAME TO play_queue")
        if "listener_id" not in _columns(db, "play_queue_songs"):
            db.execute(
                """
                CREATE TABLE play_queue_songs_v15 (
                    listener_id TEXT NOT NULL DEFAULT '',
                    position INTEGER NOT NULL,
                    song_id TEXT NOT NULL,
                    PRIMARY KEY (listener_id, position)
                )
                """
            )
            db.execute(
                "INSERT INTO play_queue_songs_v15 (listener_id, position, song_id) "
                "SELECT '', position, song_id FROM play_queue_songs"
            )
            db.execute("DROP TABLE play_queue_songs")
            db.execute("ALTER TABLE play_queue_songs_v15 RENAME TO play_queue_songs")
        db.execute("INSERT OR IGNORE INTO play_queue (listener_id) VALUES ('')")
        db.execute(
            """
            CREATE TABLE IF NOT EXISTS listener_plays (
                listener_id TEXT NOT NULL,
                song_id TEXT NOT NULL,
                play_count INTEGER NOT NULL DEFAULT 0,
                last_played TEXT,
                PRIMARY KEY (listener_id, song_id)
            )
            """
        )
        db.execute("CREATE INDEX IF NOT EXISTS listener_plays_song ON listener_plays(song_id)")
        if "listener_id" not in _columns(db, "bot_proposals"):
            db.execute("ALTER TABLE bot_proposals ADD COLUMN listener_id TEXT NOT NULL DEFAULT ''")
        if "listener_id" not in _columns(db, "bot_receipts"):
            db.execute("ALTER TABLE bot_receipts ADD COLUMN listener_id TEXT NOT NULL DEFAULT ''")
        db.execute(
            "CREATE INDEX IF NOT EXISTS bot_proposals_listener ON bot_proposals(listener_id)"
        )
        db.execute("CREATE INDEX IF NOT EXISTS bot_receipts_listener ON bot_receipts(listener_id)")
        db.execute("PRAGMA user_version=15")
        db.commit()
    except Exception:
        db.rollback()
        raise


def create_schema(db: sqlite3.Connection) -> None:
    """Create every table and index that is safe to create on each start."""
    db.executescript("""
        CREATE TABLE IF NOT EXISTS settings (
            key TEXT PRIMARY KEY, value TEXT NOT NULL,
            origin TEXT NOT NULL, locked INTEGER NOT NULL DEFAULT 0
        );
        CREATE TABLE IF NOT EXISTS job_events (
            id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL,
            payload TEXT NOT NULL,
            created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
        );
        CREATE TABLE IF NOT EXISTS sources_health (
            source TEXT PRIMARY KEY, status TEXT NOT NULL,
            latency_ms REAL, detail TEXT NOT NULL, checked_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS activity_state (
            id INTEGER PRIMARY KEY CHECK(id=1), cleared_through INTEGER NOT NULL DEFAULT 0
        );
        INSERT OR IGNORE INTO activity_state(id) VALUES (1);
    """)
    db.executescript("""
        BEGIN IMMEDIATE;
        CREATE TABLE IF NOT EXISTS search_cache (
            key TEXT PRIMARY KEY, payload TEXT NOT NULL, expires REAL NOT NULL
        );
        CREATE TABLE IF NOT EXISTS library_roots (
            path TEXT PRIMARY KEY, enabled INTEGER NOT NULL DEFAULT 1
        );
        CREATE TABLE IF NOT EXISTS library_files (
            path TEXT PRIMARY KEY, root TEXT NOT NULL REFERENCES library_roots(path),
            mtime_ns INTEGER NOT NULL, size INTEGER NOT NULL, generation TEXT NOT NULL,
            title TEXT NOT NULL, artist TEXT NOT NULL, album TEXT NOT NULL,
            title_key TEXT NOT NULL, artist_key TEXT NOT NULL, album_key TEXT NOT NULL,
            duration REAL NOT NULL, isrc TEXT NOT NULL, mbid TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS library_isrc ON library_files(isrc) WHERE isrc != '';
        CREATE INDEX IF NOT EXISTS library_mbid ON library_files(mbid) WHERE mbid != '';
        CREATE INDEX IF NOT EXISTS library_identity
            ON library_files(artist_key,title_key,duration);
        CREATE INDEX IF NOT EXISTS library_album ON library_files(artist_key,album_key);
        CREATE INDEX IF NOT EXISTS library_root ON library_files(root,generation);
        CREATE VIRTUAL TABLE IF NOT EXISTS library_fts
            USING fts5(path UNINDEXED,title,artist,album);
        CREATE TABLE IF NOT EXISTS library_state
            (id INTEGER PRIMARY KEY CHECK(id=1),payload TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS jobs (
            id TEXT PRIMARY KEY, catalog TEXT NOT NULL, track_id INTEGER NOT NULL,
            format TEXT NOT NULL, bitrate INTEGER NOT NULL, target TEXT NOT NULL,
            active INTEGER NOT NULL, created_at REAL NOT NULL, payload TEXT NOT NULL
        );
        CREATE UNIQUE INDEX IF NOT EXISTS jobs_active_identity
            ON jobs(catalog,track_id,format,bitrate,target) WHERE active=1;
        CREATE INDEX IF NOT EXISTS jobs_catalog_track ON jobs(catalog,track_id);
        -- Stage, hidden and batch live in the payload. These keep a long history
        -- off the queue, the summary and an empty history page.
        CREATE INDEX IF NOT EXISTS jobs_batch_id
            ON jobs(json_extract(payload,'$.batch_id'));
        CREATE INDEX IF NOT EXISTS jobs_shown
            ON jobs(created_at)
            WHERE coalesce(json_extract(payload,'$.hidden'),0)=0;
        CREATE INDEX IF NOT EXISTS jobs_shown_nomatch
            ON jobs(created_at DESC)
            WHERE active=0 AND json_extract(payload,'$.hidden')=0
              AND json_extract(payload,'$.stage')='failed'
              AND json_extract(payload,'$.error_code')='NO_MATCH';
        CREATE INDEX IF NOT EXISTS jobs_shown_other_fail
            ON jobs(created_at DESC)
            WHERE active=0 AND json_extract(payload,'$.hidden')=0
              AND json_extract(payload,'$.stage')='failed'
              AND coalesce(json_extract(payload,'$.error_code'),'')!='NO_MATCH';
        CREATE INDEX IF NOT EXISTS jobs_shown_other
            ON jobs(created_at DESC)
            WHERE active=0 AND json_extract(payload,'$.hidden')=0
              AND json_extract(payload,'$.stage')!='failed';
        CREATE INDEX IF NOT EXISTS jobs_inactive_recent
            ON jobs(created_at DESC) WHERE active=0;
        -- Covers job_summary, so it reads the index and never parses a payload. Grouping
        -- the payloads took about half a second at 52k jobs.
        CREATE INDEX IF NOT EXISTS jobs_summary ON jobs(
            json_extract(payload,'$.stage'),
            json_extract(payload,'$.error_code'),
            json_extract(payload,'$.error'),
            json_extract(payload,'$.error_hint'),
            json_extract(payload,'$.error_fix')
        ) WHERE coalesce(json_extract(payload,'$.hidden'),0)=0;
        CREATE TABLE IF NOT EXISTS queue_control (
            id INTEGER PRIMARY KEY CHECK(id=1), paused INTEGER NOT NULL DEFAULT 0,
            source_paused INTEGER NOT NULL DEFAULT 0,
            blocking_failures INTEGER NOT NULL DEFAULT 0
        );
        INSERT OR IGNORE INTO queue_control(id) VALUES (1);
        CREATE TABLE IF NOT EXISTS linked_playlists (
            key TEXT PRIMARY KEY,
            playlist_id TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS waveforms (
            song_id TEXT PRIMARY KEY,
            fingerprint TEXT NOT NULL,
            peaks BLOB NOT NULL
        );
        -- One row per file Delete moved into a root's .musimo-trash folder. track_ids are
        -- the Deezer tracks that file stood for, so a download of them is refused while
        -- the file is still in the trash. A row whose file is gone no longer counts.
        CREATE TABLE IF NOT EXISTS library_trash (
            path TEXT PRIMARY KEY,
            original TEXT NOT NULL,
            root TEXT NOT NULL,
            track_ids TEXT NOT NULL DEFAULT '[]',
            trashed_at TEXT NOT NULL
        );
        -- Song characteristics (docs/audio-profile-spec.md): one measured row per song and
        -- recipe, and the queue the analysis worker leases from. Created here, like the
        -- waveform cache, so dropping either is a safe reset the worker refills.
        CREATE TABLE IF NOT EXISTS audio_profile (
            song_id TEXT NOT NULL,
            recipe TEXT NOT NULL,
            status TEXT NOT NULL CHECK (status IN ('done', 'failed', 'skipped')),
            size INTEGER NOT NULL,
            mtime_ns INTEGER NOT NULL,
            tempo_bpm REAL,
            energy REAL,
            dim INTEGER NOT NULL DEFAULT 0,
            vector BLOB,
            detail TEXT NOT NULL DEFAULT '',
            updated_at TEXT NOT NULL,
            PRIMARY KEY (song_id, recipe)
        );
        CREATE INDEX IF NOT EXISTS audio_profile_recipe ON audio_profile(recipe, status);
        CREATE TABLE IF NOT EXISTS audio_job (
            song_id TEXT NOT NULL,
            recipe TEXT NOT NULL,
            status TEXT NOT NULL CHECK (status IN ('queued', 'leased')),
            lease_token TEXT NOT NULL DEFAULT '',
            leased_until TEXT NOT NULL DEFAULT '',
            attempts INTEGER NOT NULL DEFAULT 0,
            PRIMARY KEY (song_id, recipe)
        );
        CREATE TABLE IF NOT EXISTS source_control (
            source TEXT PRIMARY KEY, paused INTEGER NOT NULL DEFAULT 0,
            blocking_failures INTEGER NOT NULL DEFAULT 0
        );
        -- Cover images the scan already saw. Browsing reads this instead of listing folders.
        CREATE TABLE IF NOT EXISTS library_covers (
            folder TEXT PRIMARY KEY,
            path TEXT NOT NULL,
            size INTEGER NOT NULL,
            mtime_ns INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS holdings (
            id TEXT PRIMARY KEY,
            catalog TEXT NOT NULL,
            track_id INTEGER NOT NULL,
            song_id TEXT NOT NULL,
            path TEXT NOT NULL,
            reason TEXT NOT NULL CHECK (reason IN ('catalog', 'bytes', 'chosen')),
            created TEXT NOT NULL
        );
        CREATE UNIQUE INDEX IF NOT EXISTS holdings_catalog_track
            ON holdings(catalog, track_id);
        COMMIT;
    """)


def migrate(db: sqlite3.Connection, version: int) -> None:
    """Run each migration step above `version`, in order, one transaction apiece."""
    if version < VERSION_4:
        # Before version 4 every paused or failing download was YouTube, so the single
        # queue_control flag moves across as the YouTube row.
        db.executescript("""
            BEGIN IMMEDIATE;
            INSERT OR IGNORE INTO source_control(source,paused,blocking_failures)
                SELECT 'youtube',source_paused,blocking_failures FROM queue_control
                WHERE id=1 AND (source_paused!=0 OR blocking_failures!=0);
            PRAGMA user_version=4;
            COMMIT;
        """)
    if version < VERSION_5:
        # The pause between groups of downloads. The count is how many tracks have
        # finished since the last wait, and pace_until is the unix time that wait ends.
        db.executescript("""
            BEGIN IMMEDIATE;
            ALTER TABLE queue_control ADD COLUMN pace_started INTEGER NOT NULL DEFAULT 0;
            ALTER TABLE queue_control ADD COLUMN pace_until REAL NOT NULL DEFAULT 0;
            PRAGMA user_version=5;
            COMMIT;
        """)
    if version < VERSION_6:
        # One transaction. Song ids are assigned in SQL so a path that is not valid
        # UTF-8 is never decoded. added_at comes from mtime so an existing library
        # still has a "newest" order. Waveform rows were keyed by the old playback ids.
        db.executescript("""
            BEGIN IMMEDIATE;
            ALTER TABLE library_files ADD COLUMN song_id TEXT NOT NULL DEFAULT '';
            ALTER TABLE library_files ADD COLUMN added_at TEXT NOT NULL DEFAULT '';
            ALTER TABLE library_files ADD COLUMN track INTEGER NOT NULL DEFAULT 0;
            ALTER TABLE library_files ADD COLUMN disc INTEGER NOT NULL DEFAULT 0;
            ALTER TABLE library_files ADD COLUMN year INTEGER NOT NULL DEFAULT 0;
            ALTER TABLE library_files ADD COLUMN genre TEXT NOT NULL DEFAULT '';
            ALTER TABLE library_files ADD COLUMN genres TEXT NOT NULL DEFAULT '[]';
            ALTER TABLE library_files ADD COLUMN album_artist TEXT NOT NULL DEFAULT '';
            ALTER TABLE library_files ADD COLUMN compilation INTEGER NOT NULL DEFAULT 0;
            ALTER TABLE library_files ADD COLUMN replaygain_track_gain REAL;
            ALTER TABLE library_files ADD COLUMN replaygain_album_gain REAL;
            ALTER TABLE library_files ADD COLUMN replaygain_track_peak REAL;
            ALTER TABLE library_files ADD COLUMN replaygain_album_peak REAL;
            ALTER TABLE library_files ADD COLUMN suffix TEXT NOT NULL DEFAULT '';
            ALTER TABLE library_files ADD COLUMN content_type TEXT NOT NULL DEFAULT '';
            ALTER TABLE library_files ADD COLUMN bitrate INTEGER NOT NULL DEFAULT 0;
            ALTER TABLE library_files ADD COLUMN sample_rate INTEGER NOT NULL DEFAULT 0;
            ALTER TABLE library_files ADD COLUMN bit_depth INTEGER;
            ALTER TABLE library_files ADD COLUMN channels INTEGER NOT NULL DEFAULT 0;
            ALTER TABLE library_files ADD COLUMN has_art INTEGER NOT NULL DEFAULT 0;
            ALTER TABLE library_files ADD COLUMN tags_version INTEGER NOT NULL DEFAULT 0;
            ALTER TABLE library_files ADD COLUMN record_labels TEXT NOT NULL DEFAULT '[]';
            ALTER TABLE library_files ADD COLUMN play_count INTEGER NOT NULL DEFAULT 0;
            ALTER TABLE library_files ADD COLUMN last_played TEXT;
            UPDATE library_files
                SET song_id = 'tr-' || lower(hex(randomblob(8)))
                WHERE song_id = '';
            UPDATE library_files
                SET song_id = 'tr-' || lower(hex(randomblob(8)))
                WHERE song_id IN (
                    SELECT song_id FROM library_files
                    WHERE song_id != '' GROUP BY song_id HAVING count(*) > 1
                );
            UPDATE library_files
                SET added_at = strftime(
                    '%Y-%m-%dT%H:%M:%fZ', mtime_ns / 1000000000.0, 'unixepoch'
                )
                WHERE added_at = '';
            CREATE UNIQUE INDEX IF NOT EXISTS library_song_id
                ON library_files(song_id) WHERE song_id != '';
            CREATE TABLE IF NOT EXISTS playlists (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL,
                public INTEGER NOT NULL DEFAULT 0,
                created TEXT NOT NULL,
                changed TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS playlist_songs (
                playlist_id INTEGER NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
                position INTEGER NOT NULL,
                song_id TEXT NOT NULL,
                PRIMARY KEY (playlist_id, position)
            );
            CREATE INDEX IF NOT EXISTS playlist_songs_song ON playlist_songs(song_id);
            CREATE TABLE IF NOT EXISTS artist_favourites (
                artist_id TEXT PRIMARY KEY,
                starred_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS play_queue (
                id INTEGER PRIMARY KEY CHECK(id=1),
                current_id TEXT NOT NULL DEFAULT '',
                position_ms INTEGER NOT NULL DEFAULT 0,
                changed TEXT NOT NULL DEFAULT ''
            );
            INSERT OR IGNORE INTO play_queue(id) VALUES (1);
            CREATE TABLE IF NOT EXISTS play_queue_songs (
                position INTEGER PRIMARY KEY,
                song_id TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS library_revision (
                id INTEGER PRIMARY KEY CHECK(id=1),
                value INTEGER NOT NULL DEFAULT 0
            );
            INSERT OR IGNORE INTO library_revision(id) VALUES (1);
            DELETE FROM waveforms;
            DELETE FROM settings WHERE key IN (
                'navidrome_url', 'navidrome_mode', 'navidrome_library_id'
            );
            PRAGMA user_version=6;
            COMMIT;
        """)
    if version < VERSION_7:
        db.executescript("""
            BEGIN IMMEDIATE;
            ALTER TABLE library_files ADD COLUMN codec TEXT NOT NULL DEFAULT '';
            ALTER TABLE library_files ADD COLUMN flac_id3 INTEGER NOT NULL DEFAULT 0;
            PRAGMA user_version=7;
            COMMIT;
        """)
    if version < VERSION_8:
        db.executescript("""
            BEGIN IMMEDIATE;
            ALTER TABLE play_queue ADD COLUMN writer_epoch INTEGER NOT NULL DEFAULT 0;
            ALTER TABLE play_queue ADD COLUMN write_sequence INTEGER NOT NULL DEFAULT 0;
            PRAGMA user_version=8;
            COMMIT;
        """)
    if version < VERSION_9:
        # Schema 9 is the two song characteristic tables above. They are created on every
        # start, so this only records that a version 9 build has opened the file; an older
        # build then refuses it. library_files is unchanged.
        db.executescript("""
            BEGIN IMMEDIATE;
            PRAGMA user_version=9;
            COMMIT;
        """)
    if version < VERSION_10:
        # Music bot proposals: each revision's intent, seed, ordered ids, snapshot and the
        # per-song checks a commit repeats, and the receipt of each commit. Version 11
        # takes the receipts off the proposal's cascade.
        db.executescript("""
            BEGIN IMMEDIATE;
            CREATE TABLE IF NOT EXISTS bot_proposals (
                id TEXT PRIMARY KEY,
                latest INTEGER NOT NULL,
                touched INTEGER NOT NULL,
                created TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS bot_proposal_revisions (
                proposal_id TEXT NOT NULL REFERENCES bot_proposals(id) ON DELETE CASCADE,
                revision INTEGER NOT NULL,
                intent TEXT NOT NULL,
                seed INTEGER,
                song_ids TEXT NOT NULL,
                snapshot TEXT NOT NULL,
                checks TEXT NOT NULL,
                totals TEXT NOT NULL,
                created TEXT NOT NULL,
                PRIMARY KEY (proposal_id, revision)
            );
            CREATE TABLE IF NOT EXISTS bot_receipts (
                operation_id TEXT PRIMARY KEY,
                proposal_id TEXT NOT NULL REFERENCES bot_proposals(id) ON DELETE CASCADE,
                revision INTEGER NOT NULL,
                target TEXT NOT NULL,
                receipt TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS bot_receipts_revision
                ON bot_receipts(proposal_id, revision, target);
            PRAGMA user_version=10;
            COMMIT;
        """)
    if version < VERSION_11:
        # Receipts in version 10 went with their proposal, so a retry after the proposal
        # was pruned could save twice. Rebuilt without the foreign key, rows and their
        # order (the rowid the receipt limit prunes by) kept.
        db.executescript("""
            BEGIN IMMEDIATE;
            CREATE TABLE bot_receipts_v11 (
                operation_id TEXT PRIMARY KEY,
                proposal_id TEXT NOT NULL,
                revision INTEGER NOT NULL,
                target TEXT NOT NULL,
                receipt TEXT NOT NULL
            );
            INSERT INTO bot_receipts_v11 (rowid, operation_id, proposal_id, revision, target,
                receipt)
                SELECT rowid, operation_id, proposal_id, revision, target, receipt
                FROM bot_receipts ORDER BY rowid;
            DROP TABLE bot_receipts;
            ALTER TABLE bot_receipts_v11 RENAME TO bot_receipts;
            CREATE INDEX IF NOT EXISTS bot_receipts_revision
                ON bot_receipts(proposal_id, revision, target);
            PRAGMA user_version=11;
            COMMIT;
        """)
    if version < VERSION_12:
        # Recent shown songs for the one default listener profile: suggestion memory, shared
        # by every device, never a taste score. One row holds the last few presented library
        # results and a revision that rises on every change. Created, not copied: the old
        # copy lived in a browser tab and is not carried over.
        db.executescript("""
            BEGIN IMMEDIATE;
            CREATE TABLE IF NOT EXISTS bot_memory (
                profile TEXT PRIMARY KEY,
                revision INTEGER NOT NULL,
                generations TEXT NOT NULL,
                acked TEXT NOT NULL,
                changed TEXT NOT NULL,
                forgotten INTEGER NOT NULL DEFAULT 0
            );
            INSERT OR IGNORE INTO bot_memory (profile, revision, generations, acked, changed)
                VALUES ('default', 0, '[]', '[]', strftime('%Y-%m-%dT%H:%M:%fZ','now'));
            PRAGMA user_version=12;
            COMMIT;
        """)
    if version < VERSION_13:
        # Facts for a Deezer song kept in a Musimo playlist or the queue. Not a Deezer
        # playlist, and not a library file: playback still goes through the account.
        db.executescript("""
            BEGIN IMMEDIATE;
            CREATE TABLE IF NOT EXISTS account_tracks (
                song_id TEXT PRIMARY KEY,
                title TEXT NOT NULL,
                artist TEXT NOT NULL,
                album TEXT NOT NULL,
                duration REAL NOT NULL,
                art TEXT NOT NULL,
                deezer_id INTEGER NOT NULL
            );
            PRAGMA user_version=13;
            COMMIT;
        """)
    if version < VERSION_14:
        # A holding points a Deezer track at a file already in the library.
        db.executescript("""
            BEGIN IMMEDIATE;
            CREATE TABLE IF NOT EXISTS holdings (
                id TEXT PRIMARY KEY,
                catalog TEXT NOT NULL,
                track_id INTEGER NOT NULL,
                song_id TEXT NOT NULL,
                path TEXT NOT NULL,
                reason TEXT NOT NULL CHECK (reason IN ('catalog', 'bytes', 'chosen')),
                created TEXT NOT NULL
            );
            CREATE UNIQUE INDEX IF NOT EXISTS holdings_catalog_track
                ON holdings(catalog, track_id);
            PRAGMA user_version=14;
            COMMIT;
        """)
    if version < VERSION_15:
        # Names. The rows already stored stay on listener_id '' until the first create.
        _migrate_v15(db)

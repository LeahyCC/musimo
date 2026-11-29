# 4A blind audio label set

Blind labels of short clips, used to compare the tag and MFCC baseline against frozen audio candidates for package 4A ([gates](../../docs/v2-gates.md)).

```
live database ──copy──> pick_label_4a ──> manifest.json ──> /label-4a page ──> answers in the database
                                                                                     │
                                         evals/audio/{manifest,dev,heldout,seal}.json <── export_label_4a
```

## What is labelled

For each clip the listener hears a 30-second section and answers:

- **Vocals**: none, a bit, yes, or unknown.
- **Intensity**: calm, medium, intense, or unknown. Perceived intensity, not mastering loudness.
- **Speech**: music, speech, both, or unknown.
- **Drum and bass**: no, yes, or unknown. If yes, liquid or other dnb.

## Build the set

The image does not ship these scripts, so the picker runs on a read-only copy of the database. The manifest then goes into the data volume, where it survives a rebuild.

The library has no liquid tag and few drum and bass tags, so list the artists in a JSON file kept out of the repo:

```json
{ "liquid": ["Artist A", "Artist B"], "other_dnb": ["Artist C"] }
```

```bash
# 1. Copy the live database without writing to it.
docker exec <container> python -c "import sqlite3; s=sqlite3.connect('file:/data/musimo.sqlite3?mode=ro', uri=True); d=sqlite3.connect('/tmp/copy.sqlite3'); s.backup(d)"
docker cp <container>:/tmp/copy.sqlite3 <copy dir>/musimo.sqlite3
# 2. Pick. It opens the copy read-only and writes <copy dir>/label-4a/manifest.json.
uv run python -m scripts.pick_label_4a --data-dir <copy dir> --artists <artists.json> --seed label-4a-v1
# 3. Put the manifest where the app reads it.
docker exec <container> mkdir -p /data/label-4a
docker cp <copy dir>/label-4a/manifest.json <container>:/data/label-4a/manifest.json
```

The picker reports counts and any group it could not fill. Do not pad a short group. The drum and bass and speech groups allow up to three songs per artist. An artist's songs always stay in one split.

## Label

Open `http://<musimo>/label-4a` on a phone or PC. It is not in the menu. It shows a clip counter and the answer buttons, never a title, artist, tag, group or split. Middle plays the manifest start (the opening, for the long-intro group). Early and Late play from 10% and 75% of the way through. Each answer saves at once, with the sections played, and the page reopens at the first unanswered clip.

## Export

Copy the database out again (step 1), then:

```bash
uv run python -m scripts.export_label_4a --data-dir <copy dir> --output evals/audio
```

It prints dev and held-out counts only, never held-out answers. It writes:

- `manifest.json`: clip id, song id, section start, group and split. No titles or artists.
- `dev.json`: answers for the development clips.
- `heldout.json`: answers for the held-out clips.
- `seal.json`: the SHA-256 of `heldout.json` and its case count.

## The seal

`seal.json` is the checksum of the parsed `heldout.json`, so any change to a case or label breaks it. Do not open the held-out answers until every frozen candidate has run once, as in the [interpreter suite](../interpreter/README.md).

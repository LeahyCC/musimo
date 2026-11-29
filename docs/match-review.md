# Music match review

The [100-case corpus](evidence/match-review-corpus.json) pairs MusicBrainz recording IDs with public YouTube references sourced from unique Wikidata P4404 and P1651 values. The saved search candidates came from live `ytsearch8` results. Structured links establish provenance, but they do not prove that every alternative upload contains the right recording or edition.

An independent reviewer must listen to the reference and every plausible candidate. For each case, add `reviewed_candidate_ids` and `review_method` under `ground_truth`. Put known covers, live takes, remixes, edits or other wrong editions in `wrong_version_ids`. An empty `reviewed_candidate_ids` list means none of the retrieved candidates is correct.

Run the evaluator after review:

```sh
uv run python -m scripts.match_benchmark --output runtime/match-benchmark.json --release
```

The release option fails until all 100 distinct recordings have review labels and a recorded method. The linked reference retrieval figures are diagnostic only. They are not match precision.

## YouTube search phrase, 3 October 2026

The 100 songs of the [match review corpus](evidence/match-review-corpus.json) were searched again on YouTube with `"provided to youtube by"` in place of `official audio`, and both result sets were scored by the current matcher. YouTube writes that phrase on every label upload. With no listening labels yet, "own upload" below means the chosen video came from the artist's channel (artist similarity at least 0.8) and its length was within 3 seconds.

| Search phrase                            | Songs matched | Own upload, exact length | Decoy picked | Same video as Wikidata |
| ---------------------------------------- | ------------- | ------------------------ | ------------ | ---------------------- |
| `official audio` (saved corpus rows)     | 78            | 35                       | 0            | 28                     |
| `"provided to youtube by"` (live search) | 89            | 64                       | 0            | 37                     |

Before the new version words (bass boosted, 8D and others) the old rows picked two decoys, a bass-boosted reupload and an 8D edit. The new rows are a fresh search, so part of the gap may be YouTube changing since the corpus was captured. Label channels named `<artist> - Topic` were not given a larger lift: in these results most of them that lost were karaoke, cover or soundalike uploads from a channel called `Release - Topic`, and a larger lift would have picked them. A YouTube Music song search was also tried and dropped, because yt-dlp returns it without artist or length.

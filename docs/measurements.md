# Measurements

What has been measured against the release targets, and what has not. Dated runs are in the [measurements log](history/measurements-log.md).

```
release targets
  measured ──> PASS or MISS, with the real number
  not run  ──> NOT MEASURED   (never zero, never PASS)
```

## Targets

| Check                                  | Target           | Result                                                                                             | Status       |
| -------------------------------------- | ---------------- | -------------------------------------------------------------------------------------------------- | ------------ |
| Cold catalog search, server            | p95 under 400 ms | p95 496.56 ms, median 416.95 ms over 10 queries. The provider alone: median 410.30 ms              | MISS         |
| Idle CPU                               | 1% of one core   | 2.349% average, 12.56% p95, over 737.9 s with the 60-second polling watcher                        | MISS         |
| Idle memory                            | 150 MiB          | 82.77 MiB average, 82.97 MiB p95                                                                   | PASS         |
| Library scan, 50,000 synthetic files   | none set         | 44.668 s cold, about 30 s unchanged. All files indexed, ownership checks pass                      | PASS         |
| Library scan, mixed-format 50,000 real | none set         | The intended Windows index held 3,681 files                                                        | NOT MEASURED |
| Match accuracy, 100 labelled cases     | none set         | Corpus ready, independent labels pending ([review method](match-review.md))                        | NOT MEASURED |
| 50 distinct permitted downloads        | none set         | No reviewed rights-safe source set                                                                 | NOT MEASURED |
| Provider album throughput              | none set         |                                                                                                    | NOT MEASURED |
| Native arm64                           | none set         | The image builds and passes 41 backend tests under QEMU ([evidence](evidence/arm64-emulated.json)) | NOT MEASURED |

Search figures exclude the browser's 200 ms debounce and rendering. In Chromium, input to paint was p95 792.0 ms. No local queue, parsing, index or cache bottleneck was found: those each stayed under 1.2 ms p95. Sources: [search timing](evidence/release-search-timing.json), [browser timing](evidence/release-search-browser.json), [idle resources](evidence/release-idle-resources.json).

The release benchmark must print an unavailable metric as NOT IMPLEMENTED or NOT MEASURED, never zero or PASS.

## Open gates

- Independent listening labels for the 100-case match corpus. Do not use the resolver's own choices as ground truth. See [match review](match-review.md).
- 50 distinct permitted music downloads and representative 12-track albums, with codecs, bitrate, failures, retries and timings. Generated tones, repeated film downloads and the single public-domain recording do not count.
- Native arm64 performance on real hardware.
- A representative mixed-format 50,000-file library on the intended storage.
- Provider album throughput.
- Cold search and idle CPU miss their targets. The provider dominates cold search. Whether the 1% idle target is reachable with the current watcher is open.
- Release checks: an SBOM and licence review of the exact image, low disk space and mount loss, backup restore and upgrade, and a clean-clone build on each platform. The September audit is in [release audit](history/release-audit-2026-09.md).

## Local player baseline, 13 October 2026

`scripts/player_benchmark.py` builds its own music tree and database and never opens the live one:

```sh
uv run python -m scripts.player_benchmark --files 2000 --output runtime/player-benchmark.json
```

Use `--files 50000` for the larger sample. Peak memory is reported on Linux and macOS, not on Windows.

| Operation              | 2,000 files, cold / warm | 50,000 files, cold / warm |
| ---------------------- | ------------------------ | ------------------------- |
| Build view             | 57.21 / 0.28 ms          | 1,937.79 / 0.36 ms        |
| Restore 500-song queue | 144.49 / 0.91 ms         | 1,824.08 / 1.99 ms        |
| First 50 albums        | 72.58 / 0.27 ms          | 1,613.65 / 2.24 ms        |
| First 100 tracks       | 63.06 / 0.80 ms          | 1,842.29 / 47.31 ms       |

Run in a disposable Linux container on Docker Desktop and WSL2, Python 3.14.8, at `38470ef`. Generated tagged WAVs, 50-track albums, ten albums per artist. Each figure is one sample of a service call, not HTTP latency. Cold means an empty player cache with the filesystem cache already warm. Peak memory was 65.30 MB and 371.39 MB, including fixture creation and scanning. The files have no artwork, so image transfer and a real library are not measured. Keep these fixtures for before and after comparisons.

## YouTube

The probe's fixture, Blender's Big Buck Bunny (`aqz-KE-bpKQ`), downloaded in full with pinned Deno, EJS and bgutil and no cookies: 50 of 50 succeeded, median 3.978 s, p95 5.751 s. One sequential worker, one-second waits, a fresh process per trial, no cache and no retries. This is one repeated film, not a study of 50 distinct songs.

The search phrase: on the 100-song corpus, `"provided to youtube by"` matched 89 songs against 78 for `official audio`. The full table is in [match review](match-review.md#youtube-search-phrase-3-october-2026).

Raw data from the first research runs stayed in the git-ignored `.research/` folder and is not in the repository. Summaries are in `docs/evidence/`.

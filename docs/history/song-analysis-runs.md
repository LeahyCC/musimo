> History. Kept for the why; it does not describe the app today.

# Song analysis runs, October 2026

Moved from [song characteristics](../audio-profile-spec.md).

## 100-song run, 19 October 2026

Run on a copy of the live database (SQLite backup API, read-only on the source), as its own Compose project with `M:\Media\Music` read-only and no route out, since the copy holds queued downloads. The live app and its volume were not touched. The compose file, worker log and copy stay in the ignored `runtime/tempo-trial/`.

The 100 were the 98 newest files from `scripts/enqueue_audio_trial.py`, plus one podcast and one recording over 20 minutes added by hand on the copy, as this section requires. 99 were done and the podcast was skipped as spoken word. 100 songs took 53 s: median 0.3 s a song, p95 1.9 s, 11.9 s for the first while the worker warmed up. Peak memory was 815 MB of the 2 GB cap, with no swap and one CPU. At that rate the 50,510 files on the copy are about 6 to 8 hours.

The run found that the tempo is too coarse to use. `librosa.feature.rhythm.tempo` at this hop can only return 60 × 22050 / 512 / n for a whole number n, so the 99 songs got 12 distinct values (86.1, 92.3, 95.7, 99.4, 112.3, 117.5, 123.0, 129.2, 136.0, 143.6, 152.0 and 161.5) and 53 of them read exactly 143.6. Trance at 138 and techno at 145 cannot be told apart. The [analyser bake-off](../analyzer-bakeoff.md) measured Beat This! as the replacement; adopting it is a new recipe id. Energy was not checked.

## 100-song run on the graphics card, 20 October 2026

On the trial stack: a SQLite-backup copy of the live database (50,510 files, 19 October), `M:\Media\Music` read-only, the app on an internal network with no route out, the GPU worker image with the `analysis-gpu` defaults (4 cores, 4 GB, no swap). Queued with the page's own "Measure 100 songs" route. The live app, its volume and its settings were not touched, and nothing was switched on in the copy either.

| Run (100 songs each)          | Decoders | Seconds a song | Sure | Unsure | Skipped | Failed |
| ----------------------------- | -------: | -------------: | ---: | -----: | ------: | -----: |
| 1, the sample                 |        4 |           0.99 |   86 |     13 |       1 |      0 |
| 2, the next sample            |        8 |           0.39 |      |        |         |        |
| 3                             |        1 |           0.76 |      |        |         |        |
| 4                             |        4 |           0.42 |      |        |         |        |
| All four (397 songs measured) |          |                |  315 |     78 |       4 |      0 |

- **Counts.** 79 percent sure, close to the bake-off's 79 of 100. No reading went over 200 BPM. The 315 sure songs have 153 distinct BPM values (librosa gave 12), median 145: 20 slow, 93 medium, 202 fast. Skipped: the podcast in each sample (the same file each time, since a skipped song is tried again after new ones) and three files under 60 seconds. Recordings of 21 to 55 minutes measured without trouble; two DJ mixes and two ambient tapes came out unsure, one at 108.7.
- **Speed.** 0.4 to 1.0 s a song with parallel decoding, against 0.61 s with one decoder in the bake-off. The spread follows file reads through Docker Desktop's Windows mount rather than the decoder count: the first run read cold files (its first songs took 18 s), and 8 decoders were no faster than 4 on the later runs. At 0.4 to 1.0 s the 50,117 songs left are about 6 to 14 hours. The page's estimate uses the latest run's own rate.
- **Memory.** Process peak 1.9 GB, as in the bake-off. The container's peak, which counts file cache, was 2.1 to 3.8 GB, under the 4 GB cap and reclaimable. Graphics memory in use on the card went from 1,345 MiB idle to about 1,917 MiB with the worker loaded; the card is shared with the desktop, so that is the worker's share at most. The model loads in 3.5 to 5.3 s.
- **No way out.** In the app container `api.deezer.com` and `www.youtube.com` do not resolve, connections to 1.1.1.1 and 8.8.8.8 fail with "network unreachable", and the routing table has no default route. The page reaches Colin's browser through a proxy container bound to 127.0.0.1 that forwards only to the app.

The listen on the page, and the call on whether to switch it on, are Colin's.

## Colin's decisions of 20 October 2026

This section used to say "a model that does not fit the cap is a failed candidate, not a reason to raise the cap", and the page used to have no scan button. Colin overruled both on 20 October 2026:

- **Caps are settings, not a fixed rule.** The defaults are the safe ones for anyone else running Musimo: CPU, one worker container, one decoder, one core, 2 GB, no swap. A graphics card, more decoders, more cores and more memory are opt-in. Colin's machine may use up to 10 GB for analysis.
- **The page has a scan button.** "Measure whole library" queues every song lacking a row, after a confirmation that names the count and the time estimate. Switching the recipe on for Octive is still a separate action, after the listen.

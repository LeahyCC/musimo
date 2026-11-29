# Analyser bake-off: tempo and genre

Which analyser should measure tempo, and can one check genre tags? A measurement run on 19 and 20 October 2026, on a copy of the library. The harness is in `experiments/analyzer-bakeoff/`; models, the sample and raw outputs stay in the ignored `runtime/analyzer-bakeoff/`. Why this led where it did: [audio analysis decision](decisions/audio-analysis.md).

## Answer

```
job                     use                                   confidence rule
tempo                   Beat This! final0, steady-gap BPM,    keep the BPM only when at least 2 of the
                        on the graphics card                  10 s sections gave one and their median
                        (not librosa, not median gap)         agrees with the 60 s window within 2 BPM;
                                                              above 200 BPM counts as unsure
genre: check the tags   Essentia discogs-effnet, flag only    flag when the top parent genre scores >= 0.3
                                                              and the tag's genre is not in the model's top 3
genre: the genre itself keep the file tags                    the model never overwrites a tag
```

- **Tempo** shipped as [`tempo-beat-v1`](audio-profile-spec.md#tempo-beat-v1).
- **The genre check** was decided but is not built. Nothing in Musimo runs Essentia, and its licence keeps it out of the release (below).

## Tempo

Beat This! is much better than librosa. Half and double time remain.

| Songs with a Deezer BPM                   | Same (±2) | Half | Double | Other |
| ----------------------------------------- | --------: | ---: | -----: | ----: |
| 84 songs, librosa 3 x 10 s (v1)           |        40 |    1 |      1 |    42 |
| 84 songs, Beat This! steady gap, 60 s     |        63 |   11 |      1 |     9 |
| 99 fresh songs, Beat This! final0, on GPU |        66 |   15 |      4 |    14 |

- **librosa's grid.** Its tempo can only be 60 × 22050 / 512 / n, so 99 songs got 12 distinct values and 54% read 143.6. Steady-gap Beat This! gave 64 to 66 distinct values; 138 and 145 now look different.
- **The sure rule** sorts well on fresh songs: 79 sure (60 same as Deezer), 21 unsure (6 same). It does not catch half or double time: 13 of the 79 sure songs are at half or double. That is why Octive [allows for it](audio-profile-spec.md#half-and-double-tempo).
- **Fresh songs** were drawn with seed `musimo-gpu-20261020`, outside the 300 sampled songs, nothing retuned. The match rate fell from 75% to 67%, the expected cost of tuning on the first set.
- **Neither side is the truth.** Many half readings look like Deezer doubling hip-hop (Gang Starr 94 against 188). Deezer had no BPM for 72% of the sample.
- **Misses:** live recordings with talking, about 1 in 8 slow vocal songs read at half time, and four readings above 200 BPM (the rule catches those). It reads a tempo from speech, so the podcast skip stays.
- **Speed.** 0.61 s a song on the RTX 5080 with 165 MB of graphics memory, against 5.6 s on one CPU core. 61% of the GPU time is FFmpeg reading the windows.

## Genre

300 songs (seed `musimo-bakeoff-20261019`, at least 15 per big tag). 279 have a tag that maps to a broad genre in [genre mapping](genre-mapping.md).

- The model agrees with the tag's broad genre in its top 3 on 267 of 279 songs. The 7 it flags make a short review list.
- Pop and R&B match Discogs' taxonomy worst (Pop 7 of 19 top 1, R&B 5 of 18).
- It calls speech over a beat music: 8 A State of Trance voice clips came out Trap and House. Scores are not probabilities.
- Colin's own labels on 14 October had it tied with the tags ([genre label review](history/genre-label-review.md)).
- At a style threshold of 0.15, 38 of 300 songs span two or more parent genres, the real "mix" count.

## Licences

| Piece                                                  | Terms                                                            | Source                                                                                                                        |
| ------------------------------------------------------ | ---------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Beat This! code                                        | MIT                                                              | [LICENSE](https://github.com/CPJKU/beat_this/blob/main/LICENSE)                                                               |
| Beat This! weights (final0, small0)                    | MIT, per the README; it warns some training audio is copyrighted | [README, License](https://github.com/CPJKU/beat_this#license), [weights](https://cloud.cp.jku.at/index.php/s/7ik4RrBKTS273gp) |
| torch, torchaudio, einops, rotary-embedding-torch      | permissive (BSD, Apache, MIT)                                    | PyPI metadata                                                                                                                 |
| soxr (Beat This! resampler)                            | LGPL-2.1-or-later                                                | PyPI metadata                                                                                                                 |
| Essentia MTG models (discogs-effnet, genre_discogs400) | CC BY-NC-SA 4.0, commercial licence on request                   | [models page](https://essentia.upf.edu/models.html), [LICENSE](https://essentia.upf.edu/models/LICENSE)                       |
| Essentia library                                       | AGPL-3.0                                                         | [COPYING](https://github.com/MTG/essentia/blob/master/COPYING.txt)                                                            |

Beat This! can ship. Essentia is fine on a private server, but Musimo's MIT release cannot bundle it. The models' LICENSE file is titled "Attribution-NonCommercial-NoDerivatives" but links the BY-NC-SA licence, and neither model's metadata has a licence field. What Musimo ships is in [third-party notices](../THIRD_PARTY_NOTICES.md#song-analysis-licences).

## Not covered

- Energy. RMS is still not validated as intensity.
- Beat This! with its DBN, and small0 on the extra 61 songs.
- Which side is right on a half or double disagreement. That needs a listen.
- 781 A State of Trance voice clips under 90 s and 1,711 files under 60 s. `tempo-beat-v1` now skips files under 60 s.

## Method

- Windows: the three 10 s sections of `tempo-energy-v1` (10, 50, 90% of duration - 10) and 60 s centred on the middle. FFmpeg decoding copies the worker's rules.
- librosa: the worker's own `recipe.analyse`, run offline in `musimo-audio-worker:0.4.0`. It reproduced the stored rows 99 of 99.
- Beat This! 1.1.0, no DBN. BPM per window two ways: **median gap** (60 / median time between beats) and **steady gap** (60 / mean of the gaps within 12% of the median). The authors publish no tempo method. Song BPM is the median of the three sections, like v1.
- Essentia 2.1b6.dev1438, `discogs-effnet-bs64-1` embeddings into `genre_discogs400-discogs-effnet-1`. Style score is the mean over every 2 s patch of the 60 s window and the sections outside it. A parent genre's score is its best style's. Tags go through Musimo's own `tag_profile` (`backend/library/genres.py`).
- Agreement: same within 2 BPM; half or double within 2 BPM of half or double the reference.
- Limits: 2 GB, no swap, one CPU, read-only root, music and models, UID 1000, no network, its own compose project. The GPU run had 2 CPUs and 4 GB.

To rerun, check the music drive letter first, then from the repository root:

```powershell
$env:BAKEOFF_MUSIC = 'M:/Media/Music'
powershell -File experiments/analyzer-bakeoff/harness/chain.ps1
```

`chain.ps1` exports the sample from the trial stack's DB copy, queries Deezer, builds both images, runs the six jobs one at a time and writes `runtime/analyzer-bakeoff/results.json`. `-Steps` picks a subset. Package versions are pinned in the Dockerfiles. Download the models by hand into `runtime/analyzer-bakeoff/models/` and check them:

| File                                          | SHA-256                                                            |
| --------------------------------------------- | ------------------------------------------------------------------ |
| beat_this/final0.ckpt                         | `8c328b45f59d8dd3dff219253ff6a8d6482be57d0133a29140e2febbf8eb8331` |
| beat_this/small0.ckpt                         | `6074be2c4d490c5f6101fcc374a1ec72ae93456e23bb6019783b849f5dc7d47b` |
| essentia/discogs-effnet-bs64-1.pb             | `3ed9af50d5367c0b9c795b294b00e7599e4943244f4cbd376869f3bfc87721b1` |
| essentia/genre_discogs400-discogs-effnet-1.pb | `3885ba078a35249af94b8e5e4247689afac40deca4401a4bc888daf5a579c01c` |

The fresh-song GPU check lives in `experiments/analyzer-bakeoff/gpu/`, with its image in `images/beat_this_gpu/`. It needs Docker with NVIDIA GPU support. Outputs go to the ignored `runtime/gpu-test/`:

```powershell
# 1. candidates, read-only from the trial copy (start the trial musimo service first)
docker cp experiments/analyzer-bakeoff/gpu/export_candidates.py musimo-tempo-trial-musimo-1:/tmp/
docker cp runtime/analyzer-bakeoff/sample.json musimo-tempo-trial-musimo-1:/bakeoff-sample.json
docker exec musimo-tempo-trial-musimo-1 sh -c "python -I /tmp/export_candidates.py 600 > /tmp/candidates.json"
docker cp musimo-tempo-trial-musimo-1:/tmp/candidates.json runtime/gpu-test/candidates.json
# 2. the first 100 with a Deezer BPM (host, network)
uv run --no-project python -I experiments/analyzer-bakeoff/gpu/deezer_pick.py runtime/gpu-test
# 3. analyse, no network, read-only music, models and code
docker build -t musimo-gpu-beat-this:1 experiments/analyzer-bakeoff/images/beat_this_gpu
docker run --rm --gpus all --network none --read-only --tmpfs /tmp:size=512m,uid=1000,gid=1000 `
  -u 1000:1000 --cpus 2 --memory 4g --memory-swap 4g `
  -v M:/Media/Music:/music:ro -v ${PWD}/runtime/analyzer-bakeoff/models:/models:ro `
  -v ${PWD}/experiments/analyzer-bakeoff/harness:/harness:ro `
  -v ${PWD}/experiments/analyzer-bakeoff/gpu:/gpu-code:ro -v ${PWD}/runtime/gpu-test:/gpu:ro `
  -v ${PWD}/runtime/gpu-test/out:/out --entrypoint python musimo-gpu-beat-this:1 `
  -I /gpu-code/run_gpu.py final0 cuda /out/final0-cuda
# 4. score
uv run --no-project --with numpy python -I experiments/analyzer-bakeoff/gpu/score_gpu.py runtime/gpu-test
```

The full tables (window comparison, per-tag agreement, thresholds, the ten biggest disagreements, CPU resources) are in this file's git history. The raw numbers are in `results.json`.

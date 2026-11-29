# Audio analysis

Why Octive measures tempo with Beat This!, why file tags stay the genre, and why no sound embedding shipped. Decided between 14 and 20 October 2026. The live contract is [song characteristics](../audio-profile-spec.md).

```
candidate          measured                                 outcome
MFCC similarity    641 MB peak, 4 to 24 h full scan         not shipped
CLAP embedding     1.4 GB peak, 8 to 48 h full scan         not shipped, dropped for genre
EffNet genre       tied with the file tags                  flag-only tag check, not built
librosa tempo      12 distinct BPMs on 99 songs             too coarse (tempo-energy-v1)
Beat This! tempo   63 of 84 songs match Deezer (librosa 40) shipped as tempo-beat-v1
```

## Decisions

**No sound embedding yet.** MFCC and CLAP were both measured under the 2 GB, one-CPU cap. Peak memory was 641 MB against 1,412 MB. The full-scan estimate was roughly 4 to 24 hours against 8 to 48. Neither shipped, because no 100-song neighbour listen has passed. CLAP stays a candidate for "more like this". An embedding recipe needs a checkpoint, a licence Musimo can ship, a sampling recipe and that listen.

**File tags stay the genre.** Against Colin's own labels, exact-set scores (development, held-out) were:

| Source | Development | Held-out |
| ------ | ----------: | -------: |
| Tags   |        6/15 |     7/13 |
| EffNet |        9/15 |     5/13 |
| CLAP   |        2/15 |     2/13 |

CLAP was dropped for genre. EffNet was tied with the tags. The real gap was not audio at all: the bot matched genre words as exact strings, so "hip hop" found nothing. The fix was tag normalisation, broad genres over the raw tags ([genre mapping](../genre-mapping.md), `backend/library/genres.py`).

**Tempo uses Beat This!** librosa's tempo can only take a few values at its hop, so trance at 138 and techno at 145 read the same. Beat This! (`tempo-beat-v1`, `worker/audio_worker/beat.py`) reads them apart. Its "sure" rule keeps a BPM only when two or more sections agree with the 60-second window within 2 BPM, at 200 BPM or less. An unsure song keeps its energy and gets no tempo. The rule does not catch half or double time, so Octive allows for it when energy agrees.

**EffNet as a flag-only tag check.** The bake-off decided EffNet could flag tags that look wrong, never overwrite them. It is not implemented.

**Essentia cannot ship.** The Essentia library is AGPL-3.0 and its models are CC BY-NC-SA 4.0 (non-commercial). Musimo's MIT release cannot bundle either. Beat This! is MIT, code and weights.

**Energy stays off.** Energy is loudness, and this library is mastered about equally loud, so it does not tell calm from intense. The `audio_energy` setting keeps energy words off until a perceived-intensity measure exists.

## Sources

- [Analyser bake-off](../analyzer-bakeoff.md): tempo and the genre check, with the harness.
- [Audio-analysis trial](../history/audio-analysis-trial.md): MFCC and CLAP resources.
- [Genre trial](../history/genre-analysis-trial.md), [genre label review](../history/genre-label-review.md) and [independent review](../history/genre-trial-review.md): the genre scores and the tag finding.
- [Song analysis runs](../history/song-analysis-runs.md): the 100-song runs on the live library copy.

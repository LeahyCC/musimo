# Music bot and audio indexing

Why the music bot and the audio worker are built the way they are. What is left is in the [roadmap](roadmap.md#music-bot-and-audio).

```text
Music files -> tag index ---------------------------+
                                                    |
Music files -> limited audio worker -> profiles ----+-> search -> preview -> playlist / queue
                                                    |
Chat -> local Ollama model -> validated plan -------+
```

## Status

- The bot ships over the existing tags, with preview and confirm, names, edits and duration modes. How it works for a listener is in [the music bot page](music-bot.md). The contract is in [the music bot API](music-bot-api.md).
- Audio indexing shipped: profiles in SQLite, a leased worker in its own container and the [Song analysis page](audio-profile-spec.md). Tempo (`tempo-beat-v1`) can be switched on there. Energy stays off.
- The October genre trial is in [history](history/genre-analysis-trial.md). Its held-out labels must not become tuning data.

## Agreed choices

- Ship the bot over existing tags first. Audio evidence comes later and only after a listen.
- Keep SQLite. No second database or vector store.
- Ollama runs at a configurable address, on this server or another machine on the network. Musimo never downloads a model or requires one.
- One schema-constrained request turns the chat into a search plan. The backend validates it and resolves real song ids. Model-written SQL, paths or invented tracks are never accepted. Song tags and lyrics are data, not instructions.
- The browser owns live playback. A cancelled, timed-out or superseded request cannot change it.
- Explicit exclusions are enforced. Too few matches are reported, never filled by breaking a rule.

## Ollama request options

From `backend/library/bot_ollama.py`:

- Every chat sends `keep_alive: "60s"`.
- `num_ctx` is the model's own context from `/api/show`, capped by the `music_bot_context_cap` setting (default 32768). When the model names none, 8192 is sent.
- `think: false` is sent only when `/api/show` lists boolean `false` in `thinking.values`, or lists the `thinking` capability with no `thinking` metadata. Models with only named levels keep thinking.

## Model choice

[V2 gates](v2-gates.md) decides it. Stock `llama3.1:8b` is the baseline. Candidates are 9B to 12B instruct models Colin installs, each run once against the sealed suite. No default model is picked.

## Audio worker limits

- One worker, one song at a time, no swap. The CPU worker (`--profile analysis`) defaults to 2 GB and one core. The GPU worker (`--profile analysis-gpu`) defaults to 4 GB and four cores. Both are set in `compose.yaml` through `MUSIMO_WORKER_MEMORY` and `MUSIMO_WORKER_CPUS`.
- Music is mounted read-only. The worker never opens SQLite; FastAPI owns every write.
- A full scan starts only after that recipe's listen has passed ([listen gate](audio-profile-spec.md)).
- Limits are never raised silently for a model that does not fit.

## Later features

Voice chat, DJ narration, lyric transcription, permanent taste memory and endless radio queues.

## Where the detail went

The engine boundary, proposals and commit, shown-song memory, duration modes and proposal edits are in [the music bot API](music-bot-api.md) and [architecture](architecture.md). The review evidence is in [history](history/music-bot-finish-review.md). The decision record is [decisions/music-bot.md](decisions/music-bot.md).

# Decision: the music bot only proposes

The music bot turns words into a list of songs. It never plays, queues or saves on its own. The player and SQLite own playback.

```
chat -> Ollama -> search plan -> service checks it -> real song ids -> preview
                                                                          |
                                               you press Play, Queue or Save
                                                                          |
                                     browser player applies it, SQLite stores it
```

## What was decided

- **The bot proposes, the player decides.** A result is a stored proposal. A queue commit returns a `ready_for_player` receipt and the browser applies it, because the browser owns live audio (`backend/library/proposals.py`).
- **The model is never trusted.** It fills a schema-checked plan. The service resolves real ids. It never accepts SQL, paths or invented songs.
- **The service enforces exclusions.** An excluded artist never matches (`_matches` in `backend/library/bot_select.py`), and a shortfall never relaxes an exclusion. Until 0.5.1 the service also merged follow-ups itself (`merge_plan`), so leaving a name out did not withdraw it. That rule is gone: the model now answers with the whole filters of a follow-up, built from the stored proposal it is shown.
- **Albums and leaving out a genre are filters.** The 2A held-out run on 8 December 2026 showed two things the bot could not say: an album ("play the one from Low Tide" searched for an artist called Low Tide) and a genre left out ("no podcasts", "anything except rock" were refused). Colin decided both that day. Albums: "Add an album filter". Leaving a genre out: "Yes, build it". Contract version 7 has `albums` and `exclude_genres` (`backend/library/engine_contract.py`). A left-out genre reads names the way `genres` does, so "no hip hop" leaves out exactly what "hip hop" finds, and like an excluded artist it is never relaxed. The model is not told which names are albums; the server moves an album the model filed as an artist (`to_intent` in `backend/library/interpreter.py`). There is no `exclude_albums`, because nobody asked for one.
- **Hard ceilings.** A selection, proposal or queue holds at most 500 songs (`SELECTION_LIMIT`, `backend/library/engine_contract.py`); more is refused, never cut. A total-length search looks at the first 600 playable songs and at most 50,000 steps (`CANDIDATE_CAP`, `WORK_LIMIT`, `backend/library/duration.py`). The old 5,000-candidate ceiling on library searches was removed in 0.5.0.
- **Ollama options.** Every chat sends `keep_alive: "60s"`. It sends `think: false` only when `/api/show` says the model allows it. `num_ctx` is the model's own context, capped by `music_bot_context_cap` (default 32768).
- **Stale queue saves lose.** Each browser starts a writer (`POST /api/player/queue/writer`), which bumps a writer epoch. A save carries that epoch and a sequence number. SQLite rejects a save from an old epoch, or one whose sequence is not higher than the last, in one statement (`write_play_queue`, `backend/core/playlist_records.py`).
- **Undo is local.** It lives only in the open browser tab. It keeps the shuffle deck (seed, cursor, total) and the unshuffled order, and refuses if the queue changed after the bot's edit (`frontend/src/features/player/player.tsx`).
- **No default model.** The 22-case corpus that passed 22/22 is small and was partly used for prompt work, so it proves nothing general. [V2 gates](../v2-gates.md) sets the bar a model must clear.

## Sources

- [Original review](../history/music-bot-review.md), [review fixes](../history/music-bot-review-fixes.md) and [finish review](../history/music-bot-finish-review.md).
- [Music bot and audio indexing](../ai-music-plan.md) and [the music bot API](../music-bot-api.md).

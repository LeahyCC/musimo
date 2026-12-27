# Changelog

## 1.0.1 (2026-12-27)

### Deezer account

- Play works on a Deezer song while library downloads run. A download held the account for its whole file, so with a download queue Play said "The Deezer account is busy" nearly every time. The account is now held for about a second per song.
- A Deezer song that is loading says so: a spinner on the play button and on the song's row, and "Loading from Deezer…" in the player. Pressing the button cancels.
- Play asks for a Deezer song again after it was cancelled or Deezer was busy. The button did nothing before.
- Skipping or cancelling a Deezer song stops its download. It used to run to the end and slow down the next one.
- The next Deezer song in the queue is fetched a few seconds into the playing one instead of in its last minute.

### Memory

- Musimo needs far less memory for a large library, most of all while songs are arriving. It kept a full copy of the library for each listener name plus one spare, and held the old copies while it built new ones after every download. There is now one shared copy, each name keeps only its own play counts and favourites on top, and the old copy goes before the new one is built. In a test with 56,000 made-up songs and two names, browsing went from 782 MB to 265 MB, and the peak while songs arrived from 2.4 GB to 380 MB. Pages opened just after a download come back about three times faster

## 1.0.0 (2026-12-27)

### Visualizer

- The visualizer has 465 presets, up from 107: every butterchurn pack, not only the base one. The other packs are fetched after the stage starts drawing (about 600 KB gzipped in all), so the first picture is no slower. Mixes of one preset say which they are in the picker (`Hurricane Nightmare (Relief Mix)`).
- Change with the music picks from all of them. Each preset is filed as calm, middling or loud by watching it draw against a drum loop: how much the picture moves, and how much of that lands on the kick. Three of the 465 drew black when watched and are left out, so the music has 462 to pick from. Presets the music picks from, in Your settings, keeps it to the base pack's 105, which is all it picked from before. Those keep the piles they were first given, from a count of how often their equations read the bass.
- Two presets at once. The layers button on the preset bar, `T`, or Your settings shows the chosen preset and the one before it together, split along a shape. Each change brings a new preset in and lets the older one go, and Mix sets how much of the picture the chosen one takes. Two presets cost about as much to draw as both do alone.
- A melt between presets now follows one of fifteen shapes (wipe, circle, diamond, clouds, curtain, blinds, columns, checkerboard, spiral, clock, rings, corner, cross, star, waves), a new one each time or one chosen in Your settings. A new one each time picks from the seven soft ones (wipe, circle, diamond, clouds, spiral, rings, waves); the rest come up only when chosen. With two presets showing, New split (the dice button, or `R`) draws the line between them again.
- A pair of presets can be saved with the bookmark button, with its mix and split. Saved pairs head the preset picker and are kept in the browser.
- Song title on a new track, off by default, flies the title across the visualizer when a song starts.
- Four presets that never drew are left out: two stop while they load and two only draw black. One of them, `Flexi + Martin - astral projection`, was in the base pack, so choosing it used to do nothing.
- Three presets that draw black in Chrome and Edge on Windows are left out too: `Geiss - Spiral Artifact`, which was in the base pack, `beta106i - Burning Form` and `martin - shifter - armorial bearings of robotopia`. They draw where the browser does not use Direct3D, but are out for everyone. A browser that had one chosen starts on the default, and a saved pair that used one is dropped.
- The command palette has Two visualizer presets at once, New visualizer split and Save this visualizer pair.
- Change timing, in Your settings, picks how the preset changes with the music. Classic is what it did before and stays the default. Follow the song reads the song's parts from its waveform (quiet, build, full, where the drops are) and finds the beat from the whole sound, not only the bass: a new picture when a part starts and every 8 bars, a new split every 4, nothing during a build, a hard cut on the drop, and a slow drift where there is no beat. It makes the same changes at any volume.
- Mix moves (Pulse or Sweep), Split moves and Speed follows the music move the picture between changes. All three are off by default and stay off with reduced motion. Pulse never pushes more than twice a second.
- Record a visualizer trace, in the command palette, records what the visualizer hears and does. `M` on the stage marks where the picture should have changed, and stopping saves a file that can be played back through either detector.
- The older detector hears a beat in held low notes (a pad with no drums changes every second or two late in a song) and paces by how far through the song it is, so a fading outro changes fastest. It is unchanged; `docs/visualizer.md` has the measurements.

### Music bot

- The music bot checks its own answer before it searches. After a valid first answer it makes one more model call that goes through what you asked for, one thing at a time, and returns the corrected answer. It continues the same chat, so the model reuses its cached work, and the first answer stands if the check fails. On the sealed practice set `gemma4:12b-it-q4_K_M` went from 76 to 80 of 89 on hard constraints (85.4% to 89.9%) and from 82 to 85 on action and scope, the same in two paired runs, with no case lost there or on the 150 development cases. It costs about half a second a chat (warm median 0.58 s to 1.13 s on gemma). `qwen3.5:9b` gets nothing from it. Four other designs were tried and left out; the runs are in the suite README. The eval's `truncated_history` fault no longer cuts a second call's request away (#179)
- The bot sorts a name the model filed in the wrong place the same way from every side. A song title filed as an artist or an album is now that song, where it used to get a one-choice "Which do you mean?" or a search that found nothing. A title several songs share is that one song when the artist or album beside it in the same answer fits only one, where it used to ask which version. An artist filed as an album is that artist, and an album filed as a song with its artist is that album. A name that is what it was filed as never moves. On the 2A development cases `gemma4:12b-it-q4_K_M` scored the same before and after (97.9% on action and scope and on hard constraints, the same three cases failing) (#179)
- A refusal or a question from the model is no longer changed by the scope it names. A refusal sent with scope queue and no queue came back as "There is no upcoming queue to search" (#179)
- One 2A practice case was reworded after a blind audit found it open to two fair readings, and the practice set was sealed again. No other case changed (#179)
- The 2A interpreter suite has a practice set: 100 new cases, written by a session that does no prompt work, with nine truly ambiguous. Prompt work can run it as often as it likes with `--split practice` and learns only the score: the report keeps each case's id, failed checks, action, scope, error code and timings, never what a case or a reply said, and the run prints how many cases failed each check. Only the held-out run passes a model. Every report name now holds its split (#179)
- An artist name with a leading "the" that is no artist, where the name without it is one, now loses the "the", as album names already did. This covers an artist in the filters or left out, a named song's artist and a bare name. Asked for "a song by the Paper Lanterns" when the band is filed as Paper Lanterns, the search used to find nothing or ask "I couldn't find ...". An artist whose name really starts with "The" keeps it. On the 2A development cases `gemma4:12b-it-q4_K_M` scored the same before and after (98.6% on action and scope and on hard constraints) (#179)
- The 2A prompt was frozen at `f488a05` on 9 December 2026 and both candidates ran the new held-out set once. Both failed. `gemma4:12b-it-q4_K_M` now passes action and scope on unseen cases (96.0%) and still fails hard constraints (82.0%) and the hard gate. The numbers are in the suite README. The cases stay sealed (#179)
- The chat prompt reads more requests right. A decade sets both years and "the 90s" is never 90 seconds, a follow-up's new decade replaces both years, "not played this week" leaves out recent plays without asking for never-played songs, "calmer" sets only the energy comparison, "the X one" picks from the open list and "queued" from the queue, and "lose the second one" removes that song. A name that is only part of an artist's name or a song title ("Delta") now gets "Which do you mean?" where the search found nothing. On the 2A development cases `gemma4:12b-it-q4_K_M` went from 95.3% to 99.2% on action and scope and from 92.2% to 99.2% on hard constraints, with no constraint dropped (it dropped three); `qwen3.5:9b` stayed at 89.1% and 85.3%. Fourteen development cases (d081 to d094) test the new rules in other words. The prompt grew by about 600 characters (#179)
- The 2A interpreter suite has a sealed held-out set again: 56 new cases, written and labelled by a session that does no prompt work, with five truly ambiguous as before. Two new tests keep it blind: no held-out request may repeat a development one, and the chat prompt may not hold the wording of one. A failure in any test that reads the set names only the case id and the check, and a held-out run turns logging off (#179)
- The 2A interpreter suite is version 2: one development set of 136 cases. The 56 held-out cases were opened after both models failed them on 8 December 2026, so they are development cases now, with seven labels fixed (h003, h004, h019, h047, h053, h054, h056). A new test replays the answer each label describes through the eval's own path, with no model, and fails on a case that no model could pass. One more label was fixed after that: h047 wanted a song the request only describes, which no model can name, so it now expects a search for the artist, and the suite test fails any label whose named song is neither said in the request nor shown to the model. No pass mark, prompt or scorer rule changed (#179)
- The bot can leave a genre out and play an album. "No podcasts" and "anything except rock" used to be refused; they now search with `exclude_genres`, which reads a name the way `genres` does, so "no hip hop" leaves out exactly what "hip hop" finds. "Play the album Deep Water" searches `albums`, and with an artist it is that artist's album. A bare album name, or one the model files as an artist, is searched as that album when the library has exactly one by that name; an artist of the same name wins. An album search is not cut to two songs per artist. With a song playing, "more from this album" uses its album, which the model now sees. Each new filter has a chip on the card, removed the way an artist chip is. The contract is version 7; an intent or stored proposal without the new keys reads as before and the engine version stays 5. A name both asked for and left out (an artist or a genre) is now a question in chat and `invalid_intent` on the intent route, where the search used to find nothing. The development split gained eight cases for the two filters, and the before and after runs are in the pull request (#179)
- The old search-plan chat path is gone, with its prompt and the `music_bot_legacy_chat` setting. It was kept for one release in 0.5.0 and was off by default. A saved value from an older install is ignored, and `MUSIMO_MUSIC_BOT_LEGACY_CHAT` no longer does anything. The prompt and schema the model sees are unchanged (#179)
- A chat request's `generation_seed` repeats a library search again, as the API docs say. The interpreter path dropped it and drew a fresh seed.
- A browser's `previous` plan is still read when no proposal is stored, so a follow-up to a search that found nothing keeps its filters.
- A follow-up to a search that found nothing keeps that search's filters, its total length included, even when an older list is stored. It used to take the older list's filters, and "add a song" changed that list although it was no longer on screen. A refinement that found nothing can still be tried again on the same list (#179)
- The search filters are written once, in `SearchFilters` (`backend/library/engine_contract.py`). The intent, the set the model fills in and the chat's `plan` are built from it, and the bot picks songs from the intent's filters where it used to copy them into a second model first. The same request picks the same songs, stored proposals load as before, and the prompt and schema the model is sent are byte for byte the same. Only a hand-made `plan` sent to `POST chat` or `POST validate` is read differently: a filter it leaves out is the empty filter where the request was refused, and a blank artist or genre name is refused where it matched every untagged song. `docs/music-bot-api.md` lists the places a new filter touches (#179)
- The last rules of the old chat plan are out of the code: the follow-up merge (`merge_plan`), the plan's own way to add songs, its suggestions, and the scope override inside `Selector.resolve`. No route reached them. The `plan` on the wire keeps its keys, and the same request gets the same answer (#179)
- The chat now sits above the engine in the code. `MusicBot` (`backend/library/music_bot.py`) is only the chat. The song picking it carried is `Selector` in `bot_select.py`, and the engine and the proposals are built on that. The chat used to import the engine inside functions, on 17 lines, because the engine imported the chat. Every import is now at the top of its file and points down. The routes, the songs picked, and the prompt and schema the model is sent are byte for byte the same. Code that builds a bot by hand now writes `MusicBot(Selector(store, player), client)`. `docs/music-bot-api.md` has the list of files (#179)
- "More like this" with no sound analysis no longer fails with an error when the song's genre tag or artist name is longer than 120 characters, or it has more than ten genres. The similar songs come back, matched on the whole tags. The reply's `plan` then lists none of those names, and Play this song reads them from the reference song again (#179)
- The chat prompt is rewritten for the 2A development cases. It says which action to pick first, lists every filter with its empty value and gives one rule for each kind of request. Every example in it is invented: the old ones used wording, artists and titles from the eval's own cases and library, and a test now refuses that. On the development split `gemma4:12b-it-q4_K_M` goes from 86.8% to 97.1% on action and scope and from 79.4% to 97.1% on hard constraints, asks on no clear request (was 6.3%) and passes all five quality marks. `qwen3.5:9b` still misses three of them. The prompt is 2,077 characters longer (6,331 to 8,408), so at an 8192 context fewer shown songs fit beside it. No held-out run has been made (#179)
- The schema sent to the model requires every filter key, and `scope`. Ollama keeps an answer to the schema's key order, and a model that could skip keys wrote them in the order the request said them: for "favourites from the 70s" it wrote `favourites`, could not go back for the years and dropped them. `limit` may be null, read as no limit.
- The model writes each song's length as `song_length`: a word (`under`, `at_most`, `at_least`, `over`) and the round number of seconds. The server turns it into `min_seconds` and `max_seconds`. Left to work out the inclusive second, the models were a second out on some runs ("under 10 minutes" came back as 600 on one run and 599 on the next). The intent, the stored proposal and the reply's `plan` are unchanged, an answer in the old shape is still read, and a follow-up is shown the earlier lengths as `song_length`.
- A pause, resume or skip that the model answers with a scope is no longer refused. "Skip this one" came back with scope `queue`, the queue's songs went on the intent and the engine refused the skip.
- A bare name the model files as a song title, which is no song's title but is exactly an artist's name, is searched as that artist. "Play" with an artist's name used to answer that the song could not be found.
- The interpreter eval's temporary library now has a measured row for every song, with a fixed made-up tempo, energy and sound vector. It had none, so a case that turns an audio recipe on had a correct "calmer than this" refused by the engine and failed for every model. The requests sent to the model are byte for byte the same. Runs from before 8 December 2026 score those cases as refused (#179)
- The local benchmark (`scripts/music_bot_benchmark.py`) expects what a chat reply sends today. An hour is a `total_length`, not a `target_seconds`. "Add another song" and "remove that artist" act on a stored proposal, as they do from the page, and an add is read from the stored revision instead of the plan's `add_count`, which is always 0 (#179)
- When the model's answer cannot be used, the one repair call now sends the request again with the same schema, the refused answer and the rule it broke, and may write 400 tokens where it had 1,200. It used to see only the broken answer, with no schema to hold it. Shown a broken answer on its own, `qwen3.5:9b` wrote the schema back out until the limit (6.2 s), and `gemma4:12b-it-q4_K_M` turned it into a search that had lost the lengths the person asked for. Both now fix all eight kinds of broken answer tried, in 0.6 to 1.1 s. An answer that was cut off at the token limit gets no repair call and is answered straight away. The first request to the model is byte for byte the same, there is still at most one repair, and a bad answer still searches and plays nothing (#179)

### Library pages

- The Tracks page shows every song again. In Classic, and on a phone in either layout, the list was cut short by the height of what sits above it, so the last few songs could not be reached and a library of four songs looked empty. Albums and Artists had the same mistake, which left the last row without its space at the bottom.

### Library scan

- Poll mode walks the music folder once per interval. It used to run two walks, a file poll and a half-hour scan, and both ran together at startup. `MUSIMO_POLL_INTERVAL_SECONDS` now sets the only scan, counted from the end of the last one, so an interval above 30 minutes really means fewer scans. The default is now an hour, up from five minutes, because one walk of a large library over Docker Desktop can take over four minutes. A value already in your `.env` is kept, so remove or raise an old `300`. Settings shows each one as a scan. Native mode is unchanged
- Stopping Musimo during a walk in poll mode no longer waits for the walk to finish. On a large library Docker ran out of patience and killed the app (exit code 137)

### Known limitations

- There is no built-in login. Keep Musimo on your own network or behind a proxy with a login.
- In poll mode, a song you add or delete outside Musimo shows up at the next scan, up to an hour later by default. Docker Desktop on Windows needs poll mode, because it does not pass on every file change.
- One scan of 56,035 songs on a hard drive through Docker Desktop took about five minutes. With that library, Musimo used about 830 MB of memory at rest and about 2 GB while a batch of downloads ran. 1.0.1 needs far less.
- The ARM image is built for each release but has not been measured on real ARM hardware.
- The Now Playing popout needs Chrome or Edge on a desktop.
- A catalog result does not mean a full-quality download exists, or that you may keep one.

## 0.5.1 (2026-11-28)

- The schema sent to the model leaves out every filter whose analysis is off: tempo and energy with no tempo recipe, energy with `audio_energy` off, and `filters.sound` with no text-aligned embedding. Models filled those keys anyway, so a plain search came back refused. The prompt still tells the model to answer unsupported for those requests, and with the key gone that prompt line is the only thing steering it; a reply that sends an off filter anyway is still refused.
- When a model reply fails validation, the server log keeps the reason at debug level. The interpreter eval saves the reason and the raw reply (cut to 1000 characters) on dev runs. Held-out runs keep only the error code.
- `docker compose up` now only pulls the released image. Building from source moved to `compose.build.yaml` (`docker compose -f compose.yaml -f compose.build.yaml up -d --build --wait`), which tags the build `musimo:local`, so a local build no longer takes the `ghcr.io/leahycc/musimo` name.
- Docs: the database version in `docs/architecture.md` (15), the worker image in `docs/testing.md` and the web image's Python version in `worker/pyproject.toml`.

## 0.5.0 (2026-11-28)

### Ready-made image

- Each release is published as `ghcr.io/leahycc/musimo`, for Intel/AMD and ARM, so installing is one `docker run` with no clone and no build. `compose.yaml` names the same image, and `--build` still builds it from source.

### Music bot chat and Ollama

- The music bot asks Ollama for the model's own context size, read from the model, up to 32768 tokens (the new `music_bot_context_cap` setting). It used to send 8192 on every chat and 4096 on the repair try, so a 64K model reloaded at 8K and refused a long chat with "the prompt is longer than the context length". When a chat would still not fit, the bot leaves out older shown songs, then upcoming songs, then the oldest messages, and keeps your request.
- Asking for more like this, or calmer or faster, with nothing playing now gets a question back (which song to base it on) instead of a refusal. Naming a song in the answer, or in the request ("calmer than Night Bus"), uses it as the song to compare with.
- When Ollama refuses a request, the chat says why in Ollama's own words, and the server log has the details.
- The interpreter eval (`scripts/interpreter_eval.py`) runs again without `MUSIMO_MUSIC_BOT_CONTEXT_CAP=8192`: it pins the context cap to the frozen 8192 gate in its own temporary settings and records the cap in the report. A wrong `num_ctx` still stops the run, and the message now names the size sent and the size expected.
- The chat prompt now says how to answer "without X" or "not by X" for an artist (exclude that artist), a bare title that could be several songs (name it and the server asks which), "more like this" with nothing playing and "make it longer" with no length (ask a question), and an hour of short songs (leave target_seconds at 0). Local models used to call all of these unsupported.
- The interpreter eval report keeps each reply's summary, refusal reason and error code beside its action, and the Markdown report shows them for failing cases (cut to 300 characters), so a failure can be read instead of guessed. On the held-out split the Markdown shows only the error code.
- Test Ollama connection suggests `http://host.docker.internal:11434` on Docker Desktop when the address is 127.0.0.1 and Musimo runs in Docker, where 127.0.0.1 is the container itself.

### Playback

- Shuffle now mixes the queue once and plays it in that order, so every song plays once. It used to jump to a random song each time, which skipped some songs, played others twice, and made songs drop out of Up next. Switching shuffle off puts the order back.
- Play all always plays in order and turns shuffle off. With shuffle on it used to shuffle as well, the same as the Shuffle button beside it.
- The first part of the next two songs (4 MB) is fetched ahead while the current one plays, so the player starts them from the browser's cache and a slow or busy server no longer holds them up. A Deezer song coming up next is prepared on the server ahead of time, one prepare at a time, once the playing song is in its last minute (a prepare can't be stopped, so starting it earlier made a skip wait behind it). A prepare that hangs is given up on after two minutes. Nothing is fetched ahead when the browser asks to save data.
- Requests that wait for the database no longer freeze the server while a scan or download holds it. That covers stream and account file lookups, the name check on each request, the names list, scrobbles, shuffle, artist favourites and playlists. A song already playing keeps playing, and a request that needs no database answers as usual. A request that needs the database itself, such as looking up a new stream, still waits its turn; the fetch-ahead of the next songs is what covers the gap. A stream that fails is never kept by the browser, a range past the end of the file included.
- When the connection to the server drops under the playing song, the player loads it again from where it stopped, up to three times, waiting a little longer each time, instead of skipping it. While it waits, the play button in every layout shows a spinner. A song that was paused stays paused, and one that keeps failing stops on that song, playing or paused, with a "Press play to try again" message that has its own Play button, instead of being skipped. A reload no longer saves the queue at the start of the song.
- "Couldn't save the queue to the server" shows once until a save goes through, rather than coming back after every save while the server is unreachable. The strip in Up next, in the Room dock and on the Now Playing page, stays up until a save lands. Any save that goes through, timed or Retry, clears the strip and the toast.
- A toast with a Retry button is no longer pushed out by a run of other toasts, so a save that failed during an outage is not left unsaid. A save that fails while storing a Deezer song now shows the strip and the toast on the timed saves too, not only after an edit.
- On the Room's bottom bar, the Up next button shows a warn dot while the queue is not saved. Retry reads "Saving…" and waits while its save is out, instead of letting it be pressed again.
- The Room dock's artist line puts a middle dot between artist and album, as Classic's footer does.

### Delete

- Songs, albums and artists can be deleted from the library. Files move to a `.musimo-trash` folder in their library folder, not erased.
- Settings shows how big the trash is and can empty it. A track in the trash is not downloaded again until the trash is emptied.
- Delete from library is in the ⋯ menu everywhere, including artist cards, the artist page and album cards that group several editions.
- Settings can empty the trash after 30 days on its own. It is off by default.

### Seek bar

- The waveform is coloured by frequency, like DJ software: bass red, mids green, highs blue. Each bar shows which band is above its usual level for that song, so drops go red and hat-only breakdowns go blue. What is still to play is faded.
- The waveform shows how loud each part of a song is instead of its loudest sample, stretched to that song's own range. It was nearly solid for most songs, because mastered music hits close to full volume almost everywhere. Saved waveforms are worked out again the next time a song plays.

### Artist page

- The popularity chart is gone. It squeezed Top songs into a sideways scroll, and its summary named an album's play total as if it were one song's. Top songs now takes the full width, and each play count has a bar beside it scaled to the most played song.

### Song analysis

- A Song analysis page (Server settings, Music bot) measures tempo and energy with Beat This!, on an NVIDIA graphics card or the CPU, lets you listen to the fastest, slowest, loudest, quietest and doubtful songs at the exact sections measured, and switches the result on for Octive. Measuring 100 songs and the whole library are buttons; the whole library asks first and can be paused. Nothing is switched on or measured until you do it.
- The switch turns on tempo only. Energy words stay off behind the `audio_energy` setting, because loudness does not separate calm from intense music in a loud library. With it on, Octive allows for a tempo read at half or double when the song's energy agrees, lists those songs after the direct matches and says how many there were.
- Energy is taken from the loudest measured part of a song, not the average, so a quiet intro does not mark a loud song as calm.

### Names

- Pick a name to keep a queue, playlists, likes, play counts and the music bot's shown songs. The first name keeps what is already there. A later name starts empty, with their own Liked playlist. Music files, holdings, downloads and the one Deezer cookie stay shared. A name is not a password.

### Genre search

- A hyphen and a space are the same spelling, and `&` means "and". `dnb`, `drum n bass` and `drum & bass` mean drum and bass, which also matches Liquid Drum and Bass, Neurofunk and Jungle. `liquid` matches that liquid tag only. `trip hop` matches `trip-hop`.

### Deezer account playback

- Play a Deezer song from the signed-in account. Catalog rows say Play instead of Preview when a cookie is saved, Deezer account is on, and a live sign-in succeeds. That result is cached and reused from Diagnostics. A song already in the library plays the local file. The browser plays a Musimo address, and the cookie never reaches it. With the account-file command empty, Play is offered only when the saved file already plays. A free account that cannot play a full song, a country block, a removed or replaced cookie, or a busy account stays on Preview or says why. Removing or replacing the cookie stops an account stream. Play holds the cookie only while it fetches. Account songs join the Musimo queue and Musimo playlists. A heart writes to the liked playlist here, not on Deezer. Now Playing names the source Deezer account, Library, or Preview. History may say Played from Deezer. Spotify rows stay on Preview.

### Search catalog

- Add Spotify as a second search catalog beside Deezer. Search catalog defaults to Deezer. Spotify searches tracks and plays a preview when one exists. A download still uses the Deezer catalog. Album and artist pages stay on Deezer. A Spotify id is not a Deezer track id. A missing Spotify clip uses the iTunes fallback. Download resolves a Deezer track by ISRC when that recording carries the same ISRC, otherwise by artist, title and duration, and does not ask Spotify for audio. A different ISRC is not a match. No Deezer match leaves the preview playable and says No Deezer match for “Title” by Artist. A pasted Spotify link stays refused. The client secret is saved like the Deezer cookie: the page learns that credentials are saved, and the secret is not in settings replies (including a rejected save), job records, logs or diagnostics. `MUSIMO_SEARCH_CATALOG` seeds and locks the choice on first creation.

### Pasted links

- Remove Audiomack and TuneIn. The pinned yt-dlp still cannot read either site, and no later release has fixed them.

### Deezer account file

- Save the Deezer account file as it arrived. When the command is set, it runs on that file and the file is kept only when it plays. When the command is empty, a file that does not play fails that source and the next source runs.
- Schema 13 stores the title, artist, album, duration and art of a Deezer song kept in a playlist or the queue. Playback still uses the account.

### Phones

- Keep the popularity chart on the artist page. It stacks under Top songs when that part of the page is under 720px, so the dock and the rail no longer push it off the right edge.
- Stop the Listening room's Now Playing page scrolling into an empty gap under the controls. The tabs stay inside the art, and a large stage's tabs are only as tall as what they show.
- On a phone, the stage controls fade a few seconds after the last tap while music plays, so the picture is clear. A tap on the picture brings them back or hides them, and they stay while paused or while the preset sheet is open.
- On a touch screen, pick a visualizer preset from a sheet. It closes with the X, a tap on the picture, or a choice. Full screen fills the viewport even when the browser cannot fullscreen a canvas, which is a phone, and the way out stays on the picture.
- Keep the song playing when the phone locks. The audio elements sit outside the hidden player bar, and Safari is told the tab is playing music.
- Jump through Artists by letter from a strip down the right edge of a phone. A wide window keeps one row that scrolls sideways, and typing a letter jumps too.

### Phones, other computers and the dock

- Accept the app's own writes from a phone, another computer or a reverse proxy such as Tailscale Serve. The cross-origin check now trusts the browser's `Sec-Fetch-Site`, which a page cannot fake, and only falls back to comparing Origin with Host for browsers that do not send it. A page on another site is still refused.
- Keep Now Playing's stage controls on screen on a touch screen while music plays, so the visualizer switch and the preset buttons can be tapped. A tap used to hide them before it landed.
- Add a visualizer switch to the Listening room's dock. The dock's cover becomes the live visualizer, with the same choice, preset and Auto / Hold as Now Playing.
- Stop Classic's Now Playing stretching on a tall window: no gap under the art, and the Up next panel ends with the column.
- Give Home's Octive card an "Ask Octive" heading, so it lines up with On repeat beside it.

### Styled dropdowns

- Open every dropdown (Sort, Show, Genre, settings fields, download format and folder, visualizer presets) in a list that follows the theme, instead of the browser's own menu. Keyboard use is the same, and a phone keeps its own picker.

### Final check of the two layouts

- Walk every route in Classic and the Listening room at 1280x800, 390x844 and 360x800, dark and light. `e2e/themed-walk.spec.ts` and `e2e/a11y.spec.ts` now run each route in both layouts.
- Show the page name once in the Listening room. Downloads, Settings, Your settings and Diagnostics kept their own heading under the header's title; it is now for screen readers only.
- Keep focus on the chosen layout when it is changed from the keyboard in Settings, Yours, and label the two layout radios as a group.
- Announce the half of a theme that is on screen when Follow system is on, not the half last chosen for that family.
- Say "Ready to download" with the check counts, and not "All systems ready", on the Diagnostics banner when some checks are only notes.
- Name the Art / MilkDrop switch, not the Visualizer button, in the hint under Show on Now Playing when the Listening room is on.
- Show one toast, not two, when the queue cannot be saved in the Listening room, and take it away once Retry saves the queue.
- Raise the contrast of the song count under a playlist on the Listening room's Home in dark themes.
- Let `scripts/check.sh browser` take `MUSIMO_CI_PROJECT` and `MUSIMO_CI_PORT` from the environment, so two runs do not collide.
- Retake the README screenshots in Classic and add one of the Listening room.
- Show the MilkDrop visualizer in the README as a short animation.

### Search and catalog pages

- Restyle search and the album, artist and podcast pages for both layouts. Search has pill tabs, a top-result card (Classic) or banner (Listening room) showing how much of the best-matching artist is in the library with a button to get the missing albums, and status badges and download icons on every track row. The album, artist and podcast pages open with a hero showing a coverage bar of what is in the library, what is another edition, queued or missing, with the primary action and destination folder. The artist page now lists Popular, Albums and Singles & EPs, and its release filter starts on all releases. A podcast has "Download latest" for its newest episodes

### Music bot

- Choose how adventurous a library search is from the structured entry point (contract version 6): `filters.discovery` is `close` (lean towards the artists and genres of the reference, playing and open proposal songs), `balanced` (the default, today's selection exactly) or `explore` (lean towards songs not played in Musimo by artists not shown lately or in the open proposal). It only reorders songs that pass every filter and never relaxes one. A follow-up search on the same proposal keeps it until it is changed, an edit keeps it, and a refinement of a list refuses it. The summary says when explore ran out of unfamiliar songs. (#179)
- The chat has a Discovery control (Stay close, Balanced, Explore) next to Look in. It lasts for the conversation, Clear chat puts it back to Balanced, and a card made with Stay close or Explore says so. Left on Balanced, nothing it sends changes (#179)
- The plan in a chat or engine reply now carries `total_length`, so a length such as "an hour" is no longer lost when the page builds an intent from the plan. The legacy chat's request to Ollama is unchanged (#179)
- A bare "pause", "stop", "resume", "carry on", "skip" or "skip this" in the chat now answers with that action even when Ollama can't be reached, instead of a "Cannot reach Ollama" error. It no longer waits on the model at all, and the browser still applies it. A longer request such as "pause the hip hop", and any search or question, still needs the model and still shows the error when Ollama is down (#179)
- Keep a refined list usable after one of its songs is deleted. Refresh preview, Remove and a chat follow-up leave the deleted song out and say how many were dropped, where they used to fail every time (#200)
- Pin songs, replace the rest, add a song and remove one from a result card as edits of the same proposal. A library search shows a Pin toggle per song, Another set (Replace the rest while some songs are pinned) and Add a song, each a new revision the server picks, and Remove makes a new revision that keeps the song from coming back. A chat follow-up keeps removed songs out, and keeps pinned ones first when it is a library search. A preview refined elsewhere says it changed and offers Refresh preview instead of starting a new proposal, and an edit whose reply was lost is sent again with the same operation id while the chat waits. Refresh preview leaves a kept song that left the library out of the request and says so, and a kept song that cannot play is named and can be removed
- Edit a proposal's songs from the structured entry point (contract version 5): `POST /api/music-bot/proposals/{id}/edits` gives another set (the songs you pinned stay, in their order, and the rest are drawn again), adds up to N songs that fit the same filters, or removes songs and never draws them again in that proposal. The filters and length carry over untouched. Kept songs are not cut by the limit, a length target or the artist cap, and one that can't play is a named error instead of being dropped. A retried operation id returns the revision it made and adds nothing twice. New intent fields `filters.exclude_ids` and `context.keep_ids`, `pinned_ids` and `add_count`. "Less aggressive, keep the tempo" still needs energy measurements, which are off, so it is refused
- Store a length a broken file reports as infinite or not a number as unknown when scanning, and read one an older scan stored the same way. One such song used to make a chat fill to a length, or any reply listing it, fail with a server error. A fill to a length now skips it
- Keep the songs the chat has shown on the server instead of in the tab: the last three presented library results and at most 500 songs, for one default listener profile shared by every device, kept across restarts (schema 12, `bot_memory`, with a revision that rises on every change). A result is recorded once, when its card is shown, and never for a cancelled or superseded answer, a refinement or a question. Library searches read it, the engine snapshot names the memory revision it read so the same seed over another memory is another snapshot, and an approved proposal keeps the revision it was built with. Chat settings has Forget shown songs, which clears only this memory on every device and leaves play history, likes and playlists alone. Clear chat no longer clears it. It is suggestion memory, not a taste score, and the profile key is not authentication. The browser no longer sends `shown_ids`, and its `musimo.music-bot.shown` copy is removed. This is contract version 4: an intent that says 4 and omits `context.shown_ids` reads the memory, and one that says 3 or lower still means an empty list. A result still on its way when Forget is pressed on another device is not recorded after it, and the reply says so without an error. The memory starts empty after the upgrade
- Preview and confirm in the chat: a result is now stored on the server as a revision of a proposal, and its card shows what the songs add up to (length, artists, genres, years, and what could not be read) with about six representative songs for a long list and the whole list one press away. A short list is shown whole. A follow-up becomes the next revision. Play, Play next, Add to queue, Replace upcoming and Save as playlist commit that exact revision with an operation id made once per press, so confirming never searches again and a double click or a retry cannot add or save twice. A stale preview says what changed and offers Refresh preview; no song is swapped without saying so. If a confirmation's answer is lost, the browser asks again with the same id and offers nothing new until it knows. Play says "Loaded, not playing yet" when the browser blocks autoplay. A card restored from an earlier session makes a preview before its first save. Pause, resume and skip are unchanged. The browser sends contract version 5. The card keeps the approved total as its total and labels the length the songs add up to now when it differs, and a song the library no longer has is named and refreshed away before anything is confirmed. A commit refuses a song that is gone or unplayable even when the stored check says the same. If a queue confirmation is recorded but cannot be applied, the card says the queue was not changed. A success reply that cannot be read is treated as an unknown outcome and asked again with the same id. Taking a song off a card waits while another request runs.
- Return an overview and a sample with each proposal revision: the track count, whole-track length, artists, genres, year range and how many songs have no length, with what was asked kept apart from what was measured and what is unknown. Tempo and energy appear only from fresh measurements with their coverage, never from a genre name. A proposal over 12 songs gets about six songs spread over its artists, genres and lengths, the same for one revision, and the full list stays beside it. The chat is unchanged
- Ask the structured entry point for a total length with `filters.total_length` (contract version 3): under, at most, at least, over or about an hour, say, where about means the closest total within five minutes. Length is the sum of stored song lengths. When the target can't be met no filter is loosened: you get the shorter selection, or a longer one to accept, and a single long mix is offered whole. The reply reports the target, mode, actual total, deviation, whether it was met, and whether a miss is proven or only not found within the search limit (600 songs, 50,000 steps, no clock). Songs with no known length are counted and left out. `target_seconds` and the chat work as before
- Keep a structured search as a proposal you can refine and then commit: the server stores each revision with its drawn seed, ordered songs and snapshot, and a commit saves exactly that revision as a playlist, or hands its songs to the browser's player with a receipt, once per operation id. A commit that finds a song gone or changed is refused as stale instead of swapping songs, and an older revision has to be named on purpose. A request for more than 500 songs is refused and says the limit. Schemas 10 and 11 add the proposal and receipt tables. The chat is unchanged
- Add a structured entry point beside the chat: `POST /api/music-bot/intent` takes a versioned intent and returns real song ids with a snapshot of everything the selection depended on, with no model call and no change to playback, the queue or playlists. An unknown field, an unsupported version or a constraint the engine cannot enforce is refused with a typed error. `GET /api/music-bot/capabilities` lists what the resolver supports. The chat is unchanged
- The structured entry point now refuses what the chat would quietly rewrite: an exact BPM, artist or genre filters beside tag-based similarity, a seed or shown list outside a library search, and a blank artist or genre name. A reference with no measurement is a typed `reference_unmeasured` error instead of an empty list, deeply nested JSON is a 400, an unexpected failure keeps the error envelope, and the snapshot now covers which music folders are enabled
- Pick among equally fitting songs at random for a broad library request, under a seed the reply returns, so asking again gives a different set. Play count ranks only a "more familiar" request. Refining a proposal or the queue keeps your order. Asking again prefers songs the chat has not just shown, remembered for its last three library answers (refinements and questions are not recorded; the memory first lived in the tab and is now kept by the server, below). The bot keeps one copy of a repeated title by the same artist and gives an artist at most two places unless the request names it. Broad requests used to be an alphabetical slice of the first 5,000 matches in scan order
- Add song characteristics behind empty settings: schema 9 stores measured tempo and energy per song, an optional analysis worker container (`docker compose --profile analysis`, 2 GB, one core, read-only music) leases one queued song at a time through an internal token-protected route, and the bot can gate on tempo, energy and sound once a recipe is named under Music bot in Settings. Both settings ship empty, nothing is queued or analysed by default, and the bot still refuses mood, energy and tempo requests until then

### Search and downloads

- Restyle the Downloads page for both layouts. Classic has underline tabs with counts, a header that says where files go, and one card per job with its stage, one bar and the source. The Listening room has four number tiles as tabs and groups its queue by album or artist download, with a segment per track and the five step bar per job. Done shows the path, a match badge when the job has a score and Play. No match shows the sources that answered and Pick a match. Errors are grouped by cause with the fix link on the group, Retry all and Clear errors. History has a heading per day. The overflow menu is gone: each clean-up lives on its tab
- Show a problem for every download source in Settings, Diagnostics and the queue, not only a YouTube failure or a paused SoundCloud row. A dropped connection is its own error and does not pause the source. A finished download clears that source's error. A Deezer account download keeps its own row, apart from the catalog probe. A song with no match no longer marks the whole install as needing attention
- Count a saved download toward the pause between groups before the queue starts the next one. A SoundCloud match links to the public page, not the API address. A saved file drops the tool's failed lookup lines. A name lookup miss is retried instead of being called a missing recording
- Pause between groups of downloads from Settings: a track count, then a wait in minutes, so a long queue does not keep the connection busy the whole time
- Remove a stopped worker's YouTube cookie copy when Windows launched Python through another process, so the filename's process id is the interpreter's, not the launcher's
- Start the file download while lyrics, MusicBrainz, remaining catalog tags and the cover are still loading, and tag once they arrive. Album and artist batches keep the listing's title, artist and length so matching does not wait on another catalog call per track. A catalog miss keeps those listing tags instead of waiting out a Deezer cooldown, and a later catalog response keeps lyrics already found. Fragmented audio downloads four pieces at a time, and yt-dlp reuses a player cache in the data directory
- Name a queued catalog song with the first source that can run, so the card is right before a worker starts
- Save a catalog track from a Deezer account when the cookie is set, then name and tag it like any other download. A miss falls back to the YouTube match
- Paste a YouTube cookies.txt file in Settings so an age-restricted video can download
- List the download sources in Settings, with a switch for each and a box to replace the Deezer cookie
- Order catalog sources in Settings, try each a set number of times, then go around the list again up to Times around the list. A block pauses the source that raised it, and a list where every row is off fails the song instead of leaving it queued
- Keep a source block on the source that failed, walk the list again on Retry, and show when a row in the order will be skipped
- Search podcasts from a new Podcasts tab, open a show's latest episodes and download them straight from the publisher's file into `Podcasts/<show>`
- Pause each download source on its own after repeated blocking errors, and give match candidates their own source and link
- Search SoundCloud for a catalog track when YouTube has no match, or while YouTube is paused, behind a new off-by-default setting; matches there need a higher score, a job that takes one moves to SoundCloud for pausing and errors, and review candidates name their site
- Put tracks with no close recording on their own Downloads tab, and keep Retry and Clear for real failures
- Search YouTube for label uploads instead of "official audio", which matched 89 of the 100 corpus songs instead of 78, and treat bass boosted, 8D, nightcore, reverb, lofi, acoustic, extended and karaoke-label uploads as different versions

### Pasted links

- Add a server API that previews a pasted YouTube link and queues the ticked entries, checked against a site allowlist
- Paste a link into the search box to review it before it downloads: one recording, or a tick list for a playlist or profile with owned songs unticked; job cards name the site and the queue shows a resume line for each paused site
- Tidy the tags of a pasted music link from the Deezer catalog when the match is certain, say which tags a job used, and stop a link lookup when the browser cancels it
- Download tracks from a pasted Internet Archive item, one row per track with FLAC kept and the item's artist, album, date and track order as tags; clean upload titles before the Deezer lookup, pick a larger cover, and show a link job's tag note as a note instead of a warning
- Download from pasted Bandcamp, SoundCloud, Audius and Jamendo links (Audiomack is listed but yt-dlp cannot read it yet) with a bitrate note and a read-only destination check on the review sheet; a Bandcamp album lands like a catalog album, and the Internet Archive keeps its own tags and gets its cover
- Download DJ mixes and radio shows from pasted Mixcloud, NTS, HearThisAt and BBC Sounds links, and SoundCloud tracks over 20 minutes, into `Mixes/<uploader>/<date> - <title>` with the uploader as artist and no catalog tidy-up; the review sheet shows the landing path, a UK-only BBC show says so, and Audiomack and TuneIn are switched off while yt-dlp cannot read them
- Say plainly when a profile or list page took too long to read instead of offering a retry that cannot work, take a HearThisAt artist from a "Name - Title" heading when the address gives only an account code, and use the show name a station gives rather than splitting the episode title

### Library and playback

- Keep each library view's search, filters and sort in the address, and bring that view's last choice back from a tab or a back link
- Answer as soon as the process starts. The folder check takes its first look in the background, leftover download folders are cleared after that, and the library list is built before the first page asks for it, then again after the index changes
- Open Tracks from the index. Cover images are remembered when the library is scanned, so the list does not walk the music folders
- Play from the music folders. Playback no longer uses a separate server. Playlists, favourites, play counts, and the saved queue from that server do not carry over. Rolling back after the version 6 upgrade needs the backup taken before it
- Change the MilkDrop preset on the beat. A drop gets a harder picture and a quiet stretch a calmer one, and the changes come closer together as the song goes on
- Check a polled music folder every five minutes instead of every minute
- Read the library's album list four pages at a time, the same way tracks are read
- Give library playback its own audio element and a Web Audio analyser for the coming visualizer, keeping catalog previews off it (#51)
- Extract bands, energy, onsets, a beat pulse and tempo from library playback in a worker, ready for the visualizer (#52)
- Draw a WebGPU particle field on the Now Playing stage, with a view toggle, a debug overlay and a particle count setting; browsers without WebGPU keep the artwork (#53)
- Keep the visualizer running across the Now Playing popout round trip on one device, with its frame time reported in the popout window too (#54)
- Tune the particle field on real music and stop the tempo guess reading half-time (#56)
- Draw the visualizer through a post stack of feedback trails, bloom, beat-driven chromatic aberration, a tonemap and grain, so loud passages no longer clip to white (#57)
- Add a fluid scene to the visualizer, with a scene select in the stage's top bar (#58)
- Add a raymarched fractal scene to the visualizer, folded by the bass and detailed by the treble, with a step cap in the stage's top bar (#59)
- Add six visualizer presets, two per scene, each naming which feature drives which parameter, with a picker in the stage's top bar and `[` and `]` to cycle (#60)
- Cut the particle and raymarch visualizer scenes and their four presets, leaving the fluid and hiding the scene select while there is one scene to pick (#61)
- Move the visualizer into [visimo](https://github.com/LeahyCC/visimo) and consume it as a dependency, so scenes and presets can be tuned against a dropped track instead of a library
- Add visimo's Kaleidoscope scene and its Prism preset to the visualizer, which brings the scene select back to the stage's top bar
- Lay out the Artists grid like the Albums grid: big round picture, name and album count below, play on hover
- Show an artist's newest album cover in place of the library's star when it has no photo of them
- Filter the Artists tab by genre, year, favourites and played or never played, sort it by recently added, and mark an artist as a favourite from their page
- Filter and sort Albums on the server, so genre and year cover the whole library instead of the albums already scrolled past
- Browse libraries up to 50,000 songs on the Tracks tab (it stopped at 10,000), keeping only the fields the page reads so the larger cap costs less memory than the old one
- Shuffle on the Tracks tab plays every matching song once, in a random order, and refills the 500-song queue as it goes
- Lay Now Playing out as two columns that fit the window: the stage with the title and every player control under it, and one tabbed panel of Up next and Lyrics beside it (under the controls on a phone), so neither starts below the fold. Up next now lists only what follows the playing track and says where the queue came from
- Follow synced lyrics on Now Playing: the current line is highlighted and kept in view, a line can be clicked to seek there, timing can be nudged half a second at a time and is remembered per track, and `L` opens a large lyrics view that takes over the content area, with the track and its controls in a strip along the bottom. Lyrics with no times say so, and a track with none can be searched again
- Edit the play queue: Play next and Add to queue from a song's row menu (and for a whole album or playlist), remove, drag or use the move buttons and Alt with an arrow to reorder Up next, Clear queue, and Save as playlist. Every change is saved to the library, and adding past its 500 song limit is refused with a message instead of dropping songs
- Say "1 album" and "1 song" on an artist page instead of "1 ALBUMS"
- Show the release year on an artist's popular songs instead of a "…" that never filled in
- Draw the track's waveform as the Now Playing seek bar, worked out once with ffmpeg and cached in SQLite (a new `waveforms` table, schema version unchanged), with the plain bar while it loads or when there is none
- Replace the visimo visualizer with MilkDrop, through butterchurn 3.0 beta and its base pack of 107 presets; it needs WebGL 2 rather than WebGPU, so most browsers get it, and the scene and fluid grid settings are gone. The pickers list presets by title, A to Z, and hovering one shows the full name with its authors. Change with the music follows the beat, unless it is switched off

### Testing and CI

- Add the 2A interpreter suite: 128 labelled music bot requests against an invented library, the held-out part sealed by checksum, and a test that checks every label against the engine contract (#199)
- Add the playlist and action correctness suite: labelled HTTP scenarios run in process against a temporary library with no model, covering previews, commits, retries, stale revisions, the queue writer, chat transport commands, edits and the 500 song limit (#179)
- Add a Vitest unit test runner for the frontend (#49)
- Pin the stage view in the Now Playing popout test, which passed headless and failed on any machine with a WebGPU adapter (#62)
- Keep prettier out of `.git` and the agent worktrees under `.claude`, so `npm run format` finishes instead of dying on a plugin it cannot resolve (#62)

### Infrastructure and fixes

- Update React and its types together to 19.3.0, Vite to 8.3.0, TanStack Virtual to 3.14.11 and Ruff to 0.16.7
- Update the bgutil plugin and helper together to 2.0.0, including the exported runtime lock and native Windows setup instructions
- Let the dev proxy target another backend with `MUSIMO_API_TARGET`, and keep writes through it from being refused as cross-origin (#50)
- Let the dev proxy reach an https backend such as Tailscale Serve and still save (#55)
- Stop passing the library's error for a missing item on as broken artwork, and stop sending a compressed length with a decoded body

### UI and accessibility

- Finish the Tailwind migration: the last handwritten screen rules are gone, so a theme now reaches every page, and a new browser check walks every route at desktop and phone width under a light theme
- Settings and Diagnostics now share one "is the system ready" rule, so a finished library scan no longer reads "Some components need attention" on Settings while Diagnostics says "All systems ready"
- Show the Settings save bar only while there are unsaved changes, after a failed save, or just after a save, instead of an idle "Settings are up to date" bar with a Save button
- Keep Parallel, Pause all and Cancel queued in view on Downloads and move Retry failed, Clear failed and Clear all finished into a menu that lists only what has something to act on; Clear all finished asks first
- Collapse a run of the same event in the activity feed into one row with a count and time range that opens to its events
- Show recent searches (kept in this browser, up to eight, clearable) and the newest library albums under the home page hero, keeping the four starter artists for a new install
- Drop the meaningless track number column from Library Tracks sorted A to Z, and stop a long album name there taking more than two lines
- Number a library playlist's rows by their place in the playlist instead of each song's number on its own album

- Make every screen work on a phone: mini player, bottom-bar download count, safe-area insets, 44px touch targets, no focus zoom, tabs and sheets that fit (#48)
- Add a personal settings page at `/settings/user` where you pick a theme, build your own from the color tokens with the whole app as a live preview, and export or import one as a file. Settings is now a Server and Yours switch, and the command palette has Change theme
- Ship eleven more built-in themes: Musimo light, and Slate, Sunset, Violet, Graphite and Windows 95, each in light and dark
- Give the Windows 95 themes the whole look, not only its colors: the real Windows Standard and High Contrast Black schemes, square corners, raised and sunken bevels, a navy title bar, the W95FA pixel font, grey scrollbars and Windows 95 check boxes, drop-downs and track bars
- Make the selected sidebar item readable in Sunset light, Violet light, Graphite light and Windows 95, and add it, sidebar text and the downloads badge to the theme editor's readability report

## 0.4.0 (2026-09-10)

First tagged release of Musimo. This release provides search, library indexing, download workers, queue controls, album batches, library playback and playlist management.

### Library and playback

- Add library player and playlist tools (#13)
- Add artist songs subpage and track view mode (#18)
- Add playlist queue actions and liked playlist support (#19)
- Clean up library navigation and playback (#16)
- Fix flicker when starting library playback (#21)

### Search and catalog

- Keep artist results accurate (#9)
- Add popular music to artist pages (#8)
- Improve release checks and artist pages (#7)

### Downloads and queue

- Fix download recovery and update container runtimes (#5)
- Fix download options and document complete setup (#4)
- Improve download failures and infinite scrolling (#14)
- Explain failed downloads and show retry counts (#15)

### UI and accessibility

- Make long lists usable by keyboard, touch and screen reader (#44)
- Walk every screen at desktop and phone width and fix what is broken (#43)
- Fix mobile player overflow and queue button overlap (#32)
- Full screen and popout for Now Playing's artwork (#31)
- Fix library, playlist and download UI bugs (#29)

### Diagnostics and settings

- Add a readiness panel to Diagnostics that probes instead of assumes (#41)
- Add draft preservation and conflict detection to Settings (#42)
- Link every download failure to the setting or guide that fixes it (#40)

### User feedback

- Tell apart in library, already queued and another edition (#39)
- Show the destination and format before an album or track is queued (#37)
- Focus the highlighted track and give album pages a way back (#35)

### Infrastructure and fixes

- Fix 21 bugs from code audit (#38)
- Harden file selection and fix Linux audio tests (#3)
- Bump python from 3.12-slim-bookworm to 3.14-slim-bookworm (#1)
- Bump node from 24-bookworm-slim to 26-bookworm-slim (#2)

### Documentation

- Fix the last documentation drift before tagging 0.4.0 (#47)
- Prepare the 0.4.0 release cut (#45)
- Bring the docs in line with the code after PRs 13 to 34 (#36)
- Refresh README with product screenshot (#10)
- Fix README screenshot asset (#11)
- Add MUSICARES donation link (#12)
- Create FUNDING.yml (#6)

### Testing and CI

- Let several browser test stacks run side by side (#34)
- Pause pull request CI for the first release cut (#33)
- Serve an empty download queue from the browser fixtures (#30)

### Known limitations

From docs/measurements.md:

- Cold search latency misses 400ms target: ten distinct uncached queries had median 416.95 ms and p95 496.56 ms ([measurements](docs/measurements.md#targets))
- Sustained idle CPU misses 1% target: 120 samples over 737.9 seconds averaged 2.349% of one CPU core with the deployed 60-second polling watcher ([measurements](docs/measurements.md#targets))
- Music match accuracy corpus exists (100 distinct MusicBrainz recordings) but independent labels pending ([measurements](docs/measurements.md#targets))
- Fifty distinct permitted music downloads not measured ([measurements](docs/measurements.md#targets))
- Native arm64 emulated build passes but native ARM hardware and performance not measured ([measurements](docs/measurements.md#targets))
- Representative 50k mixed-format library not tested: current index is 3,681 files ([measurements](docs/measurements.md#targets))
- Provider album throughput not measured ([measurements](docs/measurements.md#targets))
- Document Picture in Picture (Now Playing popout) requires desktop Chrome or Edge
- No built-in login or multi-user support
- Catalog results do not guarantee permitted full-quality downloads exist
- Different album editions are flagged but worker appends job ID to avoid overwrites instead of replacing
- Some filesystem events do not cross Docker Desktop mounts on Windows, requiring polling mode

## 0.3.0 and earlier

Early development work integrated the FastAPI backend, React frontend, SQLite state, Docker composition, Deezer catalog search, library indexing, download workers with yt-dlp, the library integration, queue controls and settings persistence. The brief and initial planning covered ambitions for the eventual feature set.

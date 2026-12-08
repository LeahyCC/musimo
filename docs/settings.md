# Settings reference

Every setting Musimo has, where it is kept, and what it does.

```
            Settings (one entry, a Server / Yours switch at the top)
             |                                   |
          Server                               Yours
   shared by everyone who opens Musimo    this browser only
   saved in SQLite, Save changes          applies as you choose
   a container variable can lock one      each browser keeps its own
```

| What                                                        | Where it is kept                                                                         |
| ----------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| Server settings                                             | SQLite on the data volume. Survives container recreation.                                |
| A server setting set by `MUSIMO_<KEY>`                      | Seeded into SQLite on first start, then locked.                                          |
| YouTube cookies, Deezer cookie, Spotify app                 | Their own files on the data volume, mode `0600`. Never in the settings table or replies. |
| Deployment (`MUSIMO_BIND`, `MUSIMO_LIBRARY_ROOTS` and more) | The container environment. See [install](install.md).                                    |
| Your settings and the music bot pet                         | This browser's local storage. Not synced, not in the database.                           |
| Music bot chat history                                      | This browser tab's session storage. It can be cleared.                                   |

## Server

Edit a field, then Save changes. A save applies without a restart. The save bar shows only when there is something to say: unsaved changes, a failed save (the draft is kept), or "Saved. You can safely refresh." If another tab changes a value you are editing, that row says "Changed elsewhere to X" and keeps your draft. Two people can still overwrite each other.

Sections: Your library, Audio quality, Queue & retries, Sources and Music bot. A status line at the top says whether the system is ready. Any field id works as an anchor, for example `/settings#destination`.

### Locked by environment

Set `MUSIMO_` plus the key in capitals to seed a value on first start and lock it, for example `MUSIMO_CONCURRENCY=3`. A switch takes `1`, `true`, `yes` or `on` for on, anything else for off. A list takes commas. A locked row shows "Set by environment" (ENV in the Listening room), and a PATCH to it returns 409.

- Changing the variable later does not change the stored value.
- Removing the variable does not unlock it. There is no unlock control.

### Your library

| Setting            | Values and default                                  | What it does                                                                                                          |
| ------------------ | --------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `destination`      | A writable root in `MUSIMO_LIBRARY_ROOTS`. `/music` | Where downloads go. Read-only mounts are greyed out and refused.                                                      |
| `naming_template`  | `{album_artist}/{album}/{track:02d} - {title}`      | Folder and file names. Tokens: album_artist, album, artist, title, year, track, disc. Preview: `/api/naming-preview`. |
| `library_label`    | 1 to 60 characters. Music                           | A name for the main music folder. It does not move or rename the folder.                                              |
| `trash_auto_empty` | Off                                                 | See [Trash](#trash).                                                                                                  |

The section also holds the library scan panel (Scan library now, Cancel scan) and the [trash](#trash). A cancelled scan keeps the old index.

### Download settings

Audio quality and Queue & retries:

| Setting              | Values and default                 | What it does                                                                                                          |
| -------------------- | ---------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `output_format`      | original, m4a, opus, mp3. original | Original keeps the source file. M4A and Opus may need conversion. MP3 is always lossy. A bigger file is not lossless. |
| `concurrency`        | 1 to 3. 2                          | Parallel downloads. The Downloads page has the same control.                                                          |
| `retry_base_seconds` | 1 to 30. 2                         | First retry delay. Delays are random and grow after each failure.                                                     |
| `retry_cap_seconds`  | 30 to 300. 60                      | Longest retry delay.                                                                                                  |
| `pace_tracks`        | 0 to 500. 0                        | Tracks to finish before a pause. A failed or cancelled track does not count.                                          |
| `pace_minutes`       | 0 to 1440. 0                       | Minutes to wait after them. The pause runs only when both are above 0. It survives a restart.                         |

Sources. How the order is walked is in [catalog source order](downloads.md#catalog-source-order), and each source is in [download sources](download-sources.md).

| Setting            | Values and default          | What it does                                                                                                                                  |
| ------------------ | --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `source_order`     | Deezer account, YouTube     | Who a catalog song asks, first to last. SoundCloud can be added. The list cannot be empty.                                                    |
| `tries_per_source` | 1 to 4. 1                   | Download failures on one source before the next. A search with no song moves on at once.                                                      |
| `max_attempts`     | 1 to 4. 4                   | How many times a song walks the whole list. For a pasted link or podcast, how many times to retry it.                                         |
| `deezer_catalog`   | On                          | Deezer search. Off turns search off. Album pages, track details and downloads still use the catalog.                                          |
| `search_catalog`   | deezer or spotify. deezer   | Which catalog track search uses. Albums, artists and downloads stay on Deezer. See [search](search.md).                                       |
| `deezer_audio`     | On                          | The Deezer account switch. Off skips the account row in the order. The other rows still run.                                                  |
| `disabled_sources` | Empty                       | The switches for YouTube, the link sites and Podcasts. A source that is off takes no new downloads or pasted links.                           |
| `file_command`     | Empty, up to 500 characters | A program run on the Deezer account file, with the file path as the last argument. No shell. Empty keeps the file only when it already plays. |

Three secrets are pasted under Sources. Each goes to its own file, and Settings only learns that one is saved. An empty box leaves the saved one alone. To delete one, use its Remove button, then Save.

- **YouTube cookies**: a Netscape `cookies.txt`, kept as `youtube-cookies.txt`. Age-restricted videos need it. Other sites in a full browser export are dropped.
- **Deezer cookie**: the account's `arl` cookie (192 hex characters), kept as `deezer-arl.txt`. See [download sources](download-sources.md).
- **Spotify app**: a client ID and secret from a Spotify developer app, kept as `spotify-app.json`. See [search](search.md).

`MUSIMO_DEEZER_ARL` and the `MUSIMO_SPOTIFY_CLIENT_*` pair seed the first start only. After that the file wins, and one you removed stays removed even while the variable is still set.

### Music bot

| Setting                  | Values and default         | What it does                                                                                                                                                       |
| ------------------------ | -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `ollama_url`             | `http://127.0.0.1:11434`   | Ollama, as the Musimo server reaches it. In Docker Desktop, often `http://host.docker.internal:11434`. No credentials or paths. Save, then Test Ollama connection. |
| `ollama_model`           | Empty                      | Picked in the chat (Pick a model, or the gear in its header). No model is chosen or downloaded for you. Refresh models after changing Ollama.                      |
| `music_timezone`         | `UTC`                      | An IANA name such as `Pacific/Honolulu`. Set it before asking for "played today".                                                                                  |
| `audio_scalar_recipe`    | Empty                      | Turns tempo on for the bot: `tempo-beat-v1` or `tempo-energy-v1`. The [Song analysis page](audio-profile-spec.md#song-analysis-page) switches it. Empty is off.    |
| `audio_embedding_recipe` | Empty                      | Sound similarity. No recipe exists yet, so only empty is accepted.                                                                                                 |
| `audio_analysis_paused`  | Off                        | The Song analysis page's Pause. The worker gets no new songs. One in hand finishes.                                                                                |
| `audio_energy`           | Off                        | Lets the bot answer energy words. Off because energy is loudness, which does not tell intensity apart in loud music. No page switch.                               |
| `music_bot_legacy_chat`  | Off                        | Uses the old search-plan chat path for one release. No page switch.                                                                                                |
| `music_bot_context_cap`  | 32768, from 2048 to 262144 | The most context, in tokens, the bot asks Ollama for. It sends the model's own context up to this. Set only with `MUSIMO_MUSIC_BOT_CONTEXT_CAP`.                   |

Settings without a page switch are set with `PATCH /api/settings` or their `MUSIMO_` variable. The model gets bounded chat and tag context, never the whole library, audio or lyrics. More in [the music bot](music-bot.md) and [song characteristics](audio-profile-spec.md).

### Trash

Under Your library: how much the `.musimo-trash` folders hold, the folder per root, and Empty trash, which erases them for good after a confirm. Deleting from [the library](guide.md#library-and-playback) fills it.

`trash_auto_empty` (Empty trash after 30 days, off by default) is a switch. While it is on, the server looks every six hours and erases trash files more than 30 days old, then any folders left empty. A delete stamps the file's modified time, so covers and lyrics count from the same moment as their song.

### Song analysis worker

Optional. Run one of two Compose profiles from the Musimo folder:

```
CPU, safe for any machine:      docker compose --profile analysis up -d audio-worker
NVIDIA graphics card (opt-in):  docker compose --profile analysis-gpu up -d audio-worker-gpu
```

Both read these from `.env`:

| Variable                 | CPU (`analysis`) | GPU (`analysis-gpu`) | What it is                                                                   |
| ------------------------ | ---------------- | -------------------- | ---------------------------------------------------------------------------- |
| `MUSIMO_ANALYSIS_TOKEN`  | empty (off)      | empty (off)          | The same long random string for Musimo and the worker. Restart Musimo.       |
| `MUSIMO_WORKER_CPUS`     | `1`              | `4`                  | Cores the container may use.                                                 |
| `MUSIMO_WORKER_MEMORY`   | `2g`             | `4g`                 | Memory cap, swap off. The process peaks near 1.9 GB; the rest is file cache. |
| `MUSIMO_WORKER_DECODERS` | `1`              | `4`                  | Songs decoded at once, feeding one model.                                    |

The GPU image is about 12 GB and needs Docker with NVIDIA GPU support. Without a card it can use, it falls back to the CPU and the page says so. The workers mount music read-only from `./runtime/music`. If your `compose.override.yaml` mounts music somewhere else, mount the same folder read-only into the worker too.

### Not on the page

Notifications, per-source budgets, proxy options and update controls do not exist yet. The old SoundCloud switch is gone: an on value became a SoundCloud row at the end of the order.

## Your settings

`/settings/user`. Nothing here reaches the server or another person. In the Listening room the switch calls it "Appearance & you". Each control applies as you choose it, with no save bar.

| Section       | What you set                                                                                                                |
| ------------- | --------------------------------------------------------------------------------------------------------------------------- |
| Layout        | Classic or the Listening room. Switches at once and keeps the page. Kept per browser, so a phone and a computer can differ. |
| Home page     | A switch per Home section, and Show all. A section added later shows until you turn it off.                                 |
| Theme         | A built-in theme or your own. See below.                                                                                    |
| Playback      | Volume levelling, pre-amp, crossfade. See [Playback](#playback).                                                            |
| Visualizer    | Stage size and the visualizer. See [Visualizer](#visualizer).                                                               |
| Music bot pet | Character, name, colour, size, position, chattiness, animation, sounds, hidden. See [the music bot](music-bot.md).          |

### Theme

Built-in families: Musimo, Slate, Sunset, Violet, Graphite and Windows 95. Each card has a dark and a light half, picked with the moon and sun. Musimo dark is the default.

- **Follow system** keeps your family and lets the device pick dark or light, live. A theme of your own stays as it is.
- **Duplicate and edit** copies the theme on screen and opens the editor. Built-in themes can only be copied.
- **Edit**, **Export** and **Delete** are on your own themes. Deleting the one in use puts the default back.
- **Reset to default** turns Musimo dark back on, with Follow system off. Your themes are kept.

The editor takes a name, a scheme and one colour per token. The app around it is the live preview. It shows the contrast of text pairs and warns below 4.5:1, but never blocks a save. Leaving with unsaved edits asks first.

Themes live in this browser only. Another browser, another device or a cleared site history starts from the default. Up to 50 of your own themes are kept.

Export writes `<theme name>.musimo-theme.json`. Import reads that file back as a new theme, so it never overwrites one, and turns it on. A file that is not a Musimo theme is refused and changes nothing.

### Playback

| Control          | Values and default                                        |
| ---------------- | --------------------------------------------------------- |
| Volume levelling | Off, Track (default), Album (automatic)                   |
| Pre-amp          | −6 to +6 dB in 3 dB steps. 0. Off while levelling is Off. |
| Crossfade        | Off (default), or 1 to 12 seconds                         |

All three apply at once, even to the track playing. Only files with ReplayGain tags are levelled, and Musimo does not write those tags yet. A track is never boosted past its tagged peak. How they work: [volume levelling](player.md#volume-levelling) and [crossfade](player.md#crossfade). The sleep timer is on the Now Playing controls and is not kept ([sleep timer](player.md#sleep-timer)).

### Visualizer

| Control                      | Values and default                                                                                                                                                                                                                                                                                        |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Stage size                   | Small (default, beside the tabs) or Large (full width, tabs below). A phone always uses Small. See [stage size](now-playing-popout.md#stage-size).                                                                                                                                                        |
| Show on Now Playing          | Artwork (default) or Visualizer. The stage's own switch changes the same setting.                                                                                                                                                                                                                         |
| Preset                       | MilkDrop presets by title, A to Z. All 465 that draw, from every butterchurn pack. See [the presets](visualizer.md#the-presets).                                                                                                                                                                          |
| Change with the music        | On (default) or Off. See [changing with the music](visualizer.md#changing-with-the-music).                                                                                                                                                                                                                |
| Change timing                | Classic (default) or Follow the song, which reads the song's parts and counts bars. Off while Change with the music is Off. See [follow the song](visualizer.md#follow-the-song).                                                                                                                         |
| Presets the music picks from | The original set (default, the base pack's 105, filed from their equations) or All of them (462, filed by watching each one draw; three drew black and are left out). Off while Change with the music is Off. See [which presets the music picks from](visualizer.md#which-presets-the-music-picks-from). |
| Two presets at once          | On or Off (default). The chosen preset and the one before it share the picture. See [two presets at once](visualizer.md#two-presets-at-once).                                                                                                                                                             |
| Mix                          | 10% to 90%, 50% by default: the chosen preset's share while two are showing. Off while Two presets at once is Off.                                                                                                                                                                                        |
| Mix moves                    | Off (default), Pulse or Sweep: the line between two presets is pushed on the beat, or drifts over eight bars. See [moving between changes](visualizer.md#moving-between-changes).                                                                                                                         |
| Melt shape                   | A new one each time (default, from the seven soft shapes), or one of fifteen shapes. New split draws the line between two presets again. See [melt shapes](visualizer.md#melt-shapes).                                                                                                                    |
| Split moves                  | On or Off (default): the shape two presets meet along turns or slides, a bar at a time.                                                                                                                                                                                                                   |
| Speed follows the music      | On or Off (default): every preset's clock runs slower in sparse music and faster in busy music.                                                                                                                                                                                                           |
| Saved pairs                  | Save this pair keeps the two presets showing. Each saved pair has Show and Remove. See [saved pairs](visualizer.md#saved-pairs).                                                                                                                                                                          |
| Song title on a new track    | On or Off (default). See [song title](visualizer.md#song-title).                                                                                                                                                                                                                                          |

These are the stage's own state: a change here shows on an open stage at once, and the other way round. Without WebGL 2, only Stage size stays on. With reduced motion set on the device, Change timing, Mix moves, Split moves and Speed follows the music are off and say so. The keys behind them are in [the visualizer note](visualizer.md#what-stays-on-musimos-side).

## Recent activity

Settings and Diagnostics show the same feed: the latest 100 events, in a scrolling box. A run of one kind of event in a row (a hundred "Library index updated") is one row with a count and a time range. Open it to see each one.

Clear all clears up to what you saw. Newer events stay, and the clear survives a restart. It clears the feed only, not music or download history. It is not a privacy wipe; see [Privacy](../PRIVACY.md).

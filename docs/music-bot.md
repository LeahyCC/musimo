# Music bot

Octive, the music bot, builds a list of songs from your library when you ask in plain words. Nothing changes until you press an action, and the last change can be undone.

```text
you ask  ->  card: PREVIEW, NOT APPLIED  ->  Play / Play next / Add to queue
"rock from the 90s, an hour"   songs, chips, total    Replace upcoming / Save as playlist
                |                                        |
                +-- follow-up refines the card           v
                    ("no Harbor", "another set")     IN YOUR QUEUE  [Undo]
```

The bot runs on a local model through Ollama. The player and the library own playback: the bot only proposes, and the server checks every song before anything is queued. Why it works this way is in [the music bot decision](decisions/music-bot.md).

## Start a chat

- Tap the pet perched on the player, or open the Octive row in the sidebar, or the Ask Octive pill in the top bar (`/music-bot`, a full page).
- The pet's popover, the phone sheet and the page share one conversation.
- Type a request, for example "an hour of calm jazz, nothing I played today".

The bot searches artist, genre, year, length, the Liked playlist and play history. Genre words match the raw tags and the broad genres in [genre mapping](genre-mapping.md), so "hip hop" finds Rap/Hip Hop and Hip-Hop.

When more songs fit than you need, it picks at random, so asking again gives a different set, and says so ("Picked at random from 1,240 matches."). An artist fills at most two places unless you named them. "Most played" or "more familiar" picks from your most played songs, most played first.

## The card

Each answer with songs is a card. It shows where it looked, a summary, one chip per filter, the songs and the total length.

- A list of 12 or fewer is shown whole. A longer one shows about six songs and See all N songs.
- "In these songs" sums them up: length, artists, top genres and years. "Not known" lists what could not be read.
- Removing a chip loosens that filter ("any year").
- A song's More menu: Use as reference, Play this song, Remove from this list.
- On a library search each song has Pin. Another set keeps the pinned songs and draws the rest again. Add a song adds one more match.
- An empty result offers up to three chips that each loosen one filter.
- Asking again replaces the card. The old one shrinks to a "Replaced" line.

### Actions

| Action           | What it does                                         |
| ---------------- | ---------------------------------------------------- |
| Play             | Replaces the queue with the card's songs and plays   |
| Play next        | Puts them after the playing song                     |
| Add to queue     | Puts them at the end                                 |
| Replace upcoming | Keeps the playing song and its place, swaps the rest |
| Save as playlist | Asks for a name, saves exactly the songs on the card |

The card then says "IN YOUR QUEUE" with Undo. Play says "Playing now" only when the player is playing; a browser that blocks autoplay reads "Loaded, not playing yet". The queue still holds 500 songs at most.

A duration target ("an hour") counts whole songs and may run a little over. Songs with no known length are left out then. Too few matches leave a shortfall: exclusions are never relaxed to fill it.

### When the card is out of date

- A song left the library or changed: the card says what changed, that nothing was saved or queued, and offers Refresh preview.
- No answer came back: the card says it cannot tell whether it went through and offers Check again. A retry never saves or adds twice.
- The server recorded it but your queue had moved or was full: the card says so and why.
- After a reload, send a new request before applying a restored card.

The protocol behind this is in [music bot API](music-bot-api.md).

## Follow-ups

Follow-ups refine the card, search what is up next, or go back to the whole library.

- Changing a filter replaces it ("from the 80s instead"). Filters you did not mention carry on.
- Artist exclusions add up. "Allow Harbor again" lifts that one. "Allow songs played today" lifts the recent-play rule.
- "Add another song" keeps the songs and adds one match.
- Use as reference picks the song meant by "remove that artist".

Two controls sit above the box:

- **Look in:** Whole library, This selection or Up next. It shows where the last answer looked, and picking one wins for the next request.
- **Discovery:** Stay close, Balanced (default) or Explore. Stay close leans towards the artists and genres of the playing song, the reference and the open card. Explore leans towards songs you have not played by artists not shown lately. It only reorders songs that pass every filter. Clear chat puts it back to Balanced.

### What it remembers

- This tab keeps the last eight messages and the card. Clear chat starts fresh.
- The server remembers the songs from the last three library answers, on every device, across restarts, and prefers other songs next time. It repeats one only when nothing else fits, and says so ("1 song repeats from an earlier answer").
- Chat settings has Forget shown songs. Play history, likes and playlists are not touched.
- It never turns plays or skips into likes or dislikes.

## Undo

Undo puts back the queue from before the bot's latest change.

- Only the latest bot change. It is refused once the queue or the loaded song changes; pausing does not count. The card shows "Can't undo." with View queue as soon as it no longer applies.
- Undoing Play brings back the earlier song, paused where it was. Undoing a first selection leaves an empty queue.
- A large-library shuffle comes back with its place, so it can keep fetching songs.

## Commands

"Pause", "resume" and "skip" act on this browser's player at once. A cancelled or replaced request never runs a command.

## On a phone

Both layouts draw the same chat page, laid out like a messaging app:

```text
top bar                              keyboard up
< (pet) Octive         [gear] [bin]  < (pet) Octive         [gear] [bin]
[Whole library][This sel.][Up next]  [Whole library][This sel.][Up next]
messages, newest at the foot         messages, newest kept in view
[Ask Octive for music        ] [>]   [Ask Octive for music        ] [>]
mini player / tab bar                ==== on-screen keyboard ====
```

- One header row: Back, the pet, its name and status, Chat settings and Clear chat. The status names the model.
- The page sits between the top bar and the player, so the text box never scrolls away. The conversation scrolls inside it.
- The card is a message in the conversation.
- Discovery is a compass button beside the text box, with a dot while it is not Balanced.
- With the keyboard up, the top bar, tab bar, mini player and pet hide, and the page sits on the keyboard. `useKeyboard` in `frontend/src/lib/use-keyboard.ts` decides when a keyboard is up.

## The pet

```text
desktop                          phone, playing               phone, nothing playing
          (pet)                  (pet)                         [search........] [pet Music bot]
+-----------------------------+  +------------------------+
| footer player               |  | mini player            |
+-----------------------------+  +------------------------+
```

Four characters: cat, bird, robot and blob. The body takes the theme accent. The Windows 95 skin draws a pixel version and turns the chat into a window.

Where it sits:

- **Desktop:** on the footer's top edge, left, centre or right, never over a control. The chat opens as a popover beside it.
- **Phone:** on the mini player. The chat opens as a bottom sheet. With nothing playing, its face sits in the top bar's Ask Octive pill.
- **Now Playing:** beside the title.
- **Listening room:** in the dock's top row on a wide window, on the mini player on a phone.
- **Hidden:** the sidebar's Octive row shows its face and a dot for a waiting reply.

What it shows comes from real events only. It never claims to hear the music:

| Mood       | When                                                    |
| ---------- | ------------------------------------------------------- |
| thinking   | a request is out                                        |
| busy       | a library scan runs                                     |
| offline    | the model server does not answer, or no model is chosen |
| happy      | songs played or queued, or a command done               |
| confused   | it asked a question                                     |
| apologetic | something failed                                        |
| sleeping   | the sleep timer runs, or three minutes paused           |
| listening  | music plays                                             |

Happy, confused and apologetic last six seconds after a reply. A track change gets a short perk-up.

A reply that lands with the chat closed puts a dot on the pet. In Normal or Chatty it also shows a short bubble. Chatty names each new song. It states facts and never rates a song.

The pet is a button: Enter or Space opens the chat, Escape closes it and focus goes back to the pet. Right-click, long-press or Shift+F10 opens a quick menu (Open chat, Clear chat, Size, Sit on, Chattiness, Still pet, Hide, Pet settings).

Settings, Yours, Music bot pet sets the character, name (up to 20 characters), colour, size, position, chattiness, animation and sounds, or hides it. These live in this browser (`musimo.pet`). Animation follows the device's reduced-motion setting by default. Sounds are off by default, and never play over music.

## Limits

- Tempo works only after it is measured and switched on in [Song analysis](audio-profile-spec.md#song-analysis-page). Energy stays off unless the `audio_energy` setting is on. Mood, instruments and vocals are always refused today.
- "More like this" uses saved genre and artist tags, not how the recording sounds.
- It cannot leave out a genre ("no hip hop"). Only artists can be excluded.
- A library scan, an unreachable model server or no chosen model locks the chat with a page that says why and the way out.
- Chat settings (the gear) lists the installed models, Test connection, and the rules it reads the library by.

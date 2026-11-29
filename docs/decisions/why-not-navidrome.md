# Decision: Musimo keeps its own player

Musimo used to hand playback to Navidrome. It now plays the files in your music folders itself.

```
before:  search -> download -> Musimo -> Navidrome scan -> Navidrome player
now:     search -> download -> Musimo index -> Musimo player
```

## Why

- One app finds, downloads, tags and plays. A finished download is in the library at once; nothing waits for a second server's scan.
- The web player does what Navidrome's does not: gapless playback, a queue saved on the server, and lyrics on screen. Navidrome closed gapless for its own web player as not planned.
- Fewer moving parts: no playback server, no Subsonic credentials, no second library watcher in Compose.
- Song ids stay put across rescans, and an empty mount does not wipe the library.

## What it gave up

- No Subsonic or Jellyfin API, so phone, desktop and car apps cannot connect. The phone uses the website.
- No transcoding. The stream route sends the file as it is. Formats the browser cannot decode are flagged on the row; converting them is planned ([gap plan](../navidrome-gap-plan.md), phase 2).
- No smart lists and no Last.fm or ListenBrainz scrobbling yet ([gap plan](../navidrome-gap-plan.md), phases 3 and 4).

## When to keep Navidrome alongside

Keep it next to Musimo only if phone or car apps, offline sync, or the old Navidrome playlists and play counts still matter to you. For listening in the browser, Musimo's player is the better one and the smaller system.

To bring playlists, likes and play counts across once, use the importer (`backend/library/import_navidrome.py`). How to run it is in [the player page](../player.md#import-listening-state-from-navidrome).

## Sources

- [The replacement review](../history/navidrome-replacement-review.md), 12 October 2026.
- [Closing the Navidrome gaps](../navidrome-gap-plan.md).

# Privacy

Last updated: 29 November 2026. This describes the upstream code, not every fork or hosted installation.

## Who holds the data

Musimo runs on the operator's machine. There is no Musimo account service, no analytics and no central collection of library data. The operator controls the instance, its backups and who can reach it. A hosted operator must give its users an accurate notice for that deployment.

## Stored locally

SQLite stores settings and where each came from, cached catalog results, music tags and paths, jobs and their history, source status and events. Jobs can include the chosen match, errors and final paths. It also stores, per listener name, playlists, likes, the saved queue, play counts and last-played times, plus music bot proposals and the songs the bot has shown. Temporary and downloaded files live in the mounted music folders. Diagnostics can include local paths and runtime details.

The browser keeps its own choices in local storage: the listener name, layout, theme, volume, recent searches, recent plays and the music bot chat. Search and filter state is in page URLs, so it can show up in browser history, screenshots, copied links and proxy logs. This is not a private browsing mode.

## External requests

- Deezer receives catalog searches and detail and preview lookups from the server.
- Spotify receives catalog searches from the server, only when Spotify is the search catalog and a Spotify app is saved.
- iTunes can receive artist and title queries for preview fallback, and podcast searches.
- Artwork and audio hosts receive requests from the browser, including its network address.
- Enabled download sources receive matching and download requests from the server.
- MusicBrainz can receive identifiers for optional tag enrichment.
- LRCLIB can receive track, artist, album and length for lyrics.
- The music bot sends your request, the chat so far and context from your library to the Ollama server set in Settings.
- Package and container registries receive requests during install and updates.

These services have their own policies. Self-hosting does not stop providers, your network operator or your proxy from seeing requests. Listening history stays in the database and the browser. It is not sent to any recommendation service.

## Credentials and logs

Saved credentials are files on the data volume that only their owner can read: the Deezer cookie (`/data/deezer-arl.txt`), YouTube cookies (`/data/youtube-cookies.txt`) and a Spotify app (`/data/spotify-app.json`). Settings can replace or remove each one. Settings replies, job records and diagnostics never carry their text. Never post secrets in public issues or screenshots.

Diagnostics exports, error text, container logs and proxy logs can hold identifying details. Check and redact them before sharing. Turning off uvicorn's access log does not turn off logs in other software. Do not upload the SQLite database for a routine bug report.

## Retention and clearing

The catalog cache expires entries and has a size limit. Live-event replay keeps at most 5,000 records. Jobs, history and the library index stay with the data volume; there is no automatic time-based deletion.

Clear all in Recent activity hides the feed up to that moment. It does not delete replay rows, download history, provider logs, browser history, backups or music. Replay rows age out under their normal limit. Clearing finished jobs from the queue does not delete music either.

To remove an installation's data, the operator must deal with the data volume, download staging, downloaded files, credentials and backups on purpose. Never delete a whole mounted music collection as a shortcut. Removing data held by a provider follows that provider's process.

## Reports

Use [Security](SECURITY.md) for accidental exposure or vulnerabilities. For questions about this notice, contact the maintainer in [Governance](GOVERNANCE.md). For data held by another operator, contact that operator.

# Roadmap and UX follow-ups

This is a priority list, not a release promise. The [brief](brief.md) preserves the original scope; [measurements](measurements.md) records completed checks. [Discover](discover.md) is planned separately.

The [music bot and audio indexing plan](ai-music-plan.md) covers selectable local Ollama models and resource-limited analysis on the Musimo server. It starts with the existing tag index and gates audio analysis on a measured trial.

## Shipped in 0.4.0

Version 0.4.0 (10 September 2026) completed the core search, download and playback journey:

- ✓ Automatic album coverage checks with verified counts and progress bars
- ✓ Album cards show destination and format before queueing
- ✓ Track download controls show destination and format before queueing
- ✓ Job cards display destination and format
- ✓ Actionable source errors that link to the relevant setting, diagnostic or action
- ✓ Warning counts appear in done job headings
- ✓ Highlighted-track links focus the row with visible focus indicators
- ✓ Album and artist pages show "Back to results" when reached from search
- ✓ Library playback has previous, next, shuffle and repeat over a saved queue
- ✓ Distinct badges for "in library", "already queued" and "another edition matched"
- ✓ Edition matches keep the download control enabled with explanation
- ✓ Diagnostics shows library roots (mounted, writable, free space)
- ✓ Diagnostics shows selected destination with write-test button
- ✓ Diagnostics shows last library scan (state, file count, when)
- ✓ Diagnostics shows the library status (configured, available, version, mode)
- ✓ Diagnostics shows YouTube helper availability with pause state
- ✓ Diagnostics shows last download outcome with error code
- ✓ Settings displays overall status summary with link to Diagnostics
- ✓ Keyboard focus works across virtualized lists without remounting
- ✓ Touch targets meet 44px minimum on coarse pointers
- ✓ Player height adapts dynamically to prevent queue button overlap
- ✓ Automated axe accessibility checks run on every route
- ✓ Minimum text size raised from 9px to 10px for .nav-link and .connection at narrow widths
- ✓ Queue count changes announce via live region
- ✓ Settings drafts survive SSE events
- ✓ Conflict notices appear when a value changes elsewhere
- ✓ Navigation guards block unsaved changes from being lost
- ✓ library browsing for albums, artists, tracks and playlists
- ✓ Playlist CRUD with inline rename
- ✓ Linked liked playlist with thumbs up button
- ✓ Add to playlist picker with inline creation
- ✓ Artist All songs subpage (the popularity chart was removed on 2026-11-01)
- ✓ Server side Tracks view filters by search, genre, year and sort order
- ✓ Now Playing full screen and popout stage
- ✓ Download failure explanations with plain language messages
- ✓ Failure grouping by download group with reason chips
- ✓ Per card and bulk Clear failed actions
- ✓ Infinite scrolling for download results and history
- ✓ Bounded activity feed with persistent clearing

## Shipped since 0.4.0

Not yet in a release; the [changelog](../CHANGELOG.md#unreleased) has the full list.

- ✓ Podcast search and episode downloads into `Podcasts/<show>`
- ✓ Pasted links: a review sheet in the search box, then a tick list for a playlist or profile, from an allowlist of sites
- ✓ Downloads from the Internet Archive, Bandcamp, SoundCloud, Audius and Jamendo, and from YouTube by link
- ✓ DJ mixes and radio shows from Mixcloud, HearThisAt, NTS and BBC Sounds, and SoundCloud tracks over 20 minutes, into `Mixes/<uploader>`
- ✓ Deezer tidy-up of a pasted music link when the catalog match is certain
- ✓ Each download source pauses on its own after repeated blocking errors
- ✓ SoundCloud as an off-by-default second match source when YouTube has no match
- ✓ Settings and Diagnostics share one readiness rule, and the Settings save bar shows only when there is something to save
- ✓ Downloads keeps Parallel, Pause all and Cancel queued in view, with Retry failed, Clear failed and a confirmed Clear all finished in an overflow menu
- ✓ The activity feed collapses runs of the same event into one expandable row with a count and time range
- ✓ Home shows recent searches and the newest library albums, with the four starter artists as the fallback for a new install
- ✓ Library Tracks A to Z has no track number column and clamps album names to two lines; playlists number rows by place

The SoundCloud match source has not been run against the live site or measured. [More sources](history/more-sources.md) records what was checked against real sites and what was not.

## Merged for the next release

The V2 packages from [#179](https://github.com/LeahyCC/musimo/issues/179), plus names and delete. The changelog has the full list.

- ✓ Engine boundary (1A): `POST /api/music-bot/intent` takes a versioned intent with no model call and answers real ids with the snapshot they came from, and `GET /api/music-bot/capabilities` lists what it supports
- ✓ Proposals and commit (1B): a result is a stored revision, refined in place and committed once to a playlist or a queue receipt, and a commit refuses as stale rather than swapping a song
- ✓ Shown-song memory (1B): the server remembers the library results it showed and puts them after the songs that fit as well
- ✓ Preview and confirm in the chat (1B): the card shows the stored revision, another set, adding, removing, pinning and a stale refresh
- ✓ Duration modes and edits (6A): `total_length` with under, at most, at least, over and about, and proposal edits (another, add, remove)
- ✓ Interpreter suite (2A): 72 development and 56 held-out cases in [evals/interpreter](../evals/interpreter/README.md), sealed by checksum; no model has run against it
- ✓ Names: a name keeps its own queue, playlists, likes, play counts and shown songs, while music files and downloads stay shared
- ✓ Delete and trash: songs, albums and artists move to a `.musimo-trash` folder, Settings shows its size and can empty it or empty it after 30 days, and a trashed track is not downloaded again

## Finish the existing journey first

Search → inspect recording → choose destination/format → queue → see progress → handle failure → find the finished file in the library. The core flow is working in 0.4.0; validation of the complete path still depends on your chosen provider, the library setup and storage configuration.

## Next improvements

1. **Tailwind migration and themes: done.** Every screen is Tailwind utilities, every color is a theme token, and people can pick, build, export and import their own theme at `/settings/user`. `style.css` went from 3,874 lines to about 400. [The styling plan](tailwind-migration.md) keeps the record and the layout contract, and [architecture](architecture.md#styling) has the short guide for new screens. Still open from that plan: a second built-in theme and a real-device pass on a notched iPhone and Android with the keyboard up.
2. **Preview navigation context.** Library playback has previous, next, shuffle and repeat. The open question is whether catalog previews should have previous and next, and if so, whether that follows the album order, search results or an explicit preview queue.
3. **File replacement flow.** Different album editions are flagged and keep the download control enabled, but the worker currently appends the job ID to the filename when the target exists instead of offering to replace or keep both versions.
4. **Long-list performance.** Virtualized lists work for accessibility and touch targets but may benefit from further optimization for very large libraries or result sets.

## Release continuation

Public documentation and contribution templates are in place. Container releases need an inventory and licence/source-distribution review for the exact image, plus SBOM generation. [Releasing](releasing.md) lists concrete remaining checks.

Known measurement gaps after 0.4.0:

- Independent labels for the 100-case music-match corpus (corpus exists, labels pending), and SoundCloud rows in it so its thresholds can be measured
- Fifty distinct permitted music downloads (one public-domain fixture verified)
- Provider album throughput
- Representative 50k mixed-format library (synthetic 50k scan passes in 45s)
- Native arm64 performance on hardware (emulated build passes)
- Cold search latency still misses 400ms target (417ms median, provider at 410ms)
- Sustained idle CPU at 2.35% average (target 1%)

## Deferred implementation

Catalog imports from Spotify and Apple Music links (a pasted one is refused for now), cookie management, AcoustID matching, Discover recommendations, notifications, account connections, authentication, multi-user support and automatic release-edition filtering remain separate work. Artist downloads shipped in 0.4.0, and playlists and profiles on the sites above are pasted links, so neither is deferred any more. Do not add additional preview transport controls or autoplay until the user flow is defined.

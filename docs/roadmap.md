# Roadmap

What is left to build. A priority list, not a release promise. What shipped is in the [changelog](../CHANGELOG.md).

```
next improvements -> music bot and audio -> library -> Navidrome gaps -> identity -> release gaps
                                                                        deferred: not planned yet
```

## Next improvements

- A second built-in theme, and a real-device check on a notched iPhone and on Android with the keyboard up ([styling](tailwind-migration.md)).
- Preview previous and next: decide whether catalog previews follow album order, search results or a preview queue.
- File replacement: when the target file exists, the worker adds the job id to the name. Offer replace or keep both instead.
- Long-list performance for very large libraries and result sets.
- A ⧉ popout shortcut in the footer player ([Now Playing](now-playing-popout.md)).

## Discover page

Not built. This is a planned page of suggestions from your own library. It is not the chat's Discovery control (close, balanced, explore), which already ships.

```
your artists -> catalog albums -> drop owned, queued, hidden -> show the reason -> preview -> you queue
```

Three sections, each left out when it has nothing:

1. More from your artists: albums by chosen artists that are not fully in the library.
2. Finish an album: catalog albums with a verified missing count.
3. Related artists: optional, from a provider still to be tested, naming the seed artist as the reason.

Proposed endpoints: `GET /api/discover`, `PATCH /api/discover/preferences`, `POST /api/discover/refresh`, `POST /api/discover/hidden`. Reuse the catalog cache and rate budget. Store only seeds, mappings, hidden ids and refresh time.

Order: prove missing-album suggestions on a fixture library, then the page and its states, then hide and undo, then measure provider calls, then related artists. A suggestion never starts a download.

## Music bot and audio

- The tempo listen, then the embedding checkpoint and its 100-song neighbour listen, then a full-library scan ([song characteristics](audio-profile-spec.md)).
- V2 2A model runs against the sealed suite, then 3A (persona) and 4A (audio evidence) ([V2 gates](v2-gates.md)).
- A perceived-intensity measure, so energy words can turn on. 0.5.1 keeps energy off because loudness is not intensity.
- An embedding recipe for "more like this" and phrase search.
- The bot's filters: artists, excluded artists, genres, excluded genres, albums, years, favourites, play history, recent plays, song and list lengths, a count, "more like this", and tempo, energy and sound while their analysis is on. Excluded genres and albums arrived in contract version 7 (December 2026). There is no excluded album. A new filter touches the places listed in [Music bot API](music-bot-api.md#one-definition-of-the-filters).

## Library

- Fill genres for about 6,300 untagged tracks, per artist, stored apart from file tags ([genre mapping](genre-mapping.md)).
- Broad genres in the Library genre menus (a design choice to make first).
- "Appears on" on artist pages.
- Vinyl track numbers such as A1.

## Navidrome gaps

[Phases 2 to 6](navidrome-gap-plan.md): convert files the browser cannot play, smart lists and server-side history, optional scrobbling, browse from SQL, move repair. Phase 0 still needs the live-library listen and a backup restore check.

## Identity redesign

[V2 identity](v2-identity.md): recordings apart from files, so a moved file or a second copy keeps its history. Ten open questions wait for an answer before any step starts.

## Measurement and release gaps

The [open gates](measurements.md#open-gates), plus an SBOM and a licence review of the exact image ([releasing](releasing.md)).

## Deferred

Not planned yet: Spotify and Apple Music link imports (a pasted one is refused), cookie management, AcoustID matching, notifications, account connections, login or accounts (names shipped in 0.5.0, with no password), renaming or deleting a name, automatic release-edition filtering, custom quality presets, source update controls, opening a finished file's folder on a remote Docker host (today only Copy path), MusicBrainz secondary-type filtering in search, and playlist imports for artist downloads. SoundCloud pasted links download for real (19 September, [more sources](history/more-sources.md)); the SoundCloud match source has not been checked against live search or measured. No more preview transport controls or autoplay until the user flow is defined.

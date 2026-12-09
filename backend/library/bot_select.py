"""Song picking: the filters, the audio gates, the fill and the recheck.

This is the bottom of the music bot. The engine and the chat sit above it and it imports
neither: it reads the library through the store, the player and the audio profiles, and
calls no model.
"""

import math
from collections.abc import Callable, Iterable, Sequence
from dataclasses import replace
from datetime import UTC, datetime, timedelta
from zoneinfo import ZoneInfo

from pydantic import ValidationError

from backend.core.audio_recipes import Recipe, recipe_for
from backend.core.store import Store
from backend.core.text import normalize
from backend.library.audio_profile import (
    AudioProfiles,
    Vector,
    encode_phrase,
    percentile_bands,
)
from backend.library.bot_error import BotError
from backend.library.bot_plan import (
    ARTIST_CAP,
    MATCHED,
    MAX_SELECTION_SONGS,
    AudioGates,
    BotRequest,
    Kept,
    Search,
    ValidateSelection,
    _add_within,
    _same_artist,
    _uses_tempo,
    negation_only,
    uses_energy,
    uses_scalar,
    widen_single_bpm,
)
from backend.library.bot_text import (
    _artist_key,
    _coverage,
    _duration_sentence,
    _lean,
    _lean_sentence,
    _reply,
)
from backend.library.duration import (
    ABOUT_WINDOW,
    CANDIDATE_CAP,
    WORK_LIMIT,
    Item,
    TotalLength,
    fit,
    length_ms,
)
from backend.library.engine_contract import Filters, SearchFilters, same_name
from backend.library.genres import matches_genres
from backend.library.player import LibraryView, Player, StoredSong, playlist_number, song_list
from backend.library.selection import (
    Drawn,
    broad_order,
    need_for,
    new_seed,
    refine_order,
)


def _reference_tags(filters: Filters, reference: StoredSong | None) -> Filters:
    """The filters of "more like this" without an embedding recipe. Only saved tags establish
    similarity then, so the reference song's genres, or its artist when it has none, join."""
    if reference is None or not (reference.artist or reference.genre or reference.genres):
        raise BotError("Choose a reference song with artist or genre tags first.", 422)
    if reference.genres or reference.genre:
        return filters.model_copy(update={"genres": list(reference.genres) or [reference.genre]})
    return filters.model_copy(update={"artists": [reference.artist]})


def _artist_capped(search: Search) -> bool:
    """Whether the artist cap applies: on a library search, unless it asks for albums. An album
    is mostly one artist's songs, so a cap of two would cut it to two. The title rule still
    applies, so a second copy of a song is still left out."""
    return search.scope == "library" and not search.filters.albums


def _fits_plan(filters: Filters) -> bool:
    """Whether the names fit the limits of a plan. Typed names were checked on the way in, but
    saved tags have no limit on their length or number."""
    try:
        SearchFilters(artists=filters.artists, genres=filters.genres)
    except ValidationError:
        return False
    return True


class Selector:
    """Picks the songs of a search from the library, and rechecks a picked list."""

    def __init__(
        self,
        store: Store,
        player: Player,
        profiles: AudioProfiles | None = None,
        new_seed: Callable[[], int] = new_seed,
    ):
        self.store = store
        self.player = player
        self.profiles = profiles or AudioProfiles(store)
        # Where a library search gets its generation seed when the request names none.
        self.new_seed = new_seed

    def active_recipes(self) -> tuple[Recipe | None, Recipe | None]:
        """The scalar and embedding recipes the settings name. Empty, or unregistered, is off."""
        settings = self.store.current()
        scalar = recipe_for(settings.audio_scalar_recipe) if settings.audio_scalar_recipe else None
        embedding = (
            recipe_for(settings.audio_embedding_recipe) if settings.audio_embedding_recipe else None
        )
        if scalar is not None and scalar.kind != "scalar":
            scalar = None
        if scalar is not None:
            scalar = replace(scalar, energy=settings.audio_energy)
        if embedding is not None and embedding.kind != "embedding":
            embedding = None
        return scalar, embedding

    def liked(self) -> set[str]:
        number = playlist_number(self.player.liked_id())
        return set(song_list(self.store.playlist(number))) if number is not None else set()

    def _matches(
        self, song: StoredSong, filters: SearchFilters, liked: set[str], now: datetime
    ) -> bool:
        if filters.artists and not any(_same_artist(song.artist, name) for name in filters.artists):
            return False
        if any(_same_artist(song.artist, name) for name in filters.exclude_artists):
            return False
        if filters.albums and not any(same_name(song.album, name) for name in filters.albums):
            return False
        tags = song.genres or ((song.genre,) if song.genre else ())
        if filters.genres and not matches_genres(tuple(filters.genres), tags):
            return False
        # The same reading as `genres`, so "no hip hop" leaves out exactly what "hip hop" finds.
        if filters.exclude_genres and matches_genres(tuple(filters.exclude_genres), tags):
            return False
        if filters.year_from is not None and song.year < filters.year_from:
            return False
        if filters.year_to is not None and (not song.year or song.year > filters.year_to):
            return False
        if filters.favourites and song.song_id not in liked:
            return False
        if filters.history == "unplayed" and song.play_count > 0:
            return False
        if filters.history in {"played", "familiar"} and song.play_count <= 0:
            return False
        if song.duration < filters.min_seconds or (
            filters.max_seconds is not None and song.duration > filters.max_seconds
        ):
            return False
        if filters.target_seconds and not (math.isfinite(song.duration) and song.duration > 0):
            return False
        if filters.exclude_played_days and song.play_count > 0 and not song.last_played:
            return False
        if filters.exclude_played_days and song.last_played:
            try:
                played = datetime.fromisoformat(song.last_played.replace("Z", "+00:00"))
                if played.tzinfo is None:
                    played = played.replace(tzinfo=UTC)
                cutoff = now.replace(hour=0, minute=0, second=0, microsecond=0) - timedelta(
                    days=filters.exclude_played_days - 1
                )
                if played >= cutoff:
                    return False
            except ValueError:
                return False  # Unknown history cannot establish an explicit exclusion.
        return True

    def resolve(
        self,
        search: Search,
        request: BotRequest,
        now: datetime | None = None,
        kept: Kept | None = None,
        open_ids: Sequence[str] = (),
    ) -> dict[str, object]:
        """Pick the songs of one search. Its filters are the contract's `Filters`, so the
        total length, the songs never picked and the discovery lean are read from there.

        `now` pins the local clock for a caller that records it; None reads it here. `kept` is
        an edit's kept songs (see Kept). `open_ids` are the songs of the proposal a refinement
        or an edit was made from, which a discovery lean leans against. A follow-up is not
        merged here: the search is the whole request."""
        total_length = search.filters.total_length
        if total_length is not None and search.filters.target_seconds:
            raise BotError("A total length replaces target_seconds.", 422)
        kept = kept or Kept()
        if kept.ids and search.scope != "library":
            raise BotError("Kept songs belong to a library search.", 422)
        if search.filters.discovery != "balanced" and search.scope != "library":
            raise BotError("Discovery belongs to a library search.", 422)
        scalar, embedding = self.active_recipes()
        search = self._refuse_unmeasured(search, scalar, embedding)
        if search.action != "search":
            return _reply(search, [], 0.0, 0.0, search.explanation, request)
        # From here the action and scope are settled, and only the filters change.
        scope = search.scope
        filters = widen_single_bpm(search.filters)
        view = self.player.view()
        order = list(dict.fromkeys(request.queue_ids if scope == "queue" else request.proposal_ids))
        if scope != "library" and not order:
            raise BotError("There is no selection to refine. Ask for a library search first.", 422)
        reference = view.stored.get(request.reference_id or request.current_id or "")
        # The reply's plan lists the names searched for, unless they are tags it cannot hold.
        echo_names = True
        if filters.similar_to_current and embedding is None:
            filters = _reference_tags(filters, reference)
            echo_names = _fits_plan(filters)
        elif filters.sound and embedding is not None and negation_only(filters.sound):
            filters = filters.model_copy(update={"sound": ""})
        gates, miss, seed_vector = self._gates(filters, scalar, embedding, reference, view)
        if seed_vector is None and miss is None and filters.sound and embedding is not None:
            seed_vector = encode_phrase(embedding, filters.sound)
            if seed_vector is None:
                raise BotError("That description could not be read. Try other words.", 422)
        if now is None:
            now = datetime.now(ZoneInfo(self.store.current().music_timezone))
        liked = self.liked()
        # Every in-scope match is gated, then ordered. No song metadata is sent to Ollama here,
        # and files are only checked while the list is being filled. A refinement walks the
        # person's own order.
        songs: Iterable[StoredSong] = (
            view.stored.values()
            if scope == "library"
            else (view.stored[sid] for sid in order if sid in view.stored)
        )
        matched: list[StoredSong] = []
        # Songs in only at half or double their measured tempo. They walk after the rest.
        octave: set[str] = set()
        missing = {"missing_scalar": 0, "missing_vector": 0}
        # Kept songs are placed as they are, and excluded ones never come back.
        skip = set(filters.exclude_ids) | set(kept.ids)
        for song in songs:
            if song.song_id in skip:
                continue
            if miss is not None or not self._matches(song, filters, liked, now):
                continue
            verdict = gates.verdict(filters, song)
            if verdict in MATCHED:
                matched.append(song)
                if verdict == "octave":
                    octave.add(song.song_id)
            elif verdict != "out":
                missing[verdict] += 1
        seed_song = reference if filters.similar_to_current else None
        if seed_song is not None:
            # The seed of "more like this" is never its own match, so it must not set the scale
            # of fit either. _fill keeps the same rule as a safety net.
            seed_key = (normalize(seed_song.title), _artist_key(seed_song.artist))
            matched = [
                song
                for song in matched
                if song.song_id != seed_song.song_id
                and not (
                    seed_key[0] and (normalize(song.title), _artist_key(song.artist)) == seed_key
                )
            ]
        unknown_length = 0
        if total_length is not None:
            # A song with no usable length cannot count towards a total, so it is left out
            # and counted. Without a total it stays eligible, as before.
            known = [song for song in matched if length_ms(song.duration) is not None]
            unknown_length = len(matched) - len(known)
            matched = known
        # One rank key, never blended: cosine to the seed vector, or play count only when the
        # person asked for familiar music. Otherwise every match fits equally.
        relevance: dict[str, float] | None = None
        if seed_vector is not None and gates.vectors is not None:
            scores = gates.vectors.cosine(seed_vector)
            relevance = {s.song_id: round(scores.get(s.song_id, -2.0), 6) for s in matched}
        elif filters.history == "familiar":
            relevance = {s.song_id: round(math.log1p(s.play_count), 6) for s in matched}
        retained: list[StoredSong] = []
        # A fixed number of new songs after the kept ones: the limit and the fill add no more.
        fixed = kept.new_songs
        adding = fixed or 0
        if kept.ids or fixed is not None:
            # The engine checked that each is still in the library with a file. A number with
            # nothing kept still means "this many", so it caps the limit the same way.
            if any(sid not in view.stored for sid in kept.ids):
                raise BotError("A kept song is no longer in the library.", 409)
            retained = [view.stored[sid] for sid in kept.ids]
            if len(retained) + adding > MAX_SELECTION_SONGS:
                raise BotError("Adding those songs would exceed the 500-song selection limit.", 422)
            limit = (
                len(retained) + adding if fixed is not None else max(filters.limit, len(retained))
            )
            filters = filters.model_copy(update={"limit": limit})
        # What the fills and the reply read: the search with the filters as they now stand.
        search = replace(search, filters=filters)
        shown = frozenset(request.shown_ids)
        generation_seed: int | None = None
        drawn: Drawn | None = None
        prefer: dict[str, int] | None = None
        if scope == "library":
            prefer = _lean(filters.discovery, open_ids, matched, view, request, kept)
            generation_seed = (
                request.generation_seed if request.generation_seed is not None else self.new_seed()
            )
            need = need_for(
                filters.limit,
                adding,
                total_length.seconds if total_length is not None else filters.target_seconds,
                [s.duration for s in matched],
            )
            drawn = broad_order(
                [s.song_id for s in matched if s.song_id not in octave],
                generation_seed,
                need,
                relevance,
                shown,
                prefer,
            )
            if octave:
                # Direct matches first: an octave match is used only once they run out or are
                # capped. Each part is drawn on its own, so neither changes the other's order.
                later = broad_order(
                    [s.song_id for s in matched if s.song_id in octave],
                    generation_seed,
                    need,
                    relevance,
                    shown,
                    prefer,
                )
                drawn = Drawn(drawn.ids + later.ids, drawn.window, len(matched) > max(need, 1))
            walk = drawn.ids
        else:
            walk = refine_order([s.song_id for s in matched])
        candidates = [view.stored[sid] for sid in walk]
        duration: dict[str, object] | None = None
        if total_length is None:
            tracks, total = self._fill(view, search, retained, candidates, seed_song, fixed is None)
        else:
            tracks, total, duration = self._fill_total(
                view, search, candidates, seed_song, total_length, unknown_length, retained, fixed
            )
        added = tracks[len(retained) :]
        added_ids = {str(t["id"]) for t in added}
        position = {sid: index for index, sid in enumerate(walk)}
        if drawn is not None and relevance is not None:
            # A ranked draw is shown best fit first; the set and its length do not change.
            added.sort(
                key=lambda t: (
                    str(t["id"]) in octave,
                    -relevance[str(t["id"])],
                    position[str(t["id"])],
                )
            )
            tracks = tracks[: len(retained)] + added
        reused = [sid for sid in added_ids if sid in shown] if drawn is not None else []
        shortfall = max(0, filters.target_seconds - total)
        if total_length is not None and duration is not None and not duration["met"]:
            # Only a floor can be short. An unmet ceiling picked nothing shorter instead.
            if total_length.mode not in ("under", "at_most"):
                shortfall = max(0, total_length.seconds - total)
        noun = "song" if len(tracks) == 1 else "songs"
        summary = (
            f"{len(tracks)} {noun}, {round(total / 60, 1)} minutes. Based on saved library tags."
        )
        if filters.favourites:
            summary += " Favourites are songs in your Liked playlist."
        if filters.exclude_played_days:
            summary += f" Recent plays excluded using {self.store.current().music_timezone}."
        if duration is not None:
            summary += _duration_sentence(duration, fixed)
        elif shortfall:
            summary += f" {round(shortfall / 60, 1)} minutes short; no exclusions were relaxed."
        if adding and len(tracks) < len(retained) + adding:
            summary += (
                f" Could only add {max(0, len(tracks) - len(retained))} "
                f"of {adding} requested songs."
            )
        # Said only for a fresh selection that chose among more matches than it used. Adding to a
        # proposal is about the new songs alone, so it says nothing here.
        if (
            drawn is not None
            and drawn.sampled
            and added
            and len(added) < len(matched)
            and fixed is None
        ):
            fits = set(relevance.values()) if relevance is not None else set()
            if len(fits) <= 1:
                summary += f" Picked at random from {len(matched):,} matches."
            elif seed_vector is not None:
                summary += f" Picked from the closest of {len(matched):,} matches."
            else:
                summary += f" Picked from your most played of {len(matched):,} matches."
        if prefer is not None and added:
            summary += _lean_sentence(filters.discovery, [prefer[str(t["id"])] for t in added])
        if reused:
            repeats = (
                "1 song repeats from an earlier answer"
                if len(reused) == 1
                else f"{len(reused)} songs repeat from earlier answers"
            )
            # The walk puts unshown songs ahead of shown ones that fit as well. When no unshown,
            # unused match comes after a repeat, every unshown one was used or ruled out first, so
            # nothing else could be used. Otherwise a ranked draw reached the repeat before songs
            # that fit less, and whether those could have played is not known here: no reason.
            seen = shown | added_ids
            last_unshown = max(
                (position[s.song_id] for s in matched if s.song_id not in seen), default=-1
            )
            exhausted = all(position[sid] > last_unshown for sid in reused)
            summary += f" {repeats}; no other match could be used." if exhausted else f" {repeats}."
        if miss is not None:
            summary += f" {miss}"
        by_octave = sum(1 for sid in added_ids if sid in octave)
        if by_octave:
            summary += (
                " 1 of these matched at half or double its measured tempo."
                if by_octave == 1
                else f" {by_octave} of these matched at half or double their measured tempo."
            )
        library = list(view.stored.values())
        if uses_scalar(filters) and scalar is not None and gates.scalar is not None:
            # Energy is only on with its setting, so say what the search actually read.
            measured = "Tempo and energy" if scalar.energy else "Tempo"
            summary += f" {measured} from {scalar.id}:" + _coverage(
                gates.scalar, library, missing["missing_scalar"], _uses_tempo(filters)
            )
        if filters.similar_to_current and embedding is None:
            summary += " Similarity uses artist or genre tags, not audio analysis."
        elif (filters.similar_to_current or filters.sound) and embedding is not None:
            summary += f" Similarity uses the {embedding.id} sound profile:" + _coverage(
                gates.vectors, library, missing["missing_vector"]
            )
        if not echo_names:
            # Left out whole, never cut, which would name other music. The server refuses a plan
            # over its limits when it comes back, and `validate` reads the reference's tags again.
            search = search.with_filters(artists=[], genres=[])
        return _reply(
            search,
            tracks,
            total,
            shortfall,
            summary,
            request,
            generation_seed=generation_seed,
            duration=duration,
        )

    def _refuse_unmeasured(
        self, search: Search, scalar: Recipe | None, embedding: Recipe | None
    ) -> Search:
        """Clear audio fields a recipe that is off cannot answer, and refuse a search on them.

        The fields are cleared on every action, so a question that filled them does not echo
        them back in its plan, where a follow-up would pick them up.
        """
        filters = search.filters
        cleared: dict[str, object] = {}
        if scalar is None and uses_scalar(filters):
            cleared.update(
                {name: "" for name in ("tempo", "energy", "energy_compared", "tempo_compared")},
                tempo_min=None,
                tempo_max=None,
            )
        elif scalar is not None and not scalar.energy and uses_energy(filters):
            cleared.update(energy="", energy_compared="")
        # "More like this" keeps one rank key, the reference song, so a phrase beside it is
        # dropped rather than refused.
        phrase = filters.sound if not filters.similar_to_current else ""
        if filters.sound and (
            filters.similar_to_current or embedding is None or not embedding.text_aligned
        ):
            cleared["sound"] = ""
        if search.action != "search":
            return search.with_filters(**cleared) if cleared else search
        refusal = ""
        if scalar is None and uses_scalar(filters):
            refusal = "Tempo and energy need audio analysis, which is not enabled."
        elif scalar is not None and not scalar.energy and uses_energy(filters):
            refusal = (
                "Energy is not measured well enough to use yet, so it is switched off. Tempo works."
            )
        elif phrase and embedding is None:
            refusal = "Describing how music sounds needs audio analysis, which is not enabled."
        elif phrase and embedding is not None and not embedding.text_aligned:
            refusal = f"The {embedding.id} analysis cannot read a description of a sound."
        if not refusal:
            return search.with_filters(**cleared) if cleared else search
        return replace(search.with_filters(**cleared), action="unsupported", explanation=refusal)

    def _gates(
        self,
        filters: SearchFilters,
        scalar: Recipe | None,
        embedding: Recipe | None,
        reference: StoredSong | None,
        view: LibraryView,
    ) -> tuple[AudioGates, str | None, Vector | None]:
        """The gates for these filters, why nothing can match when the reference song is not
        measured, and the reference song's vector when "more like this" has one to rank by."""
        rows = self.profiles.profiles(scalar) if scalar is not None else None
        vectors = self.profiles.profiles(embedding) if embedding is not None else None
        bands = None
        reference_row = None
        miss = None
        seed: Vector | None = None
        if uses_scalar(filters) and rows is not None:
            # The bands also back half and double tempo, so with energy off there are none.
            if scalar is not None and scalar.energy:
                energies = [
                    row.energy
                    for song in view.stored.values()
                    if (row := rows.fresh(song)) is not None and row.energy is not None
                ]
                bands = percentile_bands(energies)
            if filters.energy_compared or filters.tempo_compared:
                if reference is None:
                    raise BotError("Choose a current or reference song to compare with.", 422)
                reference_row = rows.fresh(reference)
                if reference_row is None:
                    miss = (
                        f"The reference song has no {rows.recipe.id} measurement yet, "
                        "so there is nothing to compare it with."
                    )
                elif filters.tempo_compared and reference_row.tempo_bpm is None:
                    miss = (
                        f"The reference song has no sure {rows.recipe.id} tempo, "
                        "so there is nothing to compare it with."
                    )
        if filters.similar_to_current and vectors is not None:
            if reference is None:
                raise BotError("Choose a reference song first.", 422)
            # The seed must be measured from the file as it is now, like any gated song.
            if vectors.fresh(reference) is None:
                miss = (
                    f"The reference song has no {vectors.recipe.id} sound profile yet, "
                    "so there is nothing to compare it with."
                )
            else:
                seed = vectors.vector(reference.song_id)
        needs_vector = embedding is not None and bool(filters.similar_to_current or filters.sound)
        return AudioGates(rows, bands, reference_row, vectors, needs_vector), miss, seed

    def _fill(
        self,
        view: LibraryView,
        search: Search,
        retained: list[StoredSong],
        candidates: list[StoredSong],
        seed: StoredSong | None,
        to_target: bool = True,
    ) -> tuple[list[dict[str, object]], float]:
        """Walk the songs in the order resolve built and keep the ones that can play. That order
        is drawn for a library search and is the person's own for a refinement; it never reads
        song length, so a length target does not lean to short or long songs.

        The seed of "more like this" is never its own match, nor is another copy of it. A
        library search keeps the same title by the same artist once and lets an artist fill at
        most two places unless the search names it or asks for albums. Refining a proposal or
        the queue only filters that selection, so neither rule applies there. A song with no
        artist tag has no artist to cap or to share a title with. An edit's kept songs are
        placed as they are; they still count towards both rules, the limit and the length, and
        are never cut by either. With `to_target` the walk stops once the total reaches
        `target_seconds`; adding a set number of songs does not.
        """
        filters = search.filters
        capped = search.scope == "library"
        artist_capped = _artist_capped(search)
        named = {_artist_key(name) for name in filters.artists}
        kept: set[tuple[str, str]] = set()
        seed_key = (
            (normalize(seed.title), _artist_key(seed.artist)) if seed is not None else ("", "")
        )
        per_artist: dict[str, int] = {}
        tracks: list[dict[str, object]] = []
        total = 0.0
        for song, checked in [
            *((song, True) for song in retained),
            *((s, False) for s in candidates),
        ]:
            artist_key = _artist_key(song.artist)
            title_key = normalize(song.title)
            if not checked:
                if len(tracks) >= filters.limit or (
                    to_target and filters.target_seconds and total >= filters.target_seconds
                ):
                    break
                if seed is not None and song.song_id == seed.song_id:
                    continue
                if seed_key[0] and (title_key, artist_key) == seed_key:
                    continue
                # An untitled song is not "the same title" as another untitled one, and an
                # untagged artist is not the same artist as another untagged one.
                if capped and title_key and artist_key and (title_key, artist_key) in kept:
                    continue
                if (
                    artist_capped
                    and artist_key
                    and artist_key not in named
                    and per_artist.get(artist_key, 0) >= ARTIST_CAP
                ):
                    continue
                if self.player.local_file(song.song_id) is None:
                    continue
            tracks.append(view.by_song[song.song_id])
            total += song.duration
            kept.add((title_key, artist_key))
            per_artist[artist_key] = per_artist.get(artist_key, 0) + 1
        return tracks, total

    def _fill_total(
        self,
        view: LibraryView,
        search: Search,
        candidates: list[StoredSong],
        seed: StoredSong | None,
        total_length: TotalLength,
        unknown_length: int,
        retained: list[StoredSong] | None = None,
        fixed: int | None = None,
    ) -> tuple[list[dict[str, object]], float, dict[str, object]]:
        """Pick songs from the walk whose summed length meets `total_length`, and report how
        close it came. The first CANDIDATE_CAP songs that can play are searched, in the walk's
        order, so the front of the walk is preferred. The seed, the duplicate-title rule, the
        artist cap and the named-artist exception are those of `_fill`; the cap and the title
        rule are rules of the search here, not of the walk, so a song skipped for one total can
        be picked for another.

        `retained` are an edit's kept songs: always first, counted in the total, the cap and
        the title rule, never dropped. A kept song with no usable length stays and is counted
        as unknown. With `fixed` set (adding a number of songs), the walk takes the first songs
        that keep the total under the ceiling, up to that many, rather than searching for the
        closest total: the person asked for that many more songs, not a different set.
        """
        kept = retained or []
        capped = search.scope == "library"
        artist_capped = _artist_capped(search)
        named = {_artist_key(name) for name in search.filters.artists}
        seed_key = (
            (normalize(seed.title), _artist_key(seed.artist)) if seed is not None else ("", "")
        )

        def item(song: StoredSong, ms: int) -> Item:
            artist = _artist_key(song.artist)
            title = normalize(song.title)
            return Item(
                ms,
                artist if artist_capped and artist and artist not in named else None,
                (title, artist) if capped and title and artist else None,
            )

        def length(song: StoredSong) -> int:
            ms = length_ms(song.duration)
            assert ms is not None
            return ms

        # A kept song with no usable length adds nothing to the total and is counted as unknown,
        # but it still holds its place in the artist cap and the title rule.
        taken = [item(song, length_ms(song.duration) or 0) for song in kept]
        unknown_length += sum(1 for song in kept if length_ms(song.duration) is None)
        eligible = [
            song
            for song in candidates
            if not (seed is not None and song.song_id == seed.song_id)
            and not (seed_key[0] and (normalize(song.title), _artist_key(song.artist)) == seed_key)
        ]
        usable: list[StoredSong] = []
        cut = False
        for song in eligible:
            if len(usable) == CANDIDATE_CAP:
                cut = True
                break
            if self.player.local_file(song.song_id) is not None:
                usable.append(song)
        items = [item(song, length(song)) for song in usable]
        if fixed is None:
            found = fit(
                total_length.mode,
                total_length.seconds,
                items,
                [item(song, length(song)) for song in eligible],
                cut,
                max(0, search.filters.limit - len(kept)),
                ARTIST_CAP,
                taken=taken,
            )
        else:
            found = _add_within(total_length, items, taken, fixed, cut)
        tracks = [view.by_song[song.song_id] for song in kept] + [
            view.by_song[usable[index].song_id] for index in found.picked
        ]
        # Every total and deviation here comes from the whole milliseconds the search compared,
        # so `met` and the numbers cannot disagree at a boundary.
        target_ms = total_length.seconds * 1000
        total = found.total_ms / 1000
        alternative: dict[str, object] | None = None
        if found.alternative is not None:
            longer = [*kept, *(usable[index] for index in found.alternative)]
            alternative = {
                "ids": [song.song_id for song in longer],
                "tracks": [view.by_song[song.song_id] for song in longer],
                "total_seconds": found.alternative_ms / 1000,
                "deviation_seconds": (found.alternative_ms - target_ms) / 1000,
            }
        return (
            tracks,
            total,
            {
                "mode": total_length.mode,
                "target_seconds": total_length.seconds,
                "window_seconds": ABOUT_WINDOW if total_length.mode == "about" else 0,
                "total_seconds": total,
                "deviation_seconds": (found.total_ms - target_ms) / 1000,
                "met": found.met,
                "unmet_reason": found.unmet,
                "unknown_length": unknown_length,
                "kept": len(kept),
                "candidates": len(usable),
                "candidate_cap": CANDIDATE_CAP,
                "candidates_capped": cut,
                "work": found.work,
                "work_limit": WORK_LIMIT,
                "search_complete": found.complete,
                "alternative": alternative,
            },
        )

    def validate(self, selection: ValidateSelection) -> dict[str, object]:
        """Recheck a proposal before Play: tags, files, and the audio gates it was built on.

        The order, the generation seed and the shown songs are not rechecked, as the artist cap,
        the title rule and the length target never were."""
        changed = BotError(
            "The selection changed or a file is unavailable. Ask again before applying.", 409
        )
        view = self.player.view()
        liked = self.liked()
        now = datetime.now(ZoneInfo(self.store.current().music_timezone))
        scalar, embedding = self.active_recipes()
        search = selection.plan.search()
        # A plan that leaned on analysis that is now off cannot be rechecked, so it is stale.
        if self._refuse_unmeasured(search, scalar, embedding).action != search.action:
            raise changed
        filters = widen_single_bpm(search.filters)
        reference = view.stored.get(selection.reference_id or selection.current_id or "")
        try:
            if filters.similar_to_current and embedding is None:
                if not (filters.artists or filters.genres):
                    # resolve leaves out tags a plan cannot hold, so they are read again here.
                    # Tags that would have fit are left alone: such a plan is checked as before.
                    tagged = _reference_tags(filters, reference)
                    if not _fits_plan(tagged):
                        filters = tagged
            gates, miss, _ = self._gates(filters, scalar, embedding, reference, view)
        except BotError as exc:
            raise changed from exc
        if miss is not None:
            raise changed
        for sid in selection.ids:
            song = view.stored.get(sid)
            if (
                song is None
                or not self._matches(song, filters, liked, now)
                or gates.verdict(filters, song) not in MATCHED
                or self.player.local_file(sid) is None
            ):
                raise changed
        return {"tracks": [view.by_song[sid] for sid in selection.ids]}

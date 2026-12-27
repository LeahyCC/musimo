"""One name's library view, laid over the view every name shares.

A full view of a large library is hundreds of megabytes, and one was built for each name. Names
differ only in play counts and favourite artists, so each now gets its own rows and shares the
text and the song records inside them.
"""

from collections.abc import Mapping
from dataclasses import replace

from backend.library.browse import artist_summaries
from backend.library.songs import LibraryView


def listener_view(
    shared: LibraryView,
    plays: Mapping[str, tuple[int, str | None]],
    favourites: Mapping[str, str],
) -> LibraryView:
    """`shared` has no plays and no favourites, and is never changed here.

    Every row is copied, not only the played ones, because the player writes later plays and
    favourites into the rows of a view it has already handed out.
    """
    by_song = {song_id: dict(row) for song_id, row in shared.by_song.items()}
    albums = [dict(row) for row in shared.albums]
    album_rows = {str(row["id"]): row for row in albums}
    artists = [dict(row) for row in shared.artists]
    stored = dict(shared.stored)
    album_songs = dict(shared.album_songs)

    played_albums: set[str] = set()
    for song_id, (count, last_played) in plays.items():
        song = stored.get(song_id)
        if song is None:
            continue
        stored[song_id] = replace(song, play_count=count, last_played=last_played)
        by_song[song_id]["playCount"] = count
        played_albums.add(str(by_song[song_id]["albumId"]))
    for album_id in played_albums:
        album_songs[album_id] = [stored[song.song_id] for song in album_songs[album_id]]
        album_rows[album_id]["playCount"] = sum(song.play_count for song in album_songs[album_id])

    for artist in artists:
        starred = favourites.get(str(artist["id"]))
        if starred:
            artist["starred"] = starred

    return LibraryView(
        revision=shared.revision,
        token=shared.token,
        tracks=[by_song[str(row["id"])] for row in shared.tracks],
        albums=albums,
        artists=artists,
        summaries=artist_summaries(albums),
        facets=shared.facets,
        by_song=by_song,
        stored=stored,
        album_songs=album_songs,
        artist_albums={
            artist_id: [album_rows[str(row["id"])] for row in rows]
            for artist_id, rows in shared.artist_albums.items()
        },
        covers=shared.covers,
        # No sort here reads a play count or a favourite, so the shared order is this name's too.
        track_orders={
            sort: [by_song[str(row["id"])] for row in rows]
            for sort, rows in shared.track_orders.copy().items()
        },
        track_facets=shared.track_facets,
        album_orders={
            sort: [album_rows[str(row["id"])] for row in rows]
            for sort, rows in shared.album_orders.copy().items()
        },
    )

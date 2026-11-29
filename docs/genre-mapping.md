# Genre tag mapping

Lets the music bot answer "hip hop" with every song tagged Rap/Hip Hop, Hip-Hop, East Coast or Grime.

```
  tag in the file           broad genre
  Rap/Hip Hop  ---+
  Hip-Hop      ---+
  East Coast   ---+------->  hip-hop       <-- "hip hop", "rap"
  Grime        ---+
  Indie Rock/Rock Pop ---->  rock/metal + pop
  Alternative  ----------->  (none), still found as "alternative"
```

Each tag word maps to zero, one or two broad genres. Raw tags stay as they are in the files and the database, and stay searchable. A word not in the table works as a raw tag with no broad genre. The Library's genre menus still use raw tags only.

Counts are tracks carrying the word in a read-only snapshot of the library from 14 October 2026 (44,070 files, 2,935 with no genre). The live library may have more words. Rows with no count were not in that snapshot.

**?** marks a row decided by hand on 14 October: Alternative and Singer & Songwriter stay without a broad genre, soundtrack is its own genre, latin and world are kept apart, and Disco, Chill and Gospel take the genre shown.

| Tag word                  | Tracks | Broad genre                |
| ------------------------- | -----: | -------------------------- |
| Rock                      |  8,870 | rock/metal                 |
| Electro                   |  6,010 | electronic                 |
| Dance                     |  5,663 | electronic                 |
| Electronic                |  5,015 | electronic                 |
| Rap/Hip Hop               |  4,824 | hip-hop                    |
| Alternative               |  4,136 | none ?                     |
| Trance                    |  3,382 | electronic                 |
| Pop                       |  2,601 | pop                        |
| Metal                     |  1,257 | rock/metal                 |
| Hip-Hop                   |  1,152 | hip-hop                    |
| R&B                       |    861 | soul/R&B                   |
| Reggae                    |    687 | reggae                     |
| Dubstep                   |    622 | electronic                 |
| Techno/House              |    283 | electronic                 |
| Indie Rock                |    278 | rock/metal                 |
| Jazz                      |    267 | jazz                       |
| Indie Pop                 |    227 | pop                        |
| Films/Games               |    210 | soundtrack ?               |
| House                     |    199 | electronic                 |
| Hard Rock                 |    179 | rock/metal                 |
| Dub                       |    173 | reggae                     |
| Film Scores               |    157 | soundtrack ?               |
| Podcast                   |    154 | spoken                     |
| Country                   |    153 | folk/country               |
| Indie Rock/Rock Pop       |    148 | rock/metal + pop           |
| Folk                      |    133 | folk/country               |
| Rock & Roll/Rockabilly    |    133 | rock/metal                 |
| Soundtrack                |    129 | soundtrack ?               |
| Singer & Songwriter       |    128 | none ?                     |
| International Pop         |    113 | pop                        |
| Chill                     |     75 | electronic ?               |
| Latin Music               |     63 | latin ?                    |
| Comedy                    |     53 | spoken                     |
| Dancehall/Ragga           |     50 | reggae                     |
| Latin                     |     49 | latin ?                    |
| Kids                      |     46 | none                       |
| Christian                 |     46 | none                       |
| African Music             |     46 | world ?                    |
| Soul & Funk               |     44 | soul/R&B                   |
| Blues                     |     43 | blues                      |
| Disco                     |     40 | electronic ?               |
| Classical                 |     38 | classical                  |
| Grime                     |     37 | hip-hop                    |
| Gospel                    |     35 | soul/R&B ?                 |
| Ska                       |     34 | reggae                     |
| Asian Music               |     34 | world ?                    |
| Chill Out/Trip-Hop/Lounge |     29 | electronic                 |
| East Coast                |     26 | hip-hop                    |
| Bluegrass                 |     23 | folk/country               |
| Contemporary R&B          |     17 | soul/R&B                   |
| Asian                     |     15 | world ?                    |
| TV Soundtracks            |     14 | soundtrack ?               |
| Drum and Bass             |     12 | electronic + drum and bass |
| Liquid Drum and Bass      |        | electronic + drum and bass |
| Neurofunk                 |        | electronic + drum and bass |
| Jungle                    |        | electronic + drum and bass |
| Dancehall                 |      8 | reggae                     |
| Brazilian Music           |      6 | latin ?                    |
| Opera                     |      5 | classical                  |
| Indie Pop/Folk            |      5 | pop + folk/country         |
| Contemporary Soul         |      5 | soul/R&B                   |
| Traditional Mexicano      |      5 | latin ?                    |
| Reggaeton                 |      4 | latin ?                    |
| Non-Music - Radioplay     |      3 | spoken                     |
| African                   |      2 | world ?                    |
| Soul                      |      1 | soul/R&B                   |

## Broad genres

electronic, rock/metal, hip-hop, pop, soul/R&B, reggae, jazz, folk/country, world, classical, blues, latin, soundtrack, spoken, drum and bass.

## How the bot searches

A requested word matches a song when any of these hold:

- it names a broad genre in everyday words: "hip hop", "rap", "electronic", "edm", "r&b", "film score", "spoken word", "dnb" and so on;
- it equals one of the song's tags, ignoring case and extra spaces;
- it equals one part of a tag split at "/", so "house" finds Techno/House and "trip-hop" finds Chill Out/Trip-Hop/Lounge.

| Asked for       | Finds                                                  |
| --------------- | ------------------------------------------------------ |
| "hip hop"       | Rap/Hip Hop, Hip-Hop, East Coast, Grime                |
| "rock"          | the whole rock/metal group                             |
| "metal"         | only Metal                                             |
| "trance"        | only Trance                                            |
| "drum and bass" | Drum and Bass, Liquid Drum and Bass, Neurofunk, Jungle |
| "liquid"        | only Liquid Drum and Bass                              |
| "latin music"   | latin (a trailing "music" is optional)                 |
| "dance music"   | the Dance tag, not every electronic song               |

- A hyphen and a space are the same, and `&` means "and": "trip hop" is "trip-hop", "drum & bass" is "drum and bass". `dnb` and `drum n bass` are drum and bass too.
- `liquid`, `liquid dnb` and `liquid drum n bass` mean the liquid tag only.
- A tag value holding several genres split by ";" is split first.
- "More like this" passes the song's tags through the same rule, so a song tagged Pop finds the pop group.

## For developers

The table is `TAG_GENRES` in `backend/library/genres.py`; the everyday words are `GENRE_WORDS`, and the liquid shortcuts are `TAG_ALIASES`. To add a tag word, add it to `TAG_GENRES` and to the table above. `tests/test_genres.py` fails if a mapped word is missing from this page.

The bot's instructions tell the model to put genre words in `genres`, never `artists`. The server searches that list as given. It does not scan the request text for genre words, and does not move a genre word out of `artists`. `genre_words_in` is the phrase table the mapping tests use: longer phrases win, so "drum and bass" does not also mean "bass", and a request with a negation (no, not, without, except, excluding, other than, instead of, apart from) matches nothing, because "no hip hop" must not become hip hop. World, film, movie, films, games and music are left out because they show up in ordinary sentences.

`scripts/music_bot_benchmark.py` has six genre cases (hip hop, electronic, trance, drum and bass, rock from the 90s, rap from the 2000s). On 14 October Qwen passed 27 of 28 on two runs, missing "some rap from the 2000s" both times.

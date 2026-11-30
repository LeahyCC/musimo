// The types of the library page's mutations, so the views it renders can take them as props.
import type { UseMutationResult } from '@tanstack/react-query'
import type { z } from 'zod'

import type { emptySchema, libraryPlaylistDetailSchema, librarySelectionSchema } from '../../api'
import type { Collection, collectionTracks } from './library-sorts'

type CollectionTracks = Awaited<ReturnType<typeof collectionTracks>>
type Empty = z.infer<typeof emptySchema>

export type PlayCollection = UseMutationResult<
  CollectionTracks,
  Error,
  { kind: Collection; id: string; shuffled: boolean }
>
export type QueueCollection = UseMutationResult<
  CollectionTracks,
  Error,
  { kind: 'album' | 'playlist'; id: string; upNext: boolean }
>
export type PlayTracks = UseMutationResult<
  z.infer<typeof librarySelectionSchema>,
  Error,
  { shuffled: boolean }
>
export type RenamePlaylist = UseMutationResult<
  z.infer<typeof libraryPlaylistDetailSchema>,
  Error,
  { id: string; name: string }
>
export type DeletePlaylist = UseMutationResult<Empty, Error, string>
export type FavouriteArtist = UseMutationResult<Empty, Error, { id: string; favourite: boolean }>

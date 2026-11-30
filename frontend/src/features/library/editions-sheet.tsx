// The sheet that lists every edition of one album card on an artist's page.
import type { RefObject } from 'react'

import type { UseNavigateResult } from '@tanstack/react-router'
import { Disc3 } from 'lucide-react'

import type { LibraryAlbum } from '../../api'
import { ReviewDialog } from '../../components/review-sheet'
import { cx } from '../../lib/cx'
import { Button } from '../../ui'
import { songCount } from '../player/player'
import type { AlbumGroup } from './album-editions'
import { collectionArtClass, collectionRowClass, cover } from './collection-items'
import { textCompare } from './library-sorts'

type EditionsSheetProps = {
  artistId: string
  editionsSheet: RefObject<HTMLDialogElement | null>
  editionsSheetTitle: string
  openEditions: AlbumGroup<LibraryAlbum> | undefined
  setOpenGroupKey: (key: string) => void
  navigate: UseNavigateResult<string>
}

export function EditionsSheet({
  artistId,
  editionsSheet,
  editionsSheetTitle,
  openEditions,
  setOpenGroupKey,
  navigate,
}: EditionsSheetProps) {
  return (
    <ReviewDialog
      dialogRef={editionsSheet}
      titleId={editionsSheetTitle}
      eyebrow={`${openEditions?.editions.length ?? 0} EDITIONS`}
      title={openEditions?.name ?? ''}
      closeLabel="Close editions"
      onClose={() => setOpenGroupKey('')}
      footer={
        <Button className="w-full" onClick={() => editionsSheet.current?.close()}>
          Close
        </Button>
      }
    >
      <ul className="m-0 grid list-none gap-[6px] p-0">
        {[...(openEditions?.editions ?? [])]
          .sort(
            (a, b) =>
              (a.album.year ?? Number.MAX_SAFE_INTEGER) -
                (b.album.year ?? Number.MAX_SAFE_INTEGER) || textCompare(a.edition, b.edition),
          )
          .map(({ album, edition }) => (
            <li key={album.id}>
              <button
                className={cx(collectionRowClass, 'w-full text-left')}
                onClick={() => {
                  setOpenGroupKey('')
                  editionsSheet.current?.close()
                  void navigate({
                    to: '/library/artists/$artistId/albums/$albumId',
                    params: { artistId, albumId: album.id },
                  })
                }}
              >
                <span className={collectionArtClass}>
                  {album.coverArt ? (
                    <img
                      src={cover(album.coverArt)}
                      alt=""
                      loading="lazy"
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <Disc3 />
                  )}
                </span>
                <span className="grid min-w-0 gap-[4px]">
                  <strong className="[overflow-wrap:anywhere]">
                    {edition || 'Standard edition'}
                  </strong>
                  <small className="text-muted">
                    {[album.year ? String(album.year) : '', songCount(album.songCount)]
                      .filter(Boolean)
                      .join(' · ')}
                  </small>
                </span>
              </button>
            </li>
          ))}
      </ul>
    </ReviewDialog>
  )
}

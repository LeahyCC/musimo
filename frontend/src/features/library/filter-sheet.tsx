// The phone's filter sheet body: sort, show, genre and year filters, and the view toggle.
import { FieldSelect, textLinkClassName } from '../../ui'
import { FilterMenu, LayoutToggle, type ViewMode } from './collection-items'
import type { useLibraryBrowse } from './library-browse'
import type { LibraryTab } from './library-params'
import { viewSorts } from './library-sorts'

type FilterSheetBodyProps = {
  tab: LibraryTab
  browse: ReturnType<typeof useLibraryBrowse>
  sort: string
  visibility: string
  artistShow: string
  facetsShown: boolean
  genres: string[]
  years: string[]
  selectedGenres: string[]
  selectedYears: string[]
  layout: ViewMode
  setLayout: (layout: ViewMode) => void
  activeFilters: number
}

// What the sort, filter and view controls are, in one column. A phone keeps them here rather than
// in a toolbar, so the first album is on the first screen.
export function FilterSheetBody({
  tab,
  browse,
  sort,
  visibility,
  artistShow,
  facetsShown,
  genres,
  years,
  selectedGenres,
  selectedYears,
  layout,
  setLayout,
  activeFilters,
}: FilterSheetBodyProps) {
  return (
    <div className="grid gap-[14px]">
      <label className="grid gap-[6px] text-small text-muted">
        Sort by
        <FieldSelect
          tone="sunken"
          aria-label={`Sort ${tab}`}
          value={sort}
          onChange={(event) => browse.setSort(event.target.value)}
        >
          {viewSorts[tab].map((option) => (
            <option value={option.value} key={option.value}>
              {option.label}
            </option>
          ))}
        </FieldSelect>
      </label>
      {tab === 'playlists' && (
        <label className="grid gap-[6px] text-small text-muted">
          Show
          <FieldSelect
            tone="sunken"
            aria-label="Filter playlists"
            value={visibility}
            onChange={(event) => browse.setVisibility(event.target.value)}
          >
            <option value="all">All playlists</option>
            <option value="public">Public</option>
            <option value="private">Private</option>
          </FieldSelect>
        </label>
      )}
      {tab === 'artists' && (
        <label className="grid gap-[6px] text-small text-muted">
          Show
          <FieldSelect
            tone="sunken"
            aria-label="Show artists"
            value={artistShow}
            onChange={(event) => browse.setShow(event.target.value)}
          >
            <option value="">All artists</option>
            <option value="favourites">Favourites</option>
            <option value="played">Played</option>
            <option value="unplayed">Never played</option>
          </FieldSelect>
        </label>
      )}
      {facetsShown && (
        <>
          <FilterMenu
            label="Genres"
            options={genres}
            selected={selectedGenres}
            onToggle={(value) => browse.toggleGenre(value)}
          />
          <FilterMenu
            label="Years"
            options={years}
            selected={selectedYears}
            onToggle={(value) => browse.toggleYear(value)}
          />
        </>
      )}
      {tab !== 'tracks' && (
        <div className="flex items-center justify-between gap-[12px] text-small text-muted">
          View
          <LayoutToggle layout={layout} onChange={setLayout} />
        </div>
      )}
      {activeFilters > 0 && (
        <button
          type="button"
          data-ui="text-link"
          className={textLinkClassName('self-start')}
          onClick={browse.clearFilters}
        >
          Clear filters
        </button>
      )}
    </div>
  )
}

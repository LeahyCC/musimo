import { describe, expect, it } from 'vitest'

import { defaultPlaylistName, foldLabel, openingSongs } from './card-text'

const songs = Array.from({ length: 8 }, (_, index) => ({ id: `song-${index}` }))
const ids = (list: { id: string }[]) => list.map((song) => song.id)

describe('openingSongs', () => {
  it('opens a long stored list on its sample, in the order of the list', () => {
    const preview = { complete: false, sampleIds: ['song-6', 'song-1', 'song-gone'] }
    expect(ids(openingSongs(songs, preview))).toEqual(['song-1', 'song-6'])
  })

  it('has nothing to fold a short stored list down to', () => {
    expect(openingSongs(songs, { complete: true, sampleIds: ['song-1'] })).toEqual([])
  })

  it('opens on the first five songs with no stored revision', () => {
    expect(ids(openingSongs(songs, null))).toEqual(ids(songs.slice(0, 5)))
  })
})

describe('foldLabel', () => {
  it('says what folding the list goes back to', () => {
    expect(foldLabel(false, true, 40)).toBe('See all 40 songs')
    expect(foldLabel(true, true, 40)).toBe('Show the sample')
    expect(foldLabel(true, false, 40)).toBe('Show fewer')
  })
})

describe('defaultPlaylistName', () => {
  it('names a playlist after its first three filters', () => {
    expect(defaultPlaylistName(['Rock', '1990s', 'Favourites', 'Unplayed'])).toBe(
      'Rock, 1990s, Favourites',
    )
  })

  it('falls back when there are no filters', () => {
    expect(defaultPlaylistName([])).toBe('Music bot selection')
    expect(defaultPlaylistName([], 'Your selection')).toBe('Your selection')
  })

  it('stays within the length the server accepts', () => {
    expect(defaultPlaylistName(['x'.repeat(150), 'y'.repeat(150)])).toHaveLength(200)
  })
})

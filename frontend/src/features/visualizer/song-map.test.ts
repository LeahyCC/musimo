import { describe, expect, it } from 'vitest'

import { mapSong, sectionAt } from './song-map'

type Band = [number, number, number]

// A point at the song's own average in every band, as the server scales them.
const AVERAGE: Band = [0.25, 0.25, 0.25]
const POINTS = 800

/**
 * A waveform from a description: for each stretch of the song (in seconds), how loud the bar is
 * and how full each band is. A function gives a value that changes through the stretch, 0 to 1.
 */
type Stretch = {
  to: number
  peak: number | ((into: number) => number)
  band: Band | ((into: number) => Band)
}

function waveform(length: number, stretches: Stretch[]) {
  const peaks: number[] = []
  const bands: Band[] = []
  for (let point = 0; point < POINTS; point++) {
    const time = (point / POINTS) * length
    const index = stretches.findIndex((stretch) => time < stretch.to)
    const stretch = stretches[index] ?? stretches[stretches.length - 1]
    if (!stretch) continue
    const from = stretches[index - 1]?.to ?? 0
    const into = (time - from) / (stretch.to - from)
    peaks.push(typeof stretch.peak === 'function' ? stretch.peak(into) : stretch.peak)
    bands.push(typeof stretch.band === 'function' ? stretch.band(into) : stretch.band)
  }
  return { peaks, bands }
}

const QUIET: Band = [0.03, 0.3, 0.05]
const FULL: Band = [0.45, 0.25, 0.3]

// 240 s: quiet, a build, a drop, a breakdown, straight into a second full part, then a fade.
const shaped = () =>
  waveform(240, [
    { to: 30, peak: 0.45, band: QUIET },
    { to: 45, peak: (into) => 0.2 + 0.5 * into, band: (into) => [0, 0.25, 0.2 + 0.6 * into] },
    { to: 105, peak: 0.9, band: FULL },
    { to: 150, peak: 0.45, band: QUIET },
    { to: 210, peak: 0.9, band: FULL },
    { to: 240, peak: (into) => 0.9 * (1 - into), band: (into) => [0.45 * (1 - into), 0.1, 0.2] },
  ])

describe('the song map', () => {
  it('finds the quiet parts, the builds, the drops and the outro', () => {
    const { peaks, bands } = shaped()
    const map = mapSong(peaks, bands, 240)
    expect(map?.sections.map((section) => section.kind)).toEqual([
      'quiet',
      'build',
      'full',
      'quiet',
      'build',
      'full',
      'quiet',
    ])
    const starts = map?.sections.map((section) => section.start) ?? []
    // The first build is the climb in level. The second drop comes out of a flat quiet part, so
    // its build is the last 16 s before it.
    const expected = [0, 30, 45, 105, 134, 150, 210]
    starts.forEach((start, i) => expect(Math.abs(start - (expected[i] ?? 0))).toBeLessThan(3))
    // The drops are placed tighter than the rest: within the slack the detector listens over.
    expect(Math.abs((starts[2] ?? 0) - 45)).toBeLessThanOrEqual(map?.slack ?? 0)
    expect(Math.abs((starts[5] ?? 0) - 150)).toBeLessThanOrEqual(map?.slack ?? 0)
    expect(map?.sections.map((section) => section.drop)).toEqual([
      false,
      false,
      true,
      false,
      false,
      true,
      false,
    ])

    expect(map?.sections.map((section) => section.outro)).toEqual([
      false,
      false,
      false,
      false,
      false,
      false,
      true,
    ])
  })

  it('gives each section the next one’s start as its end', () => {
    const { peaks, bands } = shaped()
    const sections = mapSong(peaks, bands, 240)?.sections ?? []
    sections.forEach((section, i) => expect(section.end).toBe(sections[i + 1]?.start ?? 240))
  })

  it('says which section a moment is in', () => {
    const { peaks, bands } = shaped()
    const map = mapSong(peaks, bands, 240)
    if (!map) throw new Error('no map')
    expect(sectionAt(map, 0).index).toBe(0)
    expect(sectionAt(map, 60).section?.kind).toBe('full')
    expect(sectionAt(map, 120).section?.kind).toBe('quiet')
    expect(sectionAt(map, 239).section?.outro).toBe(true)
  })

  it('maps a song that never changes as one full part', () => {
    const { peaks, bands } = waveform(200, [{ to: 200, peak: 0.6, band: AVERAGE }])
    expect(mapSong(peaks, bands, 200)?.sections).toEqual([
      { start: 0, end: 200, kind: 'full', drop: false, outro: false },
    ])
  })

  // The bar heights are stretched to the song's own range, so a pad that swells looks dramatic in
  // them. Against its own average it barely moves, which is what the map goes by.
  it('does not cut a pad that swells and falls into sections', () => {
    const swell = (into: number) => 0.65 + 0.3 * Math.sin(into * Math.PI * 2 * 10)
    const { peaks, bands } = waveform(120, [
      { to: 120, peak: swell, band: (into) => [0.25 * swell(into) * 1.5, 0.25, 0.25] },
    ])
    expect(mapSong(peaks, bands, 120)?.sections).toHaveLength(1)
  })

  it('does not call a part a drop when the bass was there all along', () => {
    const { peaks, bands } = waveform(120, [
      { to: 60, peak: 0.5, band: [0.25, 0.1, 0.05] },
      { to: 120, peak: 0.9, band: [0.25, 0.45, 0.45] },
    ])
    const sections = mapSong(peaks, bands, 120)?.sections ?? []
    expect(sections).toHaveLength(2)
    expect(sections[1]?.drop).toBe(false)
  })

  // Many builds do not get louder: the bass is pulled out and a riser sits over the top. So the
  // run-up to every drop is held, climb or no climb.
  it('holds the last 16 seconds before a drop that the level does not climb into', () => {
    const { peaks, bands } = waveform(120, [
      { to: 60, peak: 0.4, band: QUIET },
      { to: 120, peak: 0.9, band: FULL },
    ])
    const sections = mapSong(peaks, bands, 120)?.sections ?? []
    expect(sections.map((section) => section.kind)).toEqual(['quiet', 'build', 'full'])
    expect(sections[1]?.start).toBeCloseTo(44, 0)
    expect(sections[2]?.drop).toBe(true)
  })

  it('makes a short part before a drop all build', () => {
    const { peaks, bands } = waveform(120, [
      { to: 40, peak: 0.9, band: FULL },
      { to: 58, peak: 0.4, band: QUIET },
      { to: 120, peak: 0.9, band: FULL },
    ])
    const sections = mapSong(peaks, bands, 120)?.sections ?? []
    expect(sections.map((section) => section.kind)).toEqual(['full', 'build', 'full'])
  })

  // A breakdown keeps its vocal and chords. What it has lost is the low end.
  it('calls a part quiet when only its bass has gone', () => {
    const { peaks, bands } = waveform(180, [
      { to: 60, peak: 0.9, band: FULL },
      { to: 120, peak: 0.7, band: [0.12, 0.4, 0.4] },
      { to: 180, peak: 0.9, band: FULL },
    ])
    const sections = mapSong(peaks, bands, 180)?.sections ?? []
    expect(sections[1]?.kind).toBe('quiet')
  })

  // A dance track's outro keeps the beat and strips the rest, for the next song to mix in over.
  it('calls a last part the song falls into the outro, though the beat carries on', () => {
    const { peaks, bands } = waveform(180, [
      { to: 40, peak: 0.5, band: QUIET },
      { to: 120, peak: 0.9, band: [0.45, 0.4, 0.4] },
      { to: 180, peak: 0.6, band: [0.27, 0.15, 0.15] },
    ])
    const sections = mapSong(peaks, bands, 180)?.sections ?? []
    expect(sections.at(-1)).toMatchObject({ kind: 'full', outro: true })
    expect(sections.at(-2)?.outro).toBe(false)
  })

  it('calls a quiet ending the outro even when it does not fade', () => {
    const { peaks, bands } = waveform(120, [
      { to: 80, peak: 0.9, band: FULL },
      { to: 120, peak: 0.4, band: QUIET },
    ])
    const sections = mapSong(peaks, bands, 120)?.sections ?? []
    expect(sections.at(-1)).toMatchObject({ kind: 'quiet', outro: true })
  })

  // A live medley whose second song is the quieter one falls just the same.
  it('does not call half the track an outro', () => {
    const { peaks, bands } = waveform(400, [
      { to: 150, peak: 0.9, band: [0.45, 0.4, 0.4] },
      { to: 400, peak: 0.6, band: [0.2, 0.2, 0.2] },
    ])
    const sections = mapSong(peaks, bands, 400)?.sections ?? []
    expect(sections).toHaveLength(2)
    expect(sections.every((section) => !section.outro)).toBe(true)
  })

  it('allows more slack on a long track, where a point covers more time', () => {
    const { peaks, bands } = waveform(3600, [{ to: 3600, peak: 0.6, band: AVERAGE }])
    expect(mapSong(peaks, bands, 240)?.slack).toBe(1)
    expect(mapSong(peaks, bands, 3600)?.slack).toBeCloseTo(6.75)
  })

  it('makes no map without bands, a length, or enough song', () => {
    const { peaks, bands } = shaped()
    expect(mapSong(peaks, undefined, 240)).toBeUndefined()
    expect(mapSong(peaks, bands.slice(0, 10), 240)).toBeUndefined()
    expect(mapSong(peaks, bands, 0)).toBeUndefined()
    expect(mapSong(peaks, bands, Number.NaN)).toBeUndefined()
    expect(mapSong(peaks, bands, 20)).toBeUndefined()
    expect(mapSong([0.5, 0.5], [AVERAGE, AVERAGE], 240)).toBeUndefined()
  })
})

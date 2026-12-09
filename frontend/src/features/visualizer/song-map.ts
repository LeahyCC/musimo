// Reads a song's shape from its waveform before it plays: where the quiet parts, the builds and
// the full parts are, and which full parts arrive as a drop.
//
//   waveform (800 points) ──► how full each point is, against the song's own average
//                         ──► a boundary wherever the next 8 s differ enough from the last 8 s
//                         ──► quiet / build / full, a drop, the outro
//
//        quiet       build  full          quiet     build  full          outro
//   ░░░░░░░░░░░░░░▒▒▒▒▒▓▓████████████████░░░░░░░░░▒▒▒▒▒▓▓███████████████▓▒▒░░
//                      ▲ drop                            ▲ drop
//
// The older detector split every song into thirds and got faster in each, whatever was playing.
//
// "Full" is measured from the bass, mids and highs, each against its own average over the song.
// The bar heights are not used for this: they are stretched to the song's own range, so a song
// that barely changes level would look as dramatic as one that drops to nothing. The heights are
// used only for which way the level is heading (a build, a fade).
//
// A map is a guess from a coarse picture. A point is 0.3 s of a four minute song and 4.5 s of an
// hour long mix, so a boundary is "about here", and the detector listens for the exact moment.

/** [bass, mids, highs] at one point, each 0 to 1 with the band's average at `BAND_AVERAGE`. */
type Band = readonly [number, number, number]

export type SectionKind = 'quiet' | 'build' | 'full'

export type Section = {
  /** Seconds from the start of the song. `end` is the next section's start. */
  start: number
  end: number
  kind: SectionKind
  /** A full part that arrives with the bass coming in hard. */
  drop: boolean
  /** The last stretch, quiet or fading out. */
  outro: boolean
}

export type SongMap = {
  sections: readonly Section[]
  /** How far off a boundary may be, in seconds: more for a long track with coarse points. */
  slack: number
}

// The server sends each band with four times its average as 1.
const BAND_AVERAGE = 0.25
// Bass is what leaves in a breakdown and comes back in a drop, so it counts for most.
const BASS_WEIGHT = 0.6
// A band at twice its average is as full as it gets: one cymbal crash should not outweigh a part.
const FULLEST = 2
// A part is quiet when it is under this share of the song's average fullness, or its bass alone
// is under this share of the song's average bass. A breakdown keeps its vocal and its chords, so
// its fullness stays up. What it has lost is the low end.
const QUIET_BELOW = 0.7
// How much sound either side of a point is compared, and how different the two must be (in shares
// of the song's average) to be a boundary. A pad that swells and falls every few seconds differs
// by about 0.25; a breakdown differs by 1.
const COMPARE_SECONDS = 8
const BOUNDARY_CHANGE = 0.4
/** Two boundaries closer than this are one. */
const SHORTEST_SECTION_SECONDS = 8
// A drop: fullness up by this much, with the bass at least near its average afterwards and up by
// this much itself.
const DROP_CHANGE = 0.5
const DROP_BASS = 0.8
const DROP_BASS_CHANGE = 0.5
// A build is the run-up to a drop, where the picture holds. Where the level keeps rising into the
// drop, it is that climb: it may wobble by `SLIP` on the way, must rise by `BUILD_RISE` of the
// song's range in all, and is this long at most. Many builds do not climb in level at all (the
// bass is pulled out and a riser comes in over it), so with no climb it is the last
// `RUN_UP_SECONDS`, eight bars at 120 beats a minute.
const SMOOTH_SECONDS = 1.5
const SLIP = 0.03
const BUILD_RISE = 0.15
const LONGEST_BUILD_SECONDS = 32
const SHORTEST_BUILD_SECONDS = 4
const RUN_UP_SECONDS = 16
// A fade-out: the level falling to the end by this much of the song's range, over this long.
const FADE_FALL = 0.4
const SHORTEST_FADE_SECONDS = 5
const FLAT_SECONDS = 3
const LONGEST_FADE_SECONDS = 60
// An outro the song falls into is a minute or so. A live medley whose second song is the quieter
// one falls just the same, and that is half the track, not a way out.
const LONGEST_OUTRO_SECONDS = 90
const LONGEST_OUTRO_SHARE = 1 / 3
/** A song shorter than this has no shape worth mapping. */
const SHORTEST_SONG_SECONDS = 30
const LEAST_SLACK_SECONDS = 1

// The mean of `values` from `start` up to `end`, both clamped to the list.
function mean(values: Float64Array, start: number, end: number) {
  const from = Math.max(0, start)
  const to = Math.min(values.length, end)
  let sum = 0
  for (let i = from; i < to; i++) sum += values[i] ?? 0
  return to > from ? sum / (to - from) : 0
}

function smoothed(values: Float64Array, reach: number) {
  return Float64Array.from(values, (_, i) => mean(values, i - reach, i + reach + 1))
}

/** How full each point is, with the song's average at 1. */
function fullness(bands: readonly Band[]) {
  return Float64Array.from(bands, ([bass, mids, highs]) => {
    const low = Math.min(FULLEST, bass / BAND_AVERAGE)
    const rest = Math.min(FULLEST, (mids + highs) / 2 / BAND_AVERAGE)
    return BASS_WEIGHT * low + (1 - BASS_WEIGHT) * rest
  })
}

/**
 * The song's sections, from the waveform the seek bar already has. `length` is the song's length
 * in seconds. Undefined for a song too short to have a shape, with no length yet, or from a server
 * that sends no bands: the bar heights alone turn a pad's swells into sections.
 */
export function mapSong(
  peaks: readonly number[],
  bands: readonly Band[] | undefined,
  length: number,
): SongMap | undefined {
  const count = peaks.length
  if (!bands || bands.length !== count) return undefined
  if (!(length >= SHORTEST_SONG_SECONDS) || count < 16) return undefined
  const each = length / count
  const points = (seconds: number) => Math.max(1, Math.round(seconds / each))
  const full = fullness(bands)
  const bass = Float64Array.from(bands, ([low]) => low / BAND_AVERAGE)
  const level = smoothed(Float64Array.from(peaks), points(SMOOTH_SECONDS))
  const reach = Math.max(3, points(COMPARE_SECONDS))
  const change = (values: Float64Array, at: number) =>
    mean(values, at, at + reach) - mean(values, at - reach, at)

  // A boundary is where the change peaks, and the strongest wins when two are close.
  const least = points(SHORTEST_SECTION_SECONDS)
  const cuts: number[] = []
  for (let at = least; at < count - least; at++) {
    const here = Math.abs(change(full, at))
    if (here < BOUNDARY_CHANGE) continue
    let top = true
    for (let near = at - least; near <= at + least && top; near++)
      if (near !== at && Math.abs(change(full, near)) > here) top = false
    if (top && (cuts.length === 0 || at - (cuts[cuts.length - 1] ?? 0) >= least)) cuts.push(at)
  }

  // The fade-out: back from the end for as long as the level three seconds earlier was higher.
  const flat = points(FLAT_SECONDS)
  let fade = count - 1
  while (fade > 0 && (count - fade) * each <= LONGEST_FADE_SECONDS) {
    if ((level[Math.max(0, fade - flat)] ?? 0) - (level[fade] ?? 0) < SLIP) break
    fade -= 1
  }
  const fades =
    (count - fade) * each >= SHORTEST_FADE_SECONDS &&
    (level[fade] ?? 0) - (level[count - 1] ?? 0) >= FADE_FALL
  const body = fades ? cuts.filter((cut) => cut < fade - least) : cuts

  type Part = { at: number; kind: SectionKind; drop: boolean; outro: boolean }
  const parts: Part[] = [{ at: 0, kind: 'full', drop: false, outro: false }]
  body.forEach((cut, index) => {
    const dropped =
      change(full, cut) >= DROP_CHANGE &&
      mean(bass, cut, cut + reach) >= DROP_BASS &&
      change(bass, cut) >= DROP_BASS_CHANGE
    if (dropped) {
      // The build: back from the drop for as long as the level three seconds earlier was lower,
      // then on down to where the climb began. It starts clear of the drop itself, which the
      // smoothing would otherwise count as part of the climb.
      const floor = Math.max(body[index - 1] ?? 0, cut - points(LONGEST_BUILD_SECONDS))
      const top = Math.max(floor, cut - points(SMOOTH_SECONDS))
      let from = top
      while (from - flat >= floor && (level[from - flat] ?? 0) <= (level[from] ?? 0) - SLIP)
        from -= 1
      const climbed = from < top
      while (climbed && from > floor && (level[from - 1] ?? 0) <= (level[from] ?? 0)) from -= 1
      const rises =
        (cut - from) * each >= SHORTEST_BUILD_SECONDS &&
        (level[top] ?? 0) - (level[from] ?? 0) >= BUILD_RISE
      if (!rises) from = Math.max(floor, cut - points(RUN_UP_SECONDS))
      // A build that reaches back to the last boundary, or nearly, is that whole section.
      const last = parts[parts.length - 1]
      if (last && from - last.at < least / 2) last.kind = 'build'
      else parts.push({ at: from, kind: 'build', drop: false, outro: false })
    }
    parts.push({ at: cut, kind: 'full', drop: dropped, outro: false })
  })
  if (fades) parts.push({ at: fade, kind: 'quiet', drop: false, outro: true })
  // A last part that the song falls into, with no fade, is still its way out: the beat carries
  // on with everything else stripped away, for the next song to be mixed in over.
  const lastCut = body[body.length - 1]
  const lastPart = parts[parts.length - 1]
  const short =
    lastCut !== undefined &&
    (count - lastCut) * each <= Math.min(LONGEST_OUTRO_SECONDS, length * LONGEST_OUTRO_SHARE)
  if (!fades && lastCut !== undefined && lastPart && short)
    lastPart.outro = change(full, lastCut) <= -BOUNDARY_CHANGE

  const sections = parts.map((part, index): Section => {
    const end = parts[index + 1]?.at ?? count
    const quiet = Math.min(mean(full, part.at, end), mean(bass, part.at, end)) < QUIET_BELOW
    return {
      start: part.at * each,
      end: end * each,
      kind: part.kind === 'full' && quiet ? 'quiet' : part.kind,
      drop: part.drop,
      outro: part.outro,
    }
  })
  // A song that ends on a quiet part, with no fade, is still on its way out.
  const last = sections[sections.length - 1]
  if (last && sections.length > 1 && last.kind === 'quiet') last.outro = true

  return { sections, slack: Math.max(LEAST_SLACK_SECONDS, 1.5 * each) }
}

/** The section `position` (seconds into the song) is in, and its place in the list. */
export function sectionAt(map: SongMap, position: number) {
  let index = 0
  for (let i = 0; i < map.sections.length; i++)
    if (position >= (map.sections[i]?.start ?? Infinity)) index = i
  return { index, section: map.sections[index] }
}

// Only the names: the presets themselves are loaded with the stage, so the pickers stay cheap.
import {
  getBasePresetKeys,
  getExtraPresetKeys,
  getImagePresetKeys,
  getMD1PresetKeys,
} from 'butterchurn-presets/presetPackMeta.js'

import { HARD_PRESETS, PULSE_PRESETS, SOFT_PRESETS } from './visualizer-scenes'
import type { Scene } from './visualizer-scenes'
import {
  WATCHED_HARD_PRESETS,
  WATCHED_PULSE_PRESETS,
  WATCHED_SOFT_PRESETS,
} from './visualizer-scenes-watched'

/** One of butterchurn's preset packs. Each is a file of its own, fetched when a preset needs it. */
export type PresetPack = 'base' | 'extra' | 'image' | 'md1'

/**
 * Presets in the packs that are left out of every list, so nothing can land on one.
 *
 * The first four do not draw anywhere, found by loading every one in Chromium: two stop while
 * their equations compile ("float unrepresentable in integer range") and two only ever draw
 * black. The last three draw black on Direct3D, which is what Chrome and Edge draw with on
 * Windows, and draw on OpenGL, Vulkan and the software renderer. They were found by watching
 * every preset on a graphics card (`scripts/watch-presets.ts`). They are out for everyone and
 * not only on Windows: the app does not ask what draws its pictures, and a preset that is black
 * for most people on Windows is not worth a list of its own.
 */
export const BROKEN_PRESETS: readonly string[] = [
  'Flexi + Martin - astral projection',
  'Rovastar & Loadus + Zylot - FractalDrop (Spark Machine v2.0)',
  '_Mig_009',
  'Idiot - Star Of Annon',
  'Geiss - Spiral Artifact',
  'beta106i - Burning Form (Seething Mass) - mash0000 - fire paint easter egg internals',
  'martin - shifter - armorial bearings of robotopia',
]

// The packs overlap (the MilkDrop 1 pack repeats presets from the other three), so a preset
// belongs to the first pack that has it, and the base pack, which loads with the stage, is first.
const PACKS: readonly (readonly [PresetPack, readonly string[]])[] = [
  ['base', getBasePresetKeys().presets],
  ['extra', getExtraPresetKeys().presets],
  ['image', getImagePresetKeys().presets],
  ['md1', getMD1PresetKeys().presets],
]

const PACK_OF = new Map<string, PresetPack>()
for (const [pack, names] of PACKS)
  for (const name of names)
    if (!PACK_OF.has(name) && !BROKEN_PRESETS.includes(name)) PACK_OF.set(name, pack)

/** The pack to fetch for `name`, or undefined for a name no pack has. */
export const presetPack = (name: string) => PACK_OF.get(name)

// Where the rule in `presetTitle` reads badly: the title is an author's name, a remix note is
// fused onto it, or it runs to a sentence. Keyed by the preset's full name.
export const LABEL_FIXES: Record<string, string> = {
  'suksma - Hexcollie - Julian Carnival - shimmy dumb grid': 'Julian Carnival',
  'suksma - Rovastar - Sunflower Passion (Enlightment Mix)_Phat_edit + flexi und martin shaders - circumflex in character classes in regular expression':
    'Sunflower Passion',
  'Milk Artist At our Best - FED - SlowFast Ft AdamFX n Martin - HD CosmoFX': 'SlowFast',
  'Eo.S. - glowsticks v2 05 and proton lights (+Krash′s beat code) _Phat_remix02b':
    'Glowsticks and proton lights',
  'Phat+fiShbRaiN+Eo.S_Mandala_Chasers_remix': 'Mandala chasers',
  'AdamFx 2 Geiss, Zylot and Flexi - Reaction Diffusion 3 (Overload Mix 2) EATIT4 hypno':
    'Reaction Diffusion 3',
  'shifter - dark tides bdrv mix 2': 'Dark tides',
  'high-altitude basket unraveling - singh grooves nitrogen argon nz+': 'Singh grooves',
  'flexi - patternton, district of media, capitol of the united abstractions of fractopia':
    'Patternton',
  'flexi + amandio c - organic12-3d-2.milk': 'Organic 12',
}

/** The longest a label may be, so it fits the stage's preset bar. */
const LABEL_LENGTH = 45
/** The longest note added to tell two presets with one title apart. */
const NOTE_LENGTH = 22

// Brackets, underscores and " - " are how the full names are put together, so none is left in a
// label, where they would read as more structure.
const tidy = (text: string) =>
  text
    .replace(/[[\]_]/g, ' ')
    .replace(/\s+-\s+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

const clip = (text: string, length: number) =>
  text.length <= length ? text : `${text.slice(0, length - 1).trimEnd()}…`

/**
 * A preset's full name is its authors, its title and whatever mix notes collected over the years
 * ("Geiss - Cauldron - painterly 2 (saturation remix)"). This keeps the title ("Cauldron"): the
 * part after the first " - ", with bracketed notes, underscores and a `.milk` ending dropped. A
 * bare number there is a catalogue number, so the part after it is taken instead. A numbered
 * "(197)" is kept, since it is what tells three Mashups apart.
 */
export function presetTitle(name: string) {
  const fixed = LABEL_FIXES[name]
  if (fixed) return fixed
  const parts = name
    .replace(/\[[^\]]*\]|\((?!\d+\))[^)]*\)/g, ' ')
    .replace(/\.milk$/i, '')
    .replace(/^[_$\s]+/, '')
    .split(' - ')
    .map((part) => part.replace(/_/g, ' ').replace(/\s+/g, ' ').trim())
    .filter(Boolean)
  const titles = parts.length > 1 ? parts.slice(1) : parts
  const title = titles.find((part) => !/^\d+$/.test(part)) ?? parts[0] ?? name
  return clip(tidy(title.charAt(0).toUpperCase() + title.slice(1)), LABEL_LENGTH)
}

// What can tell presets with one title apart, best first: the mix named in brackets, then the
// last part of the name, then the author.
function notesFor(name: string) {
  const bracketed = [...name.matchAll(/\(([^)]*)\)|\[([^\]]*)\]/g)].map(
    (match) => match[1] ?? match[2] ?? '',
  )
  const parts = name.split(' - ')
  return [...bracketed, parts.length > 2 ? (parts[parts.length - 1] ?? '') : '', parts[0] ?? '']
    .map(tidy)
    .filter(Boolean)
}

/**
 * A short label for every preset, no two the same. The packs hold many mixes of one preset
 * ("Hurricane Nightmare" seven times over), so the first keeps the bare title and each later one
 * adds what sets it apart: "Hurricane Nightmare (Relief Mix)". The base pack goes first, so its
 * labels are the bare titles they always were.
 */
function labelEvery(names: readonly string[]) {
  const labels = new Map<string, string>()
  const taken = new Set<string>()
  const claim = (name: string, label: string) => {
    const key = label.toLowerCase()
    if (taken.has(key)) return false
    taken.add(key)
    labels.set(name, label)
    return true
  }

  for (const name of names) {
    const title = presetTitle(name)
    if (claim(name, title)) continue
    const noted = (note: string) => {
      const suffix = ` (${clip(note, NOTE_LENGTH)})`
      return `${clip(title, LABEL_LENGTH - suffix.length)}${suffix}`
    }
    if (notesFor(name).some((note) => claim(name, noted(note)))) continue
    // Nothing in the name sets it apart, so it is numbered.
    for (let copy = 2; !claim(name, noted(String(copy))); copy++);
  }
  return labels
}

const LABELS = labelEvery([...PACK_OF.keys()])

/** The short name a picker shows for `name`. A name no pack has gets its bare title. */
export const presetLabel = (name: string) => LABELS.get(name) ?? presetTitle(name)

/**
 * Every preset that draws, from all of butterchurn's packs, by full name, which is also the id
 * that is stored. Sorted by label, so the picker reads A to Z and `[` and `]` walk it in the same
 * order.
 */
export const PRESET_NAMES: readonly string[] = [...PACK_OF.keys()].sort((a, b) =>
  presetLabel(a).localeCompare(presetLabel(b), undefined, { numeric: true }),
)

export const DEFAULT_PRESET = 'Flexi, martin + geiss - dedicated to the sherwin maxawow'

export const presetOrDefault = (name: string) => (PACK_OF.has(name) ? name : DEFAULT_PRESET)

/**
 * Which presets "Change with the music" picks from, and so which sorting it trusts.
 *
 *   all      every preset that drew when it was watched, in the pile it earned
 *            (`visualizer-scenes-watched.ts`). The base pack is in there too, sorted again with
 *            the rest. The few that drew black are in no pile, so the music never lands on one.
 *            Where a browser starts, and what any stored value other than `base` reads as.
 *   base     the base pack's 105, in the piles they were first given: a count of how often each
 *            preset's equations read the bass (`visualizer-scenes.ts`). It is all the music
 *            picked from before the other packs were added.
 *
 * Nobody has looked at either sorting by eye. The music starts with `all` because the base
 * pack's piles are a word count too, so there was never a reason to hold the other packs back.
 * Once the watched piles have been looked at, `base` and its lists can go.
 */
export type AutoPool = 'base' | 'all'

export const autoPool = (value: string): AutoPool => (value === 'base' ? 'base' : 'all')

const PILES: Record<AutoPool, Record<Scene, readonly string[]>> = {
  base: { soft: SOFT_PRESETS, pulse: PULSE_PRESETS, hard: HARD_PRESETS },
  all: { soft: WATCHED_SOFT_PRESETS, pulse: WATCHED_PULSE_PRESETS, hard: WATCHED_HARD_PRESETS },
}

/** The presets that fit `scene` in `pool`. */
export const presetsForScene = (scene: Scene, pool: AutoPool) => PILES[pool][scene]

/** How many presets `pool` holds, for the setting that picks one. */
export const autoPoolSize = (pool: AutoPool) =>
  PILES[pool].soft.length + PILES[pool].pulse.length + PILES[pool].hard.length

/** Any preset but `name`. `random` is 0 to 1, as `Math.random` gives. */
export function randomPreset(name: string, random = Math.random()) {
  const others = PRESET_NAMES.filter((other) => other !== name)
  return others[Math.floor(random * others.length)] ?? DEFAULT_PRESET
}

/** Another preset from `pool`'s pile that fits `scene`. `random` is 0 to 1. */
export function presetForScene(name: string, scene: Scene, pool: AutoPool, random = Math.random()) {
  const pile = PILES[pool][scene].filter((other) => other !== name)
  const choices = pile.length > 0 ? pile : PRESET_NAMES.filter((other) => other !== name)
  return choices[Math.floor(random * choices.length)] ?? DEFAULT_PRESET
}

/** The preset `delta` places along from `name`, wrapping at both ends. */
export function stepPreset(name: string, delta: number) {
  const count = PRESET_NAMES.length
  const from = Math.max(0, PRESET_NAMES.indexOf(presetOrDefault(name)))
  return PRESET_NAMES[(((from + delta) % count) + count) % count] ?? DEFAULT_PRESET
}

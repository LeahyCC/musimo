import { describe, expect, it } from 'vitest'

import {
  BROKEN_PRESETS,
  DEFAULT_PRESET,
  LABEL_FIXES,
  PRESET_NAMES,
  presetForScene,
  presetLabel,
  presetOrDefault,
  presetPack,
  presetsForScene,
  presetTitle,
  randomPreset,
  stepPreset,
} from './visualizer-presets'
import { HARD_PRESETS, PULSE_PRESETS, SOFT_PRESETS } from './visualizer-scenes'

describe('visualizer presets', () => {
  it('has the default in the pack', () => {
    expect(PRESET_NAMES).toContain(DEFAULT_PRESET)
  })

  it('falls back to the default for a name it does not know', () => {
    expect(presetOrDefault('plume')).toBe(DEFAULT_PRESET)
    expect(presetOrDefault(PRESET_NAMES[3] ?? '')).toBe(PRESET_NAMES[3])
  })

  it('steps both ways and wraps at the ends', () => {
    const first = PRESET_NAMES[0] ?? ''
    const last = PRESET_NAMES[PRESET_NAMES.length - 1] ?? ''
    expect(stepPreset(first, 1)).toBe(PRESET_NAMES[1])
    expect(stepPreset(first, -1)).toBe(last)
    expect(stepPreset(last, 1)).toBe(first)
  })
})

describe('preset packs', () => {
  it('lists every pack once, without the presets that do not draw', () => {
    expect(new Set(PRESET_NAMES).size).toBe(PRESET_NAMES.length)
    expect(PRESET_NAMES).toHaveLength(468)
    for (const name of BROKEN_PRESETS) {
      expect(PRESET_NAMES).not.toContain(name)
      expect(presetPack(name)).toBeUndefined()
      // A browser that stored one of them starts on the default.
      expect(presetOrDefault(name)).toBe(DEFAULT_PRESET)
    }
  })

  it('knows which pack to fetch for a preset', () => {
    expect(presetPack(DEFAULT_PRESET)).toBe('base')
    expect(presetPack('_Eo.S. - glowsticks v2 02 - Geiss HPF')).toBe('extra')
    expect(presetPack('_Geiss - Brain Zoom 3 (Color Emboss Mix)')).toBe('image')
    expect(presetPack('Aderrasi - Halls Of Centrifuge')).toBe('md1')
    expect(presetPack('plume')).toBeUndefined()
    for (const name of PRESET_NAMES) expect(presetPack(name)).toBeDefined()
  })

  it('takes a preset that is in two packs from the one that loads with the stage', () => {
    // The MilkDrop 1 pack repeats this one from the base pack.
    expect(presetPack('Aderrasi - Potion of Spirits')).toBe('base')
  })
})

describe('preset labels', () => {
  it('keeps the title and drops authors and mix notes', () => {
    expect(presetLabel('Geiss - Cauldron - painterly 2 (saturation remix)')).toBe('Cauldron')
    expect(presetLabel('$$$ Royal - Mashup (197)')).toBe('Mashup (197)')
    expect(presetLabel('_Mig_049')).toBe('Mig 049')
    expect(presetLabel('yin - 191 - Temporal singularities')).toBe('Temporal singularities')
    expect(presetLabel('flexi - bouncing balls [double mindblob neon mix]')).toBe('Bouncing balls')
  })

  it('gives every preset a short, distinct label', () => {
    const labels = PRESET_NAMES.map(presetLabel)
    expect(new Set(labels.map((label) => label.toLowerCase())).size).toBe(labels.length)
    for (const label of labels) {
      expect(label).not.toMatch(/[[\]_]| - /)
      expect(label.length).toBeGreaterThan(0)
      expect(label.length).toBeLessThanOrEqual(45)
    }
  })

  it('tells mixes of one preset apart by their mix', () => {
    // The base pack's mix keeps the bare title; the others say which they are.
    expect(presetLabel('_Rovastar + Geiss - Hurricane Nightmare (Posterize Mix)')).toBe(
      'Hurricane Nightmare',
    )

    expect(presetLabel('Rovastar + Geiss - Hurricane Nightmare (Relief Mix)')).toBe(
      'Hurricane Nightmare (Relief Mix)',
    )

    expect(presetTitle('Rovastar + Geiss - Hurricane Nightmare (Relief Mix)')).toBe(
      'Hurricane Nightmare',
    )
  })

  it('gives a name no pack has its bare title', () => {
    expect(presetLabel('someone - a new one (mix)')).toBe('A new one')
  })

  it('only fixes names that are in the pack', () => {
    for (const name of Object.keys(LABEL_FIXES)) expect(PRESET_NAMES).toContain(name)
  })
})

describe('random preset', () => {
  it('never picks the one already drawing', () => {
    for (const random of [0, 0.5, 0.999])
      expect(randomPreset(DEFAULT_PRESET, random)).not.toBe(DEFAULT_PRESET)
  })
})

describe('preset scenes', () => {
  it('puts every preset in one pile', () => {
    const piles = [
      ...presetsForScene('soft'),
      ...presetsForScene('pulse'),
      ...presetsForScene('hard'),
    ]
    expect(new Set(piles).size).toBe(piles.length)
    expect([...piles].sort()).toEqual([...PRESET_NAMES].sort())
  })

  it('keeps the base pack in the piles it was sorted into by hand', () => {
    for (const name of SOFT_PRESETS) expect(presetsForScene('soft')).toContain(name)
    for (const name of PULSE_PRESETS) expect(presetsForScene('pulse')).toContain(name)
    for (const name of HARD_PRESETS) expect(presetsForScene('hard')).toContain(name)
  })

  it('picks another preset from the pile the moment asked for', () => {
    const soft = presetsForScene('soft')
    const first = soft[0] ?? ''
    const chosen = presetForScene(first, 'soft', 0)
    expect(soft).toContain(chosen)
    expect(chosen).not.toBe(first)
    const hard = presetsForScene('hard')
    const loud = hard[0] ?? ''
    const others = hard.filter((name) => name !== loud)
    expect(presetForScene(loud, 'hard', 0.999)).toBe(others[others.length - 1])
  })
})

import { describe, expect, it } from 'vitest'

import { botReplySchema, libraryTrackSchema } from '../../api'
import type { BotReply } from '../../api'
import type { Preview } from './bot-chat-state'
import { carryOf, previewStep } from './preview-step'
import { CONTRACT_VERSION, DISCOVERY_VERSION, intentFromReply, overviewSchema } from './proposals'
import type { Intent } from './proposals'

const song = (n: number) => `tr-${n.toString(16).padStart(16, '0')}`

const plan = {
  action: 'search',
  scope: 'library',
  artists: [],
  exclude_artists: [],
  genres: ['Rock'],
  year_from: null,
  year_to: null,
  favourites: false,
  history: 'any',
  exclude_played_days: 0,
  min_seconds: 0,
  max_seconds: null,
  target_seconds: 3600,
  limit: 100,
  similar_to_current: false,
  explanation: '',
}

/** A chat answer of three songs. `changes` are to its plan. */
function answer(changes: Record<string, unknown> = {}, extra: Partial<BotReply> = {}): BotReply {
  return botReplySchema.parse({
    plan: { ...plan, ...changes },
    tracks: [1, 2, 3].map((n) =>
      libraryTrackSchema.parse({ id: song(n), title: `Song ${n}`, duration: 240 }),
    ),
    total_seconds: 720,
    shortfall_seconds: 0,
    summary: '3 songs.',
    elapsed_ms: 5,
    generation_seed: 77,
    ...extra,
  })
}

const context = { proposalIds: [song(1), song(2), song(3)], queueIds: [song(9)] }
const stored = intentFromReply(answer(), context)

/** The revision on the card, made from `answer()` unless another intent is given. */
function card(intent: Intent = stored): Preview {
  return {
    id: 'p1',
    revision: 2,
    intent,
    overview: overviewSchema.parse({
      measured: {
        track_count: 3,
        total_seconds: 720,
        artist_count: 1,
        genres: [],
        year_range: null,
        audio: null,
      },
      unknown: {
        duration_tracks: 0,
        year_tracks: 0,
        genre_tracks: 0,
        artist_tracks: 0,
        missing_tracks: 0,
      },
    }),
    sampleIds: [],
    complete: true,
    missing: 0,
    missingIds: [],
  }
}

const removing = (ids: string[]): Intent => ({
  ...stored,
  filters: { ...stored.filters, exclude_ids: ids },
})
const leaning = (discovery: 'close' | 'explore'): Intent => ({
  ...stored,
  filters: { ...stored.filters, discovery },
})

describe('previewStep', () => {
  it('stores nothing for an empty answer, with or without a card open', () => {
    const empty = answer({}, { tracks: [] })
    expect(previewStep(empty, context, null, 'balanced', [])).toEqual({ kind: 'none' })
    expect(previewStep(empty, context, card(), 'balanced', [])).toEqual({ kind: 'none' })
  })

  it('makes a new proposal when no card is open', () => {
    const step = previewStep(answer(), context, null, 'balanced', [song(1)])
    expect(step).toMatchObject({ kind: 'create', intent: { scope: 'library', seed: 77 } })
    // With no card there is nothing to carry, so the pins of an older one do not travel.
    expect(step).toMatchObject({ intent: { context: { keep_ids: [], pinned_ids: [] } } })
  })

  it('makes the next revision of the open card for a follow-up, with what the card holds', () => {
    const open = card(removing([song(4)]))
    const step = previewStep(answer({ genres: ['Jazz'] }), context, open, 'balanced', [song(1)])
    expect(step).toMatchObject({
      kind: 'refine',
      intent: {
        filters: { genres: ['Jazz'], exclude_ids: [song(4)] },
        context: { keep_ids: [song(1)], pinned_ids: [song(1)] },
      },
    })
    expect(step.kind === 'refine' && step.open).toBe(open)
  })

  it('adds through the server’s edit when the search is the one the card already holds', () => {
    const open = card()
    expect(previewStep(answer({ add_count: 2 }), context, open, 'balanced', [])).toEqual({
      kind: 'add',
      open,
      count: 2,
    })
  })

  it('stores the exact list when an add also changed a filter, without the songs a person removed', () => {
    const step = previewStep(
      answer({ add_count: 1, genres: ['Jazz'] }),
      context,
      card(removing([song(2)])),
      'balanced',
      [],
    )
    expect(step).toMatchObject({
      kind: 'create',
      intent: { scope: 'proposal', seed: null, context: { proposal_ids: [song(1), song(3)] } },
    })
  })

  it('stores the exact list for an add with no card to add to', () => {
    expect(previewStep(answer({ add_count: 1 }), context, null, 'balanced', [])).toMatchObject({
      kind: 'create',
      intent: { scope: 'proposal', context: { proposal_ids: [song(1), song(2), song(3)] } },
    })
  })

  it('stores nothing when every song of such an add was removed', () => {
    const open = card(removing([song(1), song(2), song(3)]))
    expect(
      previewStep(answer({ add_count: 1, genres: ['Jazz'] }), context, open, 'balanced', []),
    ).toEqual({ kind: 'none' })
  })

  it('uses the add edit only while the lean is the one the card holds, since an edit keeps it', () => {
    const more = answer({ add_count: 1 })
    expect(previewStep(more, context, card(), 'explore', []).kind).toBe('create')
    expect(previewStep(more, context, card(leaning('explore')), 'balanced', []).kind).toBe('create')
    expect(previewStep(more, context, card(leaning('explore')), 'explore', []).kind).toBe('add')
  })

  it('puts the person’s lean on a library search, and leaves a plain one as it was', () => {
    expect(previewStep(answer(), context, null, 'close', [])).toMatchObject({
      kind: 'create',
      intent: { contract_version: DISCOVERY_VERSION, filters: { discovery: 'close' } },
    })
    const plain = previewStep(answer({ genres: ['Jazz'] }), context, card(), 'balanced', [])
    expect(plain).toMatchObject({ kind: 'refine', intent: { contract_version: CONTRACT_VERSION } })
    expect(plain.kind === 'refine' && 'discovery' in plain.intent.filters).toBe(false)
  })

  it('says balanced out loud when the open card holds a lean, or the refinement would keep it', () => {
    const open = card(leaning('explore'))
    expect(previewStep(answer({ genres: ['Jazz'] }), context, open, 'balanced', [])).toMatchObject({
      kind: 'refine',
      intent: { contract_version: DISCOVERY_VERSION, filters: { discovery: 'balanced' } },
    })
  })

  describe('an answer that carries the engine’s own intent', () => {
    const length = { mode: 'about', seconds: 1800 }
    const engine: Intent = { ...stored, filters: { ...stored.filters, total_length: length } }

    it('stores that intent, so a total length the plan cannot carry is kept', () => {
      const fresh = previewStep(answer({}, { intent: engine }), context, null, 'balanced', [])
      expect(fresh).toMatchObject({ kind: 'create', intent: { filters: { total_length: length } } })
      const next = previewStep(answer({}, { intent: engine }), context, card(), 'balanced', [])
      expect(next).toMatchObject({ kind: 'refine', intent: { filters: { total_length: length } } })
    })

    it('makes a new proposal for a named song, even with a card open', () => {
      const named: Intent = {
        ...stored,
        scope: 'proposal',
        seed: null,
        context: { ...stored.context, proposal_ids: [song(7)] },
      }
      expect(
        previewStep(answer({}, { intent: named }), context, card(), 'balanced', []),
      ).toMatchObject({ kind: 'create', intent: { context: { proposal_ids: [song(7)] } } })
    })

    it('is passed over for an add that changed a filter, which stores the exact list', () => {
      const step = previewStep(
        answer({ add_count: 1, genres: ['Jazz'] }, { intent: engine }),
        context,
        card(),
        'balanced',
        [],
      )
      expect(step).toMatchObject({
        kind: 'create',
        intent: { scope: 'proposal', filters: { total_length: null } },
      })
    })
  })
})

describe('carryOf', () => {
  it('carries nothing with no card open', () => {
    expect(carryOf(null, [song(1)])).toBeUndefined()
  })

  it('carries the songs removed from the revision, and the card’s pins rather than the revision’s', () => {
    const open = card({
      ...removing([song(4)]),
      context: { ...stored.context, pinned_ids: [song(1)], keep_ids: [song(1)] },
    })
    expect(carryOf(open, [song(2)])).toEqual({ excludeIds: [song(4)], pinnedIds: [song(2)] })
  })
})

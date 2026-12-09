import { z } from 'zod'

import { withListener } from './features/listener/identity'

export const namingSchema = z.object({ path: z.string() })

export const jobSchema = z.object({
  id: z.string(),
  batch_id: z.string().default(''),
  batch_label: z.string().default(''),
  album_id: z.number().default(0),
  catalog: z.enum(['deezer', 'podcast', 'link']).default('deezer'),
  source: z.string().default('youtube'),
  // The server's name for the source. Older servers send none, and the name is built from `source`.
  source_label: z.string().optional(),
  track_id: z.number(),
  format: z.enum(['original', 'm4a', 'opus', 'mp3']),
  target: z.string(),
  stage: z.string(),
  desired: z.string(),
  meta: z.object({
    id: z.number(),
    title: z.string(),
    artist: z.string(),
    album: z.string(),
    art: z.string(),
    duration: z.number(),
  }),
  candidates: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      artist: z.string(),
      duration: z.number(),
      score: z.number(),
      topic: z.boolean(),
      reason: z.string(),
      source: z.string().default('youtube'),
      // The server names the site, so a review list holding two of them can label each row.
      source_label: z.string().default(''),
      // Only an https page is ever linked; anything else falls back to the YouTube form.
      url: z
        .string()
        .default('')
        .transform((url) => (url.startsWith('https://') ? url : '')),
    }),
  ),
  selected: z.string(),
  check_match: z.boolean(),
  attempts: z.number(),
  // Which trip through the source list. Older servers send neither.
  lap: z.number().default(0),
  laps: z.number().default(0),
  retry_at: z.number(),
  progress: z.number(),
  downloaded: z.number(),
  total: z.number(),
  speed: z.number(),
  eta: z.number().nullable(),
  error_code: z.string(),
  error: z.string(),
  retryable: z.boolean(),
  error_hint: z.string(),
  error_fix: z.string(),
  tool_tail: z.string(),
  tool_version: z.string(),
  warnings: z.array(z.string()),
  // Facts that are not problems, such as where the tags came from. Older servers send none.
  notes: z.array(z.string()).default([]),
  final_path: z.string(),
  codec: z.string(),
  actual_bitrate: z.number(),
  created_at: z.number(),
  updated_at: z.number(),
  hidden: z.boolean(),
})
export type DownloadJob = z.infer<typeof jobSchema>
export const controlsSchema = z.object({
  paused: z.boolean(),
  // The YouTube pause. `paused_sources` lists every source paused by blocking errors.
  source_paused: z.boolean(),
  paused_sources: z.array(z.string()).default([]),
  // The server's name for each paused source. Older servers send none.
  source_labels: z.record(z.string(), z.string()).default({}),
  // Unix time a pause between groups of tracks ends. 0 means the queue is not waiting.
  pace_until: z.number().default(0),
})
export type Controls = z.infer<typeof controlsSchema>
export const jobSummarySchema = z.object({
  active: z.number(),
  failed: z.number(),
  failure_reasons: z.array(
    z.object({
      code: z.string(),
      message: z.string(),
      count: z.number(),
      hint: z.string().optional(),
      fix: z.string().optional(),
    }),
  ),
})
export const jobsSchema = z.object({
  jobs: z.array(jobSchema),
  controls: controlsSchema,
  summary: jobSummarySchema,
})
export const historySchema = z.object({ jobs: z.array(jobSchema), total: z.number() })
export const commandSchema = z.object({ controls: controlsSchema, errors: z.array(z.string()) })

export const resultSchema = z.object({
  id: z.number(),
  kind: z.enum(['track', 'album', 'artist']),
  title: z.string(),
  artist: z.string(),
  artist_id: z.number(),
  album: z.string(),
  album_id: z.number(),
  art: z.string(),
  duration: z.number(),
  year: z.number().nullable(),
  explicit: z.boolean(),
  preview: z.string(),
  isrc: z.string(),
  // A Spotify track id. Empty on a Deezer row. Never used as Result.id.
  spotify_id: z.string().default(''),
  popularity: z.number(),
  track_count: z.number(),
  record_type: z.string(),
  ownership: z.enum(['owned', 'partial', 'missing', 'edition', 'trashed']),
  matched_paths: z.array(z.string()),
  matched_by: z.enum(['download', 'holding', 'isrc', 'mbid', 'tags', 'trash', '']),
  matched_album: z.string(),
  matched_song: z.string().default(''),
  owned_count: z.number(),
  coverage_verified: z.boolean(),
  disc: z.number(),
  position: z.number(),
})
export type MusicResult = z.infer<typeof resultSchema>
export const holdingSchema = z.object({
  id: z.string(),
  catalog: z.string(),
  track_id: z.number(),
  song_id: z.string(),
  path: z.string(),
  reason: z.enum(['catalog', 'bytes', 'chosen']),
  created: z.string(),
})
export const searchPageSchema = z.object({
  items: z.array(resultSchema),
  total: z.number(),
  next_index: z.number().nullable(),
  cached: z.boolean(),
})
export const albumSchema = z.object({
  album: resultSchema,
  tracks: z.array(resultSchema),
  label: z.string(),
  duration: z.number(),
  complete: z.boolean(),
})
export const artistSchema = z.object({
  artist: z.object({ id: z.number(), name: z.string(), art: z.string() }),
  items: z.array(resultSchema),
  next_index: z.number().nullable(),
})
export const artistTopSchema = z.object({ tracks: z.array(resultSchema) })
export const yearsSchema = z.record(z.string(), z.number().nullable())
export const previewSchema = z.object({ url: z.string().nullable(), source: z.string().nullable() })
export const accountPlaySchema = z.object({
  play: z.enum(['account', 'library', 'preview', 'unavailable', 'busy', 'off']),
  detail: z.string().default(''),
  url: z.string().default(''),
  id: z.string().default(''),
})
export const deezerMatchSchema = z.object({
  track_id: z.number().int().positive(),
  title: z.string(),
  artist: z.string(),
})
export const podcastSchema = z.object({
  id: z.number(),
  title: z.string(),
  author: z.string(),
  art: z.string(),
  genre: z.string(),
  episode_count: z.number(),
  explicit: z.boolean(),
})
export type Podcast = z.infer<typeof podcastSchema>
export const podcastsSchema = z.array(podcastSchema)
export const episodeSchema = z.object({
  id: z.number(),
  podcast_id: z.number(),
  title: z.string(),
  date: z.string(),
  duration: z.number(),
  art: z.string(),
  description: z.string(),
})
export type Episode = z.infer<typeof episodeSchema>
export const podcastDetailSchema = z.object({
  podcast: podcastSchema,
  episodes: z.array(episodeSchema),
})
export const librarySchema = z.object({
  status: z.string(),
  walked: z.number(),
  indexed: z.number(),
  errors: z.number(),
  elapsed: z.number(),
  detail: z.string(),
  total_files: z.number(),
  roots: z.array(z.string()),
})

// OpenSubsonic's loudness tags, in decibels and as a fraction of full scale. Each is present only
// when the file carries it.
export const replayGainSchema = z.object({
  trackGain: z.number().optional(),
  albumGain: z.number().optional(),
  trackPeak: z.number().optional(),
  albumPeak: z.number().optional(),
})
export type ReplayGain = z.infer<typeof replayGainSchema>

export const libraryTrackSchema = z.object({
  codec: z.string().optional(),
  playbackWarning: z.string().optional(),
  id: z.string(),
  title: z.string().default('Unknown track'),
  artist: z.string().default('Unknown artist'),
  artistId: z.string().optional(),
  album: z.string().default(''),
  albumId: z.string().optional(),
  coverArt: z.string().optional(),
  duration: z.number().default(0),
  track: z.number().optional(),
  year: z.number().optional(),
  genre: z.string().optional(),
  created: z.string().optional(),
  playCount: z.number().default(0),
  replayGain: replayGainSchema.optional(),
  /** `deezer` plays through the account. Anything else is a library file. */
  origin: z.enum(['library', 'deezer']).default('library'),
  deezerId: z.number().optional(),
})
export type LibraryTrack = z.infer<typeof libraryTrackSchema>

// One song as `GET /api/player/song/{id}` returns it: the file's own facts and the listening
// record. Each is present only when the file has it.
export const songDetailSchema = z.object({
  codec: z.string().optional(),
  playbackWarning: z.string().optional(),
  id: z.string(),
  suffix: z.string().optional(),
  contentType: z.string().optional(),
  bitRate: z.number().optional(),
  samplingRate: z.number().optional(),
  bitDepth: z.number().optional(),
  channelCount: z.number().optional(),
  size: z.number().optional(),
  path: z.string().optional(),
  track: z.number().optional(),
  discNumber: z.number().optional(),
  year: z.number().optional(),
  genre: z.string().optional(),
  genres: z.array(z.object({ name: z.string() })).optional(),
  playCount: z.number().optional(),
  played: z.string().optional(),
  contributors: z
    .array(
      z.object({
        role: z.string(),
        subRole: z.string().optional(),
        artist: z.object({ name: z.string() }),
      }),
    )
    .optional(),
})
export type SongDetail = z.infer<typeof songDetailSchema>

export const playerQueueSchema = z.object({
  current: z.string().default(''),
  position: z.number().default(0),
  entry: z.array(libraryTrackSchema).default([]),
})

export const libraryAlbumSchema = z.object({
  id: z.string(),
  name: z.string().default('Unknown album'),
  artist: z.string().default('Unknown artist'),
  artistId: z.string().optional(),
  coverArt: z.string().optional(),
  songCount: z.number().default(0),
  duration: z.number().default(0),
  playCount: z.number().default(0),
  year: z.number().optional(),
  genre: z.string().optional(),
  created: z.string().optional(),
})
export type LibraryAlbum = z.infer<typeof libraryAlbumSchema>
export const libraryArtistSchema = z.object({
  id: z.string(),
  name: z.string().default('Unknown artist'),
  coverArt: z.string().optional(),
  albumCount: z.number().optional(),
  starred: z.string().optional(),
})
export type LibraryArtist = z.infer<typeof libraryArtistSchema>
export const libraryPlaylistSchema = z.object({
  id: z.string(),
  name: z.string().default('Untitled playlist'),
  coverArt: z.string().optional(),
  songCount: z.number().optional(),
  duration: z.number().optional(),
  public: z.boolean().default(false),
  owner: z.string().default(''),
  changed: z.string().default(''),
})
export type LibraryPlaylist = z.infer<typeof libraryPlaylistSchema>
const page = <T extends z.ZodType>(item: T) =>
  z.object({ items: z.array(item), next_offset: z.number().nullable().optional() })
export const libraryAlbumsSchema = page(libraryAlbumSchema).extend({
  total: z.number().default(0),
  genres: z.array(z.string()).default([]),
  years: z.array(z.number()).default([]),
})
export const libraryArtistsSchema = page(libraryArtistSchema).extend({
  total: z.number().default(0),
  genres: z.array(z.string()).default([]),
  years: z.array(z.number()).default([]),
  // First offset of each initial in a name-sorted list, for the A-Z jump rail. Empty in
  // other orders, and on an older server that does not send it.
  letters: z.array(z.object({ letter: z.string(), offset: z.number() })).default([]),
})
export const libraryTracksSchema = page(libraryTrackSchema).extend({
  total: z.number().default(0),
  genres: z.array(z.string()).default([]),
  years: z.array(z.number()).default([]),
})
export const librarySelectionSchema = z.object({
  items: z.array(libraryTrackSchema).default([]),
  // Older responses listed the remaining ids here. A shuffle now keeps that order on the server.
  rest: z.array(z.string()).default([]),
  total: z.number().default(0),
  // Set when the pass is larger than the queue. Empty when `items` is the whole pass.
  seed: z.string().default(''),
  // Ids already handed out, including any the server could not load.
  cursor: z.number().default(0),
})
export const libraryShuffleWindowSchema = z.object({
  items: z.array(libraryTrackSchema).default([]),
  missing: z.array(z.string()).default([]),
  seed: z.string().default(''),
  cursor: z.number().default(0),
  total: z.number().default(0),
})
export const libraryTrackSearchSchema = z.object({
  items: z.array(libraryTrackSchema).default([]),
})
export const libraryPlaylistsSchema = page(libraryPlaylistSchema).extend({
  liked_id: z.string().default(''),
})
export const libraryAlbumDetailSchema = libraryAlbumSchema.extend({
  song: z.array(libraryTrackSchema).default([]),
  recordLabels: z.array(z.object({ name: z.string() })).optional(),
})
export const libraryArtistDetailSchema = libraryArtistSchema.extend({
  album: z.array(libraryAlbumSchema).default([]),
})
export const libraryArtistTracksSchema = z.object({
  items: z.array(libraryTrackSchema).default([]),
})
export const libraryPlaylistDetailSchema = libraryPlaylistSchema.extend({
  entry: z.array(libraryTrackSchema).default([]),
})
export const emptySchema = z.null()
export const playerCapabilitiesSchema = z.object({
  configured: z.boolean(),
  available: z.boolean(),
  version: z.string(),
  detail: z.string(),
})
// Two peaks is the least there is to draw; anything shorter is treated as no waveform at all.
// `bands` is one [bass, mids, highs] per peak, each 0 to 1 against that band's loudest point; a
// server that has none, or a list that does not line up with the peaks, leaves the bars uncoloured.
const level = z.number().min(0).max(1)
export const waveformSchema = z
  .object({
    peaks: z.array(level).min(2),
    bands: z.array(z.tuple([level, level, level])).optional(),
  })
  .transform(({ peaks, bands }) => ({
    peaks,
    bands: bands?.length === peaks.length ? bands : undefined,
  }))
export const lyricsSchema = z.object({
  items: z.array(
    z.object({
      displayArtist: z.string().optional(),
      displayTitle: z.string().optional(),
      synced: z.boolean().optional(),
      line: z
        .array(z.object({ start: z.number().optional(), value: z.string().default('') }))
        .default([]),
    }),
  ),
})
const field = <T extends z.ZodType>(value: T) =>
  z.object({ value, origin: z.string(), locked: z.boolean() })

export const youtubeCookiesSchema = z.object({ saved: z.boolean() })

export const settingsSchema = z.object({
  ollama_url: field(z.string()).default({
    value: 'http://127.0.0.1:11434',
    origin: 'default',
    locked: false,
  }),
  ollama_model: field(z.string()).default({ value: '', origin: 'default', locked: false }),
  music_timezone: field(z.string()).default({ value: 'UTC', origin: 'default', locked: false }),
  // Song characteristic recipes the bot may read. Empty is off. Older servers send neither.
  audio_scalar_recipe: field(z.string()).default({ value: '', origin: 'default', locked: false }),
  audio_embedding_recipe: field(z.string()).default({
    value: '',
    origin: 'default',
    locked: false,
  }),
  // The Song analysis page's pause. Older servers do not send it.
  audio_analysis_paused: field(z.boolean()).default({
    value: false,
    origin: 'default',
    locked: false,
  }),
  audio_energy: field(z.boolean()).default({ value: false, origin: 'default', locked: false }),
  // Older servers do not send it.
  trash_auto_empty: field(z.boolean()).default({ value: false, origin: 'default', locked: false }),
  library_label: field(z.string()),
  output_format: field(z.enum(['original', 'm4a', 'opus', 'mp3'])),
  concurrency: field(z.number()),
  max_attempts: field(z.number()),
  retry_base_seconds: field(z.number()),
  retry_cap_seconds: field(z.number()),
  pace_tracks: field(z.number()).default({ value: 0, origin: 'default', locked: false }),
  pace_minutes: field(z.number()).default({ value: 0, origin: 'default', locked: false }),
  destination: field(z.string()),
  naming_template: field(z.string()),
  // Always empty from the server. Sent only to replace or remove the saved cookie.
  deezer_arl: field(z.string()).default({ value: '', origin: 'default', locked: false }),
  // Whether a Deezer cookie is saved. The cookie itself is never sent back.
  deezer_cookie: field(z.boolean()).default({ value: false, origin: 'default', locked: false }),
  deezer_catalog: field(z.boolean()).default({ value: true, origin: 'default', locked: false }),
  deezer_audio: field(z.boolean()).default({ value: true, origin: 'default', locked: false }),
  search_catalog: field(z.enum(['deezer', 'spotify'])).default({
    value: 'deezer',
    origin: 'default',
    locked: false,
  }),
  // Always empty from the server. Sent only to replace or remove the saved app.
  spotify_client_id: field(z.string()).default({ value: '', origin: 'file', locked: false }),
  spotify_client_secret: field(z.string()).default({ value: '', origin: 'file', locked: false }),
  // Whether a Spotify app is saved. The client secret is never sent back.
  spotify_credentials: field(z.boolean()).default({ value: false, origin: 'file', locked: false }),
  file_command: field(z.string().max(500)).default({ value: '', origin: 'default', locked: false }),
  disabled_sources: field(z.array(z.string())).default({
    value: [],
    origin: 'default',
    locked: false,
  }),
  source_order: field(z.array(z.string())).default({
    value: ['deezer', 'youtube'],
    origin: 'default',
    locked: false,
  }),
  tries_per_source: field(z.number()).default({ value: 1, origin: 'default', locked: false }),
  // Whether a YouTube cookies.txt file is on the server. The text itself is never sent back.
  youtube_cookies: field(z.boolean()).default({ value: false, origin: 'file', locked: false }),
})
export type Settings = z.infer<typeof settingsSchema>
export type SettingKey = keyof Settings

// The Song analysis page (docs/audio-profile-spec.md, "Song analysis page").
export const analysisWorkerSchema = z.object({
  version: z.string(),
  device: z.enum(['cuda', 'cpu', '']),
  gpu: z.string(),
  decoders: z.number(),
  memory_limit: z.number().nullable(),
  cpus: z.number().nullable(),
  note: z.string(),
  seen_at: z.string(),
  seconds_ago: z.number(),
  running: z.boolean(),
})
const analysisDeviceEstimateSchema = z.object({
  seconds_per_song: z.number(),
  source: z.enum(['measured', 'trial']),
  whole_library_seconds: z.number(),
})
export const analysisStatusSchema = z.object({
  recipe: z.string(),
  active: z.boolean(),
  active_recipe: z.string(),
  paused: z.boolean(),
  // Whether Octive answers energy words too. Older builds of this page's server send nothing.
  energy: z.boolean().default(false),
  token_configured: z.boolean(),
  worker: analysisWorkerSchema.nullable(),
  counts: z.object({
    library: z.number(),
    done: z.number(),
    unsure: z.number(),
    skipped: z.number(),
    failed: z.number(),
    waiting: z.number(),
    leased: z.number(),
    lacking: z.number(),
  }),
  rate: z.object({
    songs_per_minute: z.number().nullable(),
    run_songs: z.number(),
    running: z.boolean(),
  }),
  eta_seconds: z.number().nullable(),
  estimate: z.object({
    device: z.enum(['cuda', 'cpu']),
    seconds_per_song: z.number(),
    source: z.enum(['measured', 'trial']),
    lacking: z.number(),
    whole_library_seconds: z.number(),
    // Both devices, so the page can say what the graphics card would take before it has run.
    devices: z.object({ cuda: analysisDeviceEstimateSchema, cpu: analysisDeviceEstimateSchema }),
  }),
  batch: z
    .object({
      kind: z.enum(['sample', 'all']),
      total: z.number(),
      measured: z.number(),
      started_at: z.string(),
    })
    .nullable(),
})
export type AnalysisStatus = z.infer<typeof analysisStatusSchema>
export const analysisQueueSchema = z.object({
  queued: z.number(),
  waiting: z.number(),
  lacking: z.number().optional(),
  needs_confirmation: z.boolean().optional(),
})
export const analysisSongSchema = z.object({
  id: z.string(),
  title: z.string(),
  artist: z.string(),
  album: z.string(),
  duration: z.number().nullable(),
  bpm: z.number().nullable(),
  reading: z.number().nullable(),
  check: z.number().nullable(),
  sure: z.boolean(),
  why: z.string(),
  energy: z.number(),
  band: z.enum(['low', 'medium', 'high']).nullable(),
  sections: z.array(z.number()),
})
export type AnalysisSong = z.infer<typeof analysisSongSchema>
export const analysisListenSchema = z.object({
  recipe: z.string(),
  measured: z.number(),
  ambiguous_total: z.number(),
  groups: z.object({
    fastest: z.array(analysisSongSchema),
    slowest: z.array(analysisSongSchema),
    loudest: z.array(analysisSongSchema),
    quietest: z.array(analysisSongSchema),
    ambiguous: z.array(analysisSongSchema),
  }),
})
export type AnalysisListen = z.infer<typeof analysisListenSchema>

// Mirrors the max_length=500 caps on proposal_ids, queue_ids and ids in backend/library/music_bot.py.
const BOT_TRACK_LIMIT = 500
export const botModelsSchema = z.object({ models: z.array(z.string()), elapsed_ms: z.number() })
export const botPlanSchema = z.object({
  change_filters: z.array(z.string()).default([]),
  allow_artists: z.array(z.string()).default([]),
  add_count: z.number().int().min(0).max(BOT_TRACK_LIMIT).default(0),
  action: z.enum(['search', 'pause', 'resume', 'skip', 'unsupported', 'clarify']),
  scope: z.enum(['library', 'proposal', 'queue']),
  artists: z.array(z.string()),
  exclude_artists: z.array(z.string()),
  genres: z.array(z.string()),
  year_from: z.number().nullable(),
  year_to: z.number().nullable(),
  favourites: z.boolean(),
  history: z.enum(['any', 'played', 'unplayed', 'familiar']),
  exclude_played_days: z.number(),
  min_seconds: z.number(),
  max_seconds: z.number().nullable(),
  target_seconds: z.number(),
  limit: z.number(),
  similar_to_current: z.boolean(),
  explanation: z.string(),
  // Short follow-ups the person can send with one tap, only on a question or a refusal.
  suggestions: z.array(z.string().max(60)).max(3).default([]),
  // Song characteristics. Empty until a recipe is on, and absent from an older server's reply.
  tempo: z.enum(['', 'slow', 'medium', 'fast']).default(''),
  tempo_min: z.number().nullable().default(null),
  tempo_max: z.number().nullable().default(null),
  energy: z.enum(['', 'low', 'medium', 'high']).default(''),
  energy_compared: z.enum(['', 'calmer', 'more_intense']).default(''),
  tempo_compared: z.enum(['', 'slower', 'faster']).default(''),
  sound: z.string().default(''),
  // The engine's total length, `{ mode, seconds }`. Null for a plan with none, and absent from an
  // older server's reply.
  total_length: z.record(z.string(), z.unknown()).nullable().default(null),
  // Contract version 7: genres left out and albums to play from. Absent from an older server's
  // reply and from an answer stored before them.
  exclude_genres: z.array(z.string()).default([]),
  albums: z.array(z.string()).default([]),
})
export type BotScope = z.infer<typeof botPlanSchema>['scope']
export const botReplySchema = z.object({
  plan: botPlanSchema,
  tracks: z.array(libraryTrackSchema).max(BOT_TRACK_LIMIT),
  total_seconds: z.number(),
  shortfall_seconds: z.number(),
  summary: z.string(),
  elapsed_ms: z.number(),
  // The songs the plan was measured against ("calmer than this", "more like this"). They go
  // back with the selection check, since the player may have moved on. Older servers send none.
  reference_id: z.string().nullable().default(null),
  current_id: z.string().nullable().default(null),
  // Repeats a library selection on the same library state, for debugging. Set only when the
  // server drew one; older servers send none.
  generation_seed: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).nullable().default(null),
  // The engine intent, so a total length the plan cannot carry is kept when this is stored.
  // Parsed in the music-bot module. Unknown here to avoid a cycle with that module.
  intent: z.unknown().nullable().default(null),
  // An edit the server already stored. The page shows that revision and does not store another.
  stored: z.unknown().nullable().default(null),
})
export const botSelectionSchema = z.object({
  tracks: z.array(libraryTrackSchema).max(BOT_TRACK_LIMIT),
})
export type BotReply = z.infer<typeof botReplySchema>

const healthSchema = z.object({
  status: z.string(),
  version: z.string(),
  uptime_seconds: z.number(),
  phase: z.number(),
})
export const sourceSchema = z.object({
  source: z.string(),
  status: z.string(),
  latency_ms: z.number().nullable(),
  detail: z.string(),
  checked_at: z.string(),
})
export const diagnosticsSchema = z.object({
  health: healthSchema,
  versions: z.record(z.string(), z.string()),
  disks: z.array(
    z.object({
      path: z.string(),
      free_bytes: z.number().nullable(),
      total_bytes: z.number().nullable(),
      exists: z.boolean(),
      writable: z.boolean(),
    }),
  ),
  sources: z.array(sourceSchema),
  events: z.array(
    z.object({
      id: z.number(),
      kind: z.string(),
      created_at: z.string(),
      payload: z.unknown(),
    }),
  ),
  database: z.object({
    mode: z.string(),
    schema: z.number(),
    retained_events: z.number(),
  }),
  library: librarySchema,
  queue: controlsSchema,
  capabilities: z.object({
    settings: z.boolean(),
    events: z.boolean(),
    search: z.boolean(),
    downloads: z.boolean(),
  }),
  deezer_audio: z.boolean().default(false),
  deezer_listen: z
    .object({
      ready: z.boolean(),
      detail: z.string(),
      command: z.boolean(),
      cached: z.array(z.number()),
      unavailable: z.array(z.number()),
      mark: z.string().default(''),
    })
    .default({
      ready: false,
      detail: '',
      command: false,
      cached: [],
      unavailable: [],
      mark: '',
    }),
  download_sources: z
    .array(
      z.object({
        id: z.string(),
        label: z.string(),
        kind: z.string(),
        working: z.boolean(),
        note: z.string(),
      }),
    )
    .default([]),
  player: playerCapabilitiesSchema.nullable(),
  last_download: z
    .object({
      stage: z.string(),
      error_code: z.string(),
      created_at: z.number(),
    })
    .nullable(),
})
export const destinationTestSchema = z.object({
  success: z.boolean(),
  error: z.string().nullable(),
  elapsed_ms: z.number(),
})
export const snapshotSchema = z.object({
  settings: settingsSchema,
  cursor: z.number(),
  jobs: z.array(jobSchema),
  controls: controlsSchema,
  summary: jobSummarySchema,
})

export const label4aSectionSchema = z.enum(['early', 'middle', 'late'])
export type Label4ASection = z.infer<typeof label4aSectionSchema>
export const label4aVocalsSchema = z.enum(['none', 'a_bit', 'yes', 'unknown'])
export const label4aIntensitySchema = z.enum(['calm', 'medium', 'intense', 'unknown'])
export const label4aSpeechSchema = z.enum(['music', 'speech', 'both', 'unknown'])
export const label4aDnbSchema = z.enum(['no', 'yes', 'unknown'])
export const label4aDnbSubtypeSchema = z.enum(['liquid', 'other', 'unknown'])
export const label4aAnswerSchema = z.object({
  sections_played: z.array(label4aSectionSchema).default([]),
  vocals: label4aVocalsSchema.nullable().default(null),
  intensity: label4aIntensitySchema.nullable().default(null),
  speech: label4aSpeechSchema.nullable().default(null),
  dnb: label4aDnbSchema.nullable().default(null),
  dnb_subtype: label4aDnbSubtypeSchema.nullable().default(null),
})
export type Label4AAnswer = z.infer<typeof label4aAnswerSchema>
export const label4aClipsSchema = z.object({
  seed: z.string(),
  total: z.number(),
  order: z.array(z.string()),
  answers: z.record(z.string(), label4aAnswerSchema),
})
export type Label4AClips = z.infer<typeof label4aClipsSchema>

export class ApiError extends Error {
  code?: string
  constructor(message: string, code?: string) {
    super(message)
    this.code = code
    this.name = 'ApiError'
  }
}

export async function api<T>(path: string, schema: z.ZodType<T>, init?: RequestInit): Promise<T> {
  const response = await fetch(`/api/${path}`, withListener(init))
  const data: unknown = response.status === 204 ? null : await response.json()
  if (!response.ok) {
    const problem = z.object({ detail: z.string(), code: z.string().optional() }).safeParse(data)
    if (problem.success) {
      throw new ApiError(problem.data.detail, problem.data.code)
    }
    const invalid = validationSchema.safeParse(data)
    if (invalid.success && invalid.data.detail.length > 0) {
      throw new ApiError(validationMessage(invalid.data.detail))
    }
    throw new Error(`Request failed (${response.status})`)
  }
  return schema.parse(data)
}

// FastAPI's request validation sends detail as a list of problems, each with a msg.
const validationSchema = z.object({ detail: z.array(z.object({ msg: z.string() })) })

// Pydantic puts "Value error, " ahead of a validator's own words, which only reads as noise here.
export function validationMessage(problems: { msg: string }[]): string {
  return problems
    .map((problem) => problem.msg.replace(/^Value error, /, '').trim())
    .filter(Boolean)
    .map((msg) => (/[.!?]$/.test(msg) ? msg : `${msg}.`))
    .join(' ')
}

// The one audio graph for library playback. Each library element's source goes through a gain
// stage of its own into `bus`, and `bus` goes to the speakers. The visualizer listens on `bus`, so
// it hears whichever element is playing, boosted as it is heard.
//
//   each library element:  source -> GainNode -> bus -> speakers
//                                                  \-> visualizer
//                                                  \-> analyser (the bass, for preset changes)
//                                                  \-> ear (the newest samples, for "Follow the song")
type AudioGraph = {
  context: AudioContext
  bus: GainNode
  analyser: AnalyserNode
  ear: AnalyserNode
}

// The samples `ear` holds: a third of a second at 48 kHz. Each frame hears only the ones that are
// new, so a stage drawing as slowly as three frames a second, or one that stalls for a moment,
// still misses none.
const EAR_SAMPLES = 16384

let graph: AudioGraph | undefined

// Read when the graph drops out, including while the page is hidden. The player sets it.
let stillPlaying: () => boolean = () => false

type PlaybackSession = { type: string }

/**
 * Tell Safari this tab is playing music. Without it, locking the phone suspends the graph and,
 * because the library elements are wired through that graph, the song goes silent.
 */
export function holdPlaybackSession() {
  const session = (navigator as Navigator & { audioSession?: PlaybackSession }).audioSession
  if (session) session.type = 'playback'
}

/** `playing` is called on an interruption, so it has to read the live element, not a snapshot. */
export function setPlaybackWatch(playing: () => boolean) {
  stillPlaying = playing
}

function wakeIfPlaying(context: AudioContext) {
  const state = context.state as string
  if ((state === 'suspended' || state === 'interrupted') && stillPlaying())
    void context.resume().catch(() => undefined)
}

/** The graph, built the first time anything asks for it. */
export function audioGraph(): AudioGraph {
  if (graph) return graph
  const context = new AudioContext()
  context.addEventListener('statechange', () => wakeIfPlaying(context))
  const bus = context.createGain()
  bus.connect(context.destination)
  const analyser = context.createAnalyser()
  analyser.fftSize = 1024
  analyser.smoothingTimeConstant = 0
  bus.connect(analyser)
  // Only its samples are read, never its spectrum, so it costs a copy a frame.
  const ear = context.createAnalyser()
  ear.fftSize = EAR_SAMPLES
  bus.connect(ear)
  graph = { context, bus, analyser, ear }
  return graph
}

/**
 * Wakes a suspended context and says whether it is running. Does not build a graph. There is no
 * time limit: Firefox takes about a second to start, and giving up sooner left the first track of
 * a session unwired. A context that waits for a click just waits, while the element plays on
 * without the graph until it is running.
 */
export async function resumeAudio(): Promise<boolean> {
  if (!graph) return false
  const { context } = graph
  if (context.state !== 'running') await context.resume().catch(() => undefined)
  return context.state === 'running'
}

// An analyser reports each frequency bin as a byte, so 255 is full scale.
const BYTE_MAX = 255
// The low end, about 40 to 190 Hz at 48 kHz, where a kick and a drop land.
const BASS_BINS = [1, 5] as const

/**
 * How loud the bass is, and how hard it just rose, both 0 to 1. `scratch` and `previous` are
 * reused between calls. The rise is what a kick looks like when the bass bed stays loud.
 */
export function bassReading(
  analyser: AnalyserNode,
  scratch: Uint8Array<ArrayBuffer>,
  previous: Float64Array,
) {
  analyser.getByteFrequencyData(scratch)
  return bassBands(scratch, previous, BASS_BINS[0], BASS_BINS[1])
}

/** Level and the upward jump across bins `start`..`end`. `previous` keeps the last frame. */
export function bassBands(
  bins: ArrayLike<number>,
  previous: Float64Array,
  start: number,
  end: number,
) {
  let sum = 0
  let flux = 0
  const count = end - start
  for (let bin = start; bin < end; bin++) {
    const value = (bins[bin] ?? 0) / BYTE_MAX
    sum += value
    const delta = value - (previous[bin] ?? 0)
    if (delta > 0) flux += delta
    previous[bin] = value
  }
  return { level: sum / count, flux: flux / count }
}

// Elements whose sound already reaches the graph's bus. A media element can be given to
// `createMediaElementSource` once only, so each is remembered for good.
const routed = new WeakSet<HTMLMediaElement>()
// The gain stage of each library element, between its source and the bus. It carries a
// ReplayGain boost past what an element's `volume` can hold.
export const boosters = new WeakMap<HTMLMediaElement, GainNode>()

/**
 * Sends a library element's sound through the audio graph, where the visualizer hears it. Call it
 * from the element's `play` event, which is also what lets a suspended context resume. Each element
 * gets its own gain node, at 1 until `applyVolume` sets it, so the sound is unchanged until a boost
 * is asked for. Gapless playback has two elements that swap roles, and without both wired up the
 * stage goes flat on every other track while the music carries on. Only ever called for the library
 * pair: a preview's cross-origin audio would be silenced for good.
 */
export async function routeToAnalyser(element: HTMLMediaElement) {
  if (routed.has(element)) return
  const graph = audioGraph()
  // Nothing is wired up until the context runs, since a source on a suspended context is silent.
  // The next play tries again.
  if (!(await resumeAudio()) || routed.has(element)) return
  routed.add(element)
  const booster = graph.context.createGain()
  graph.context.createMediaElementSource(element).connect(booster)
  booster.connect(graph.bus)
  boosters.set(element, booster)
}

/** The gain stage to boost through, or undefined where there is no running graph to boost in. */
export const runningBooster = (element: HTMLMediaElement) => {
  const booster = boosters.get(element)
  return booster?.context.state === 'running' ? booster : undefined
}

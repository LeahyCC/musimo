// How the picture moves with the sound between changes. Each is its own setting, off to begin
// with, and none of them runs for someone who asked for less motion.
//
//   mix     the line between two held presets jumps towards one on the beat and eases back
//           (pulse), or drifts across and back over eight bars (sweep). In a build it closes in
//           on the front preset, so the drop opens the picture up again.
//   split   the shape the two presets meet along turns or slides, a bar at a time.
//   speed   the presets' own clock runs slower in sparse music and faster in busy music.
//
// These take the beat from "Follow the song" when it has one. Without a beat the mix does not
// pulse, and the sweep, the split and the speed carry on at a fixed slow rate.
import { MIX_MAX, MIX_MIN } from './visualizer-pairs'

export const MIX_MOTIONS = ['off', 'pulse', 'sweep'] as const
export type MixMotion = (typeof MIX_MOTIONS)[number]

export const mixMotion = (value: string): MixMotion =>
  (MIX_MOTIONS as readonly string[]).includes(value) ? (value as MixMotion) : 'off'

/** What the motion follows, each frame. */
export type Feel = {
  /** Seconds on the audio clock. */
  time: number
  /** When the beat that passed this frame was, if one did and it can be trusted. */
  beat?: number
  /** Seconds from one beat to the next while the beat can be trusted, else 0. */
  period: number
  /** How far through a build the song is, 0 to 1, or undefined outside one. */
  build?: number
  /** Things starting, a second. */
  busy: number
}

// How far a pulse moves the mix, how quickly it gets there, and how much of a beat it takes to
// ease back. The move is small and has a ramp, so it reads as a push and not as a flash.
const PULSE_DEPTH = 0.12
const PULSE_ATTACK_SECONDS = 0.05
const PULSE_EASE_BEATS = 0.3
// Faster than 120 beats a minute, a pulse on every beat would be more than two a second, so it
// takes every other beat. Three a second is where flashing becomes a risk to some people. The
// switch has a little give either side, so a song at 120 does not flip between the two, and no
// two pulses are ever closer than `CLOSEST_PULSES_SECONDS`, whatever the beat does.
const EVERY_BEAT_FROM_SECONDS = 0.5
const GIVE = 0.02
const CLOSEST_PULSES_SECONDS = 0.49
const SWEEP_DEPTH = 0.2
const SWEEP_BARS = 8
const BEATS_IN_BAR = 4
/** With no beat, a bar is taken to be this long, for the sweep and the split. */
const DRIFT_BAR_SECONDS = 8
// The presets' clock: this slow at one thing a second, this fast at six, and this long to change.
const SLOWEST = 0.75
const FASTEST = 1.25
const SPARSE = 1
const BUSY = 6
const SPEED_SECONDS = 3
/** A stalled tab is counted as this long at most, so nothing leaps when it comes back. */
const LONGEST_STEP_SECONDS = 0.1

export function createPictureMotion() {
  let last: number | undefined
  let bars = 0
  let beats = 0
  let pulsed = -Infinity
  let pulseEase = 0.15
  let everyBeat = false
  let speed = 1

  return {
    /**
     * Moves the clock on to this frame. Call it once a frame, before the others. Returns how many
     * bars have gone by since the motion began, with the part of a bar, counted at the beat's
     * pace or at a slow fixed one with no beat.
     */
    step(feel: Feel): number {
      const passed =
        last === undefined ? 0 : Math.min(Math.max(0, feel.time - last), LONGEST_STEP_SECONDS)
      last = feel.time
      bars += passed / (feel.period > 0 ? feel.period * BEATS_IN_BAR : DRIFT_BAR_SECONDS)
      if (feel.beat !== undefined && feel.period > 0) {
        if (feel.period >= EVERY_BEAT_FROM_SECONDS * (1 + GIVE)) everyBeat = true
        else if (feel.period < EVERY_BEAT_FROM_SECONDS * (1 - GIVE)) everyBeat = false
        const every = everyBeat ? 1 : 2
        if (beats % every === 0 && feel.beat - pulsed >= CLOSEST_PULSES_SECONDS) {
          pulsed = feel.beat
          pulseEase = PULSE_EASE_BEATS * feel.period * every
        }
        beats += 1
      }
      const target =
        SLOWEST +
        (FASTEST - SLOWEST) * Math.min(1, Math.max(0, (feel.busy - SPARSE) / (BUSY - SPARSE)))
      speed += (target - speed) * (1 - Math.exp(-passed / SPEED_SECONDS))
      return bars
    },
    /** The front preset's share this frame, from the share that was chosen. */
    mix(base: number, motion: MixMotion, feel: Feel): number {
      if (motion === 'off') return base
      let offset = SWEEP_DEPTH * Math.sin((2 * Math.PI * bars) / SWEEP_BARS)
      if (motion === 'pulse') {
        const since = feel.time - pulsed
        const rising = since / PULSE_ATTACK_SECONDS
        const easing = Math.exp(-(since - PULSE_ATTACK_SECONDS) / pulseEase)
        offset = since < 0 ? 0 : PULSE_DEPTH * Math.min(rising, easing)
      }
      // Through a build the front preset takes over, and the motion dies away under it.
      const build = feel.build ?? 0
      const moved = base + offset * (1 - build) + (MIX_MAX - base) * build * build
      return Math.min(MIX_MAX, Math.max(MIX_MIN, moved))
    },
    /** How fast the presets' own clock should run this frame: 1 is as they were written. */
    speed(on: boolean): number {
      return on ? speed : 1
    },
  }
}

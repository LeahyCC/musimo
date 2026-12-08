// butterchurn ships JavaScript only. These are the parts Musimo calls.

declare module 'butterchurn' {
  /** A MilkDrop preset as butterchurn loads it. Musimo never looks inside one. */
  export type MilkdropPreset = object

  /** Textures for the presets that draw with pictures, keyed by the name a preset asks for. */
  export type PresetImages = Record<string, { data: string; width: number; height: number }>

  /**
   * The parts of butterchurn's renderer that hold a melt between two presets. None of this is a
   * public interface: it is what `dist/butterchurn.js` 3.0.0-beta.5 keeps on its renderer, which
   * is why the version is pinned exactly and `milkdrop-stage.tsx` checks the fields are there
   * before it touches them.
   */
  export type MeltRenderer = {
    /** butterchurn's own clock, in seconds. It moves on by one frame for every `render()`. */
    time: number
    /** True from `loadPreset` until the melt has run its length. Both presets draw while it is. */
    blending: boolean
    blendStartTime: number
    blendDuration: number
    /** 0 to 1, worked out each frame from the three numbers above. */
    blendProgress: number
    /** Two numbers per corner of the mesh that say where the melt has reached. */
    blendPattern: { vertInfoA: Float32Array; vertInfoC: Float32Array }
    mesh_width: number
    mesh_height: number
    aspectx: number
    aspecty: number
  }

  export type Visualizer = {
    connectAudio(node: AudioNode): void
    disconnectAudio(node: AudioNode): void
    loadPreset(preset: MilkdropPreset, blendSeconds?: number): Promise<void>
    loadExtraImages(images: PresetImages): void
    /** Flies the text across the picture once, the way MilkDrop announces a song. */
    launchSongTitleAnim(text: string): void
    setRendererSize(width: number, height: number): void
    setCanvas(canvas: HTMLCanvasElement): void
    /**
     * Draws a frame. `elapsedTime` is the seconds since the last one; given, butterchurn uses it
     * in place of its own measurement, which is how the presets' clock is run slower or faster.
     */
    render(options?: { elapsedTime?: number }): void
    renderer?: Partial<MeltRenderer>
  }

  const butterchurn: {
    createVisualizer(
      context: AudioContext,
      canvas: HTMLCanvasElement,
      options: { width: number; height: number },
    ): Visualizer
  }
  export default butterchurn
}

declare module 'butterchurn/dist/isSupported.min.js' {
  /** True where the browser has WebGL 2 and Web Audio. */
  const isSupported: () => boolean
  export default isSupported
}

declare module 'butterchurn-presets' {
  import type { MilkdropPreset } from 'butterchurn'

  /** The base pack, keyed by preset name. */
  const presets: Record<string, MilkdropPreset>
  export default presets
}

// The other packs, one file each, so each is fetched only when a preset in it is wanted.
declare module 'butterchurn-presets/dist/extra.js' {
  import type { MilkdropPreset } from 'butterchurn'

  const presets: Record<string, MilkdropPreset>
  export default presets
}

declare module 'butterchurn-presets/dist/image.js' {
  import type { MilkdropPreset } from 'butterchurn'

  const presets: Record<string, MilkdropPreset>
  export default presets
}

declare module 'butterchurn-presets/dist/md1.js' {
  import type { MilkdropPreset } from 'butterchurn'

  const presets: Record<string, MilkdropPreset>
  export default presets
}

declare module 'butterchurn-presets/dist/imageData.js' {
  import type { PresetImages } from 'butterchurn'

  /** The pictures the image pack's presets draw with. */
  const images: PresetImages
  export default images
}

declare module 'butterchurn-presets/presetPackMeta.js' {
  /** The names in each pack, without the presets themselves. */
  export function getBasePresetKeys(): { presets: string[] }
  export function getExtraPresetKeys(): { presets: string[] }
  export function getImagePresetKeys(): { presets: string[] }
  export function getMD1PresetKeys(): { presets: string[] }
}

/**
A small software mixer: sounds are scheduled at exact frames and mixed into
interleaved stereo. Adapted from tDrums, with a fade length per cut-off so a
released piano key can die away like a damper settling on the string.
*/

export type PlayOptions = {
  /**
  Linear gain, 1 = full level.
  */
  gain?: number
  /**
  -1 = hard left, 0 = centre, 1 = hard right.
  */
  pan?: number
  /**
  Starting a sound fades out every other sound in the same group. tPiano uses
  one group per key, so striking a ringing key again replaces it.
  */
  group?: string
  /**
  Seconds over which the sounds it replaces fade out.
  */
  replaceFade?: number
}

type Voice = {
  sound: Float32Array
  start: number
  left: number
  right: number
  group: string | undefined
  /**
  Frame at which the voice starts fading out, if it was cut off.
  */
  stopAt: number | undefined
  /**
  How many frames the fade takes.
  */
  fade: number
  /**
  Level the fade starts from: below 1 when a fade cuts in on another one.
  */
  fadeFrom: number
}

export const CHANNELS = 2

/**
Fade used when a sound is cut off and no other length is given: a few
milliseconds is enough to avoid a click.
*/
const DEFAULT_FADE_SECONDS = 0.004

export class Mixer {
  /**
  The next frame `render` will produce.
  */
  frame = 0
  /**
  Called after a render for each group whose last sound has finished.
  */
  onGroupEnd?: (group: string) => void
  private voices: Voice[] = []
  private readonly defaultFade: number

  constructor(
    readonly sampleRate: number,
    private readonly maxVoices = 48,
    private readonly masterGain = 0.9
  ) {
    this.defaultFade = this.framesFor(DEFAULT_FADE_SECONDS)
  }

  get activeVoices(): number {
    return this.voices.length
  }

  /**
  Whether any sound in `group` is still playing (or fading out).
  */
  hasGroup(group: string): boolean {
    return this.voices.some((voice) => voice.group === group)
  }

  /**
  Play `sound` (mono, at the mixer's sample rate) starting at `atFrame`.
  Frames already rendered are in the past, so a late sound starts at once.
  */
  play(sound: Float32Array, atFrame: number, options: PlayOptions = {}): void {
    if (sound.length === 0) {
      return
    }

    const start = Math.max(this.frame, Math.round(atFrame))
    const { gain = 1, pan = 0, group } = options
    if (group !== undefined) {
      this.release(group, start, options.replaceFade)
    }

    // Constant-power pan.
    const angle = ((Math.max(-1, Math.min(1, pan)) + 1) * Math.PI) / 4
    this.voices.push({
      sound,
      start,
      left: Math.cos(angle) * gain,
      right: Math.sin(angle) * gain,
      group,
      stopAt: undefined,
      fade: this.defaultFade,
      fadeFrom: 1,
    })

    if (this.voices.length <= this.maxVoices) {
      return
    }

    // Too many sounds at once: fade out the oldest.
    const oldest = this.voices.find((voice) => voice.stopAt === undefined)
    if (oldest) {
      cut(oldest, start, this.defaultFade)
    }
  }

  /**
  Fade out, over `fadeSeconds`, every sound in `group` that started by
  `atFrame`. A key let go in the same moment it went down still fades.
  */
  release(group: string, atFrame: number, fadeSeconds?: number): void {
    const at = Math.max(this.frame, Math.round(atFrame))
    const fade =
      fadeSeconds === undefined ? this.defaultFade : this.framesFor(fadeSeconds)
    for (const voice of this.voices) {
      if (
        voice.group === group &&
        voice.start <= at &&
        (voice.stopAt === undefined || voice.stopAt + voice.fade > at + fade)
      ) {
        // A shorter fade can cut in on a longer one, never the other way.
        cut(voice, at, fade)
      }
    }
  }

  stopAll(): void {
    for (const voice of this.voices) {
      if (
        voice.stopAt === undefined ||
        voice.stopAt + voice.fade > this.frame + this.defaultFade
      ) {
        cut(voice, this.frame, this.defaultFade)
      }
    }
  }

  /**
  Mix the next `frames` frames into interleaved stereo.
  */
  render(frames: number): Float32Array {
    const output = new Float32Array(frames * CHANNELS)
    const from = this.frame
    const to = from + frames

    for (const voice of this.voices) {
      const end = Math.min(
        to,
        voice.start + voice.sound.length,
        voice.stopAt === undefined ? Infinity : voice.stopAt + voice.fade
      )
      for (let frame = Math.max(from, voice.start); frame < end; frame++) {
        let value = voice.sound[frame - voice.start]!
        if (voice.stopAt !== undefined && frame >= voice.stopAt) {
          value *= voice.fadeFrom * (1 - (frame - voice.stopAt) / voice.fade)
        }

        const index = (frame - from) * CHANNELS
        output[index]! += value * voice.left
        output[index + 1]! += value * voice.right
      }
    }

    const ended = new Set<string>()
    this.voices = this.voices.filter((voice) => {
      const alive =
        voice.start + voice.sound.length > to &&
        (voice.stopAt === undefined || voice.stopAt + voice.fade > to)
      if (!alive && voice.group !== undefined) {
        ended.add(voice.group)
      }

      return alive
    })

    for (const [index, value] of output.entries()) {
      output[index] = softClip(value * this.masterGain)
    }

    this.frame = to
    if (this.onGroupEnd) {
      for (const group of ended) {
        if (!this.hasGroup(group)) {
          this.onGroupEnd(group)
        }
      }
    }

    return output
  }

  private framesFor(seconds: number): number {
    return Math.max(1, Math.round(this.sampleRate * seconds))
  }
}

/**
Start fading `voice` out at frame `at`, from whatever level it has there, so
a fade that cuts in on another never jumps.
*/
const cut = (voice: Voice, at: number, fade: number): void => {
  voice.fadeFrom = levelAt(voice, at)
  voice.stopAt = at
  voice.fade = fade
}

const levelAt = (voice: Voice, frame: number): number =>
  voice.stopAt === undefined || frame <= voice.stopAt
    ? voice.fadeFrom
    : voice.fadeFrom * Math.max(0, 1 - (frame - voice.stopAt) / voice.fade)

const KNEE = 0.7

/**
Leaves quiet audio alone and rounds off peaks instead of clipping them hard.
*/
export const softClip = (value: number): number => {
  const magnitude = Math.abs(value)
  if (magnitude <= KNEE) {
    return value
  }

  const over = (magnitude - KNEE) / (1 - KNEE)
  return Math.sign(value) * (KNEE + (1 - KNEE) * Math.tanh(over))
}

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
  /**
  Repeat the sound from this sample to its end until it is released, for
  sounds that last as long as a key is held.
  */
  loopFrom?: number
  /**
  Follow the pitch wheel (`bend`): the notes the keys play do, the loop
  doesn't.
  */
  bends?: boolean
}

/**
A sound that is playing or scheduled, as `play` returns it, so it can be
released on its own.
*/
export type Voice = {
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
  /**
  The sample the sound repeats from, if it repeats.
  */
  loopFrom: number | undefined
  bends: boolean
  /**
  Where in the sound the next frame reads, between samples, once the pitch
  wheel has moved while it plays. Until then it plays sample for sample.
  */
  read: number | undefined
  /**
  Bent, it has run out of sound.
  */
  ended: boolean
}

export const CHANNELS = 2

/**
Fade used when a sound is cut off and no other length is given: a few
milliseconds is enough to avoid a click.
*/
const DEFAULT_FADE_SECONDS = 0.004

/**
Fade for a sound dropped to make room for a new one. Notes ring for seconds,
so the one dropped may still be clearly heard: a quick fade, not a cut.
*/
const STEAL_FADE_SECONDS = 0.02

/**
How long the pitch takes to settle after the wheel moves. Its messages come
in steps, which would be heard as steps.
*/
const BEND_SECONDS = 0.012

export class Mixer {
  /**
  The next frame `render` will produce.
  */
  frame = 0
  /**
  Called after a render for each group whose last sound has finished.
  */
  onGroupEnd?: (group: string) => void
  /**
  Where the pitch wheel is, in semitones. Sounds played with `bends` ease to
  it.
  */
  bend = 0
  private bendNow = 0
  private readonly bendStep: number
  private voices: Voice[] = []
  /**
  Groups that lost a sound before it started, to report at the next render.
  */
  private readonly dropped = new Set<string>()
  private readonly defaultFade: number
  private readonly stealFade: number

  constructor(
    readonly sampleRate: number,
    private readonly maxVoices = 48,
    private readonly masterGain = 0.9
  ) {
    this.defaultFade = this.framesFor(DEFAULT_FADE_SECONDS)
    this.stealFade = this.framesFor(STEAL_FADE_SECONDS)
    this.bendStep = 1 - Math.exp(-1 / (BEND_SECONDS * sampleRate))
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
  play(
    sound: Float32Array,
    atFrame: number,
    options: PlayOptions = {}
  ): Voice | undefined {
    if (sound.length === 0) {
      return undefined
    }

    const start = Math.max(this.frame, Math.round(atFrame))
    const { gain = 1, pan = 0, group } = options
    if (group !== undefined) {
      this.release(group, start, options.replaceFade)
    }

    // Constant-power pan.
    const angle = ((Math.max(-1, Math.min(1, pan)) + 1) * Math.PI) / 4
    const voice: Voice = {
      sound,
      start,
      left: Math.cos(angle) * gain,
      right: Math.sin(angle) * gain,
      group,
      stopAt: undefined,
      fade: this.defaultFade,
      fadeFrom: 1,
      loopFrom: repeatsFrom(sound, options.loopFrom),
      bends: options.bends ?? false,
      read: undefined,
      ended: false,
    }
    this.voices.push(voice)

    if (this.voices.length > this.maxVoices) {
      const steal = this.toSteal(voice, start)
      if (steal) {
        cut(steal, start, this.stealFade, this.frame)
      }
    }

    return voice
  }

  /**
  Which sound to drop when there are too many at once to start `added` at
  `start`: never `added` itself, nor one that is gone by the end of the
  steal's fade anyway. A sound already let go is the one least missed, the
  one ending soonest first; failing that, the oldest, which on a piano has
  died away the most.
  */
  private toSteal(added: Voice, start: number): Voice | undefined {
    let released: Voice | undefined
    let oldest: Voice | undefined
    for (const voice of this.voices) {
      if (voice === added || endOf(voice) <= start + this.stealFade) {
        continue
      }

      if (voice.stopAt === undefined) {
        if (!oldest || voice.start < oldest.start) {
          oldest = voice
        }
      } else if (!released || endOf(voice) < endOf(released)) {
        released = voice
      }
    }

    return released ?? oldest
  }

  /**
  Fade out one sound, over `fadeSeconds`, from `atFrame` (or from its start,
  if that is later). Like `release`, a longer fade never stretches a shorter
  one that is already under way.
  */
  releaseVoice(voice: Voice, atFrame: number, fadeSeconds?: number): void {
    const at = Math.max(this.frame, voice.start, Math.round(atFrame))
    const fade =
      fadeSeconds === undefined ? this.defaultFade : this.framesFor(fadeSeconds)
    if (voice.stopAt === undefined || voice.stopAt + voice.fade > at + fade) {
      cut(voice, at, fade, this.frame)
    }
  }

  /**
  Silence every sound whose group passes `test`: those already playing fade
  out over `fadeSeconds`, and those scheduled but not yet started are dropped.
  */
  stopGroups(test: (group: string) => boolean, fadeSeconds?: number): void {
    this.stopWhere(
      (voice) => voice.group !== undefined && test(voice.group),
      fadeSeconds === undefined ? this.defaultFade : this.framesFor(fadeSeconds)
    )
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
        cut(voice, at, fade, this.frame)
      }
    }
  }

  stopAll(): void {
    this.stopWhere(() => true, this.defaultFade)
  }

  private stopWhere(test: (voice: Voice) => boolean, fade: number): void {
    this.voices = this.voices.filter((voice) => {
      if (!test(voice)) {
        return true
      }

      if (voice.start >= this.frame) {
        // Not started yet, so it can simply go; its group still ends.
        if (voice.group !== undefined) {
          this.dropped.add(voice.group)
        }

        return false
      }

      if (
        voice.stopAt === undefined ||
        voice.stopAt + voice.fade > this.frame + fade
      ) {
        cut(voice, this.frame, fade, this.frame)
      }

      return true
    })
  }

  /**
  Mix the next `frames` frames into interleaved stereo, at the master gain
  and with no limiting: the output limits the mix on its way to the player.
  */
  render(frames: number): Float32Array {
    const output = new Float32Array(frames * CHANNELS)
    const from = this.frame
    const to = from + frames
    const rates = this.bendRates(frames)

    for (const voice of this.voices) {
      const end = Math.min(
        to,
        lastFrame(voice),
        voice.stopAt === undefined ? Infinity : voice.stopAt + voice.fade
      )
      const first = Math.max(from, voice.start)
      if (rates !== undefined && voice.bends && first < to) {
        voice.read ??= sampleAt(voice, first - voice.start)
      }

      for (let frame = first; frame < end; frame++) {
        let value =
          voice.read === undefined
            ? voice.sound[sampleAt(voice, frame - voice.start)]!
            : readBent(voice, rates?.[frame - from] ?? 1)
        if (voice.stopAt !== undefined && frame >= voice.stopAt) {
          value *= voice.fadeFrom * (1 - (frame - voice.stopAt) / voice.fade)
        }

        const index = (frame - from) * CHANNELS
        output[index]! += value * voice.left
        output[index + 1]! += value * voice.right
      }
    }

    const ended = new Set<string>(this.dropped)
    this.dropped.clear()
    this.voices = this.voices.filter((voice) => {
      const alive =
        lastFrame(voice) > to &&
        (voice.stopAt === undefined || voice.stopAt + voice.fade > to)
      if (!alive && voice.group !== undefined) {
        ended.add(voice.group)
      }

      return alive
    })

    for (const [index, value] of output.entries()) {
      output[index] = value * this.masterGain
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

  /**
  How fast bent sounds are read at each of the next frames, as the pitch
  eases to where the wheel is. Undefined with the wheel at rest.
  */
  private bendRates(frames: number): Float64Array | undefined {
    if (this.bend === 0 && this.bendNow === 0) {
      return undefined
    }

    const rates = new Float64Array(frames)
    for (let index = 0; index < frames; index++) {
      this.bendNow += (this.bend - this.bendNow) * this.bendStep
      rates[index] = 2 ** (this.bendNow / 12)
    }

    if (Math.abs(this.bend - this.bendNow) < 1e-4) {
      this.bendNow = this.bend
    }

    return rates
  }

  private framesFor(seconds: number): number {
    return Math.max(1, Math.round(this.sampleRate * seconds))
  }
}

/**
Where a repeating sound starts its repeat, if it can: within the sound and
not at its very end.
*/
const repeatsFrom = (
  sound: Float32Array,
  loopFrom: number | undefined
): number | undefined =>
  loopFrom !== undefined &&
  Number.isSafeInteger(loopFrom) &&
  loopFrom >= 0 &&
  loopFrom < sound.length
    ? loopFrom
    : undefined

/**
The frame after a voice's last sample: never, for one that repeats. A bent
one ends once it has been read to its end.
*/
const lastFrame = (voice: Voice): number => {
  if (voice.read !== undefined) {
    return voice.ended ? voice.start : Infinity
  }

  return voice.loopFrom === undefined
    ? voice.start + voice.sound.length
    : Infinity
}

/**
The next sample of a bent voice, read between two of its sound's, and `rate`
samples on for the one after.
*/
const readBent = (voice: Voice, rate: number): number => {
  const { sound, loopFrom, read = 0 } = voice
  const at = Math.floor(read)
  if (at >= sound.length) {
    voice.ended = true
    return 0
  }

  const after = at + 1 < sound.length ? at + 1 : loopFrom
  const next = after === undefined ? 0 : sound[after]!
  const value = sound[at]! + (next - sound[at]!) * (read - at)
  let to = read + rate
  if (loopFrom !== undefined) {
    while (to >= sound.length) {
      to -= sound.length - loopFrom
    }
  }

  voice.read = to
  return value
}

/**
The frame after a voice is last heard: where its fade or its sound ends.
*/
const endOf = (voice: Voice): number =>
  Math.min(
    lastFrame(voice),
    voice.stopAt === undefined ? Infinity : voice.stopAt + voice.fade
  )

/**
The sample a voice plays `offset` frames after it starts, going round its
repeat once past its end.
*/
const sampleAt = (voice: Voice, offset: number): number => {
  if (voice.loopFrom === undefined || offset < voice.sound.length) {
    return offset
  }

  const loop = voice.sound.length - voice.loopFrom
  return voice.loopFrom + ((offset - voice.loopFrom) % loop)
}

/**
Fade `voice` out over `fade` frames from frame `at`, from whatever level it
has there, so a fade that cuts in on another never jumps. `now` is the next
frame to be rendered.

A voice is at full level until its fade starts, so a fade that is already
under way, or starts before `at`, can't simply be moved to `at`: the frames
in between would jump back up to full level, then down again at `at`. That
was the click when a key was struck again while its last note was still
dying away, as in a trill or a repeated chord. Such a fade carries on from
where it is instead, and is made steeper to end where the new one would.
*/
const cut = (voice: Voice, at: number, fade: number, now: number): void => {
  if (voice.stopAt !== undefined && voice.stopAt < at) {
    const from = Math.max(voice.stopAt, now)
    voice.fadeFrom = levelAt(voice, from)
    voice.stopAt = from
    voice.fade = Math.max(1, at + fade - from)
    return
  }

  voice.fadeFrom = levelAt(voice, at)
  voice.stopAt = at
  voice.fade = fade
}

const levelAt = (voice: Voice, frame: number): number =>
  voice.stopAt === undefined || frame <= voice.stopAt
    ? voice.fadeFrom
    : voice.fadeFrom * Math.max(0, 1 - (frame - voice.stopAt) / voice.fade)

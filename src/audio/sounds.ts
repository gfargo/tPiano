import { grandPiano } from './grand.js'

/**
The sounds tPiano plays besides its piano: a grand piano (grand.ts), and an
electric piano, an organ and a pad after tBand's Glass Keys, Organ and Warm
Pad. tBand plays its synths live, voice by voice; tPiano's mixer plays
rendered notes, so each note here is rendered once, the first time it is
played, and kept, as the piano's are.

The grand and the electric piano die away on their own, like the piano. The
organ and the pad sound for as long as they are held: each note is an attack,
then a stretch the mixer repeats until the note is let go. Every partial makes
a whole number of turns in that stretch, so it repeats without a seam.

`sampled` plays a sample set saved in tSampler, which the player picks.
*/

export const SOUNDS = [
  'piano',
  'grand-piano',
  'electric-piano',
  'organ',
  'pad',
  'sampled',
] as const

export type SoundName = (typeof SOUNDS)[number]

export const isSound = (value: string): value is SoundName =>
  (SOUNDS as readonly string[]).includes(value)

/**
What the header and messages call each sound.
*/
export const SOUND_LABELS: Record<SoundName, string> = {
  piano: 'piano',
  'grand-piano': 'grand piano',
  'electric-piano': 'electric piano',
  organ: 'organ',
  pad: 'pad',
  sampled: 'sampled',
}

/**
The General MIDI program a loop is saved with for each sound.
*/
export const SOUND_PROGRAMS: Record<SoundName, number> = {
  piano: 0, // Acoustic Grand Piano.
  'grand-piano': 0,
  'electric-piano': 4, // Electric Piano 1.
  organ: 16, // Drawbar Organ.
  pad: 89, // Pad 2 (warm).
  // A MIDI file can't carry the samples: the piano stands in for them.
  sampled: 0,
}

/**
How long a note takes to die away after its key comes up, in seconds.
*/
export const SOUND_RELEASES: Record<SoundName, number> = {
  piano: 0.15,
  'grand-piano': 0.18,
  'electric-piano': 0.3,
  organ: 0.05,
  pad: 1.2,
  // A damper's fade, as on the piano: a slice is a one-shot.
  sampled: 0.15,
}

/**
Whether a sound's notes die away by themselves. Those that don't are let go
when an estimated key release comes, not left to ring.
*/
export const RINGS_OUT: Record<SoundName, boolean> = {
  piano: true,
  'grand-piano': true,
  'electric-piano': true,
  organ: false,
  pad: false,
  // A slice plays once, to its end, with no stretch to repeat.
  sampled: true,
}

/**
A rendered note. A note with `loopFrom` repeats from that sample to its end
until it is let go.
*/
export type SoundNote = {
  samples: Float32Array
  loopFrom?: number
}

export type SynthSound = Exclude<SoundName, 'piano' | 'sampled'>

const frequencyOf = (midi: number) => 440 * 2 ** ((midi - 69) / 12)

/**
Scale `samples` so its loudest sample is `peak`.
*/
const normalize = (samples: Float64Array, peak: number): Float32Array => {
  let loudest = 0
  for (const value of samples) {
    loudest = Math.max(loudest, Math.abs(value))
  }

  const gain = loudest === 0 ? 0 : peak / loudest
  const scaled = new Float32Array(samples.length)
  for (const [index, value] of samples.entries()) {
    scaled[index] = value * gain
  }

  return scaled
}

/**
How many samples a repeating stretch takes so that a partial of `frequency`
turns a whole number of times in it, close to `seconds` long. Returns the
length and the number of turns.
*/
const loopFor = (
  frequency: number,
  seconds: number,
  rate: number
): { length: number; turns: number } => {
  const turns = Math.max(1, Math.round(frequency * seconds))
  return { length: Math.round((turns * rate) / frequency), turns }
}

type Rotor = { cos: number; sin: number; turnCos: number; turnSin: number }

/**
Move a sine on by one sample, by turning it as a complex number.
*/
const turn = (rotor: Rotor): void => {
  const cos = rotor.cos * rotor.turnCos - rotor.sin * rotor.turnSin
  rotor.sin = rotor.cos * rotor.turnSin + rotor.sin * rotor.turnCos
  rotor.cos = cos
}

/**
An electric piano: a sine whose brightness comes from frequency modulation
that fades quickly after the strike, as on tBand's Glass Keys, with a
bell-like tine at the start. Low notes ring longer than high ones.
*/
const electricPiano = (midi: number, rate: number): Float32Array => {
  const frequency = frequencyOf(midi)
  const position = (midi - 21) / 87
  // Seconds for the level to fall by e.
  const decay = 1.4 - position * 0.9
  const length = Math.round(Math.min(8, decay * 6.9) * rate)
  const samples = new Float64Array(length)
  const nyquist = rate * 0.45
  // The tine sits far above the note: leave it out where it would fold back.
  const tineRatio = 14
  const tine = frequency * tineRatio < nyquist ? 0.6 : 0
  const attack = Math.round(0.002 * rate)
  // The note and the tine turn a little each sample, and each envelope
  // shrinks a little, rather than calling sin and exp for every sample.
  const step = (2 * Math.PI * frequency) / rate
  const body = {
    cos: 1,
    sin: 0,
    turnCos: Math.cos(step),
    turnSin: Math.sin(step),
  }
  const bell = {
    cos: 1,
    sin: 0,
    turnCos: Math.cos(step * tineRatio),
    turnSin: Math.sin(step * tineRatio),
  }
  const shrinkBright = Math.exp(-1 / (0.35 * rate))
  const shrinkTine = Math.exp(-1 / (0.05 * rate))
  const shrinkLevel = Math.exp(-1 / (decay * rate))
  let bright = 1.3
  let tineLevel = tine
  let level = 1
  for (let index = 0; index < length; index++) {
    const modulator = (bright + 0.25) * body.sin + tineLevel * bell.sin
    samples[index] =
      level *
      (index < attack ? index / attack : 1) *
      Math.sin(step * index + modulator)
    turn(body)
    turn(bell)
    bright *= shrinkBright
    tineLevel *= shrinkTine
    level *= shrinkLevel
  }

  const fade = Math.round(0.04 * rate)
  for (let index = 0; index < fade; index++) {
    samples[length - 1 - index]! *= index / fade
  }

  return normalize(samples, 0.45)
}

/**
Drawbars as multiples of the note and their levels: a sub octave, the
note, its octave, the twelfth and two octaves up.
*/
const DRAWBARS: ReadonlyArray<readonly [number, number]> = [
  [0.5, 0.45],
  [1, 1],
  [2, 0.6],
  [3, 0.3],
  [4, 0.22],
]

/**
A drawbar organ, after tBand's Organ: sine drawbars, a little key click, a
gentle tremolo and some drive. It sounds as long as it is held.
*/
const organ = (midi: number, rate: number): SoundNote => {
  const base = frequencyOf(midi) * DRAWBARS[0]![0]
  // Two turns of a 6 Hz tremolo, with every drawbar turning a whole number
  // of times.
  const { length: loopLength, turns } = loopFor(base, 2 / 6.2, rate)
  const attack = Math.round(0.01 * rate)
  const length = attack + loopLength
  const nyquist = rate * 0.45
  const samples = new Float64Array(length)
  // A small, fixed burst of noise for the key click.
  let seed = midi * 7919 + 1
  const noise = () => {
    seed = (seed * 16_807) % 2_147_483_647
    return (seed / 2_147_483_647) * 2 - 1
  }

  for (let index = 0; index < length; index++) {
    // Measured from the start of the repeating stretch, so it repeats exactly.
    const cycle = (index - attack) / loopLength
    let value = 0
    for (const [multiple, level] of DRAWBARS) {
      if (base * (multiple / DRAWBARS[0]![0]) >= nyquist) {
        continue
      }

      value +=
        level *
        Math.sin(2 * Math.PI * turns * (multiple / DRAWBARS[0]![0]) * cycle)
    }

    const tremolo = 1 - 0.06 * (0.5 + 0.5 * Math.sin(2 * Math.PI * 2 * cycle))
    const click = index < attack ? 0.15 * noise() * (1 - index / attack) : 0
    const rise = index < attack ? index / attack : 1
    samples[index] = Math.tanh(1.3 * value * 0.5) * tremolo * rise + click
  }

  return { samples: normalize(samples, 0.3), loopFrom: attack }
}

const TABLE_SIZE = 2048

/**
One turn of a sawtooth through a gentle low-pass filter at `cutoff`, with no
harmonics at or above `nyquist`.
*/
const sawTable = (
  frequency: number,
  cutoff: number,
  nyquist: number
): Float64Array => {
  const table = new Float64Array(TABLE_SIZE + 1)
  const harmonics = Math.min(64, Math.floor(nyquist / (frequency * 1.01)))
  for (let harmonic = 1; harmonic <= harmonics; harmonic++) {
    const level =
      1 / harmonic / Math.sqrt(1 + ((harmonic * frequency) / cutoff) ** 4)
    for (let index = 0; index < TABLE_SIZE; index++) {
      table[index]! +=
        level * Math.sin((2 * Math.PI * harmonic * index) / TABLE_SIZE)
    }
  }

  // The extra sample saves a wrap when reading between the last two.
  table[TABLE_SIZE] = table[0]!
  return table
}

/**
Detuned copies of the saw, in cents, and their levels.
*/
const PAD_COPIES: ReadonlyArray<readonly [number, number]> = [
  [0, 1],
  [9, 0.8],
  [-12, 0.6],
]

/**
A warm pad, after tBand's Warm Pad: detuned saws through a soft filter that
swell in slowly. It sounds as long as it is held.
*/
const pad = (midi: number, rate: number): SoundNote => {
  const frequency = frequencyOf(midi)
  const nyquist = rate * 0.45
  const table = sawTable(frequency, 1200 + frequency, nyquist)
  // Four seconds, so the copies beat slowly against each other.
  const { length: loopLength, turns } = loopFor(frequency, 4, rate)
  const swell = Math.round(1.3 * rate)
  const length = swell + loopLength
  const samples = new Float64Array(length)
  const copies = PAD_COPIES.map(([cents, level], copy) => {
    let copyTurns = copy === 0 ? turns : Math.round(turns * 2 ** (cents / 1200))
    // A copy that rounds onto the note itself would only make it louder.
    if (copyTurns === turns && copy > 0) {
      copyTurns += Math.sign(cents)
    }

    return { turns: copyTurns, level }
  })
  for (let index = 0; index < length; index++) {
    // Measured from the start of the repeating stretch, so it repeats exactly.
    const step = (((index - swell) % loopLength) + loopLength) % loopLength
    let value = 0
    for (const copy of copies) {
      const place =
        (((step * copy.turns) % loopLength) / loopLength) * TABLE_SIZE
      const whole = Math.floor(place)
      const part = place - whole
      value +=
        copy.level * (table[whole]! * (1 - part) + table[whole + 1]! * part)
    }

    const time = index / rate
    // In over 0.45 s, then settling to 85 % by 1.25 s.
    const level =
      time < 0.45
        ? Math.sin(((time / 0.45) * Math.PI) / 2) ** 2
        : 0.85 + 0.15 * Math.max(0, 1 - (time - 0.45) / 0.8)
    samples[index] = value * level
  }

  return { samples: normalize(samples, 0.4), loopFrom: swell }
}

const rendered = new Map<string, SoundNote | undefined>()

const renderedKey = (sound: SynthSound, midi: number, rate: number) =>
  `${sound} ${midi} ${rate}`

/**
A note of one of the synth sounds at `rate`, rendered afresh and not kept,
as a worker thread makes it. Undefined outside A0 to C8.
*/
export const renderSynthNote = (
  sound: SynthSound,
  midi: number,
  rate: number
): SoundNote | undefined => {
  if (midi < 21 || midi > 108) {
    return undefined
  }

  switch (sound) {
    case 'grand-piano': {
      return { samples: grandPiano(midi, rate) }
    }

    case 'electric-piano': {
      return { samples: electricPiano(midi, rate) }
    }

    case 'organ': {
      return organ(midi, rate)
    }

    case 'pad': {
      return pad(midi, rate)
    }
  }
}

/**
Whether a synth note has been made at `rate` and kept.
*/
export const hasSynthNote = (
  sound: SynthSound,
  midi: number,
  rate: number
): boolean => rendered.has(renderedKey(sound, midi, rate))

/**
Keep a synth note made elsewhere, as on a worker thread, unless one is
kept already.
*/
export const keepSynthNote = (
  sound: SynthSound,
  midi: number,
  rate: number,
  note: SoundNote | undefined
): void => {
  const key = renderedKey(sound, midi, rate)
  if (!rendered.has(key)) {
    rendered.set(key, note)
  }
}

/**
A note of one of the synth sounds at `rate`, rendered the first time it is
asked for and kept. Undefined outside A0 to C8.
*/
export const synthNote = (
  sound: SynthSound,
  midi: number,
  rate: number
): SoundNote | undefined => {
  const key = renderedKey(sound, midi, rate)
  if (rendered.has(key)) {
    return rendered.get(key)
  }

  const note = renderSynthNote(sound, midi, rate)
  rendered.set(key, note)
  return note
}

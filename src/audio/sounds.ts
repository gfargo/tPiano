import { FELT_PIANO, grandPiano, HONKY_TONK } from './grand.js'
import {
  clavinet,
  harpsichord,
  musicBox,
  reedPiano,
  vibraphone,
} from './struck.js'

/**
The sounds tPiano plays besides its piano: a grand piano, a felt and a
honky-tonk one (grand.ts), struck and plucked ones (struck.ts), and an electric
piano, an organ, strings and a pad. The electric piano, organ and pad are made
after tBand's Glass Keys, Organ and Warm Pad. tBand plays its synths live,
voice by voice; tPiano's mixer plays rendered notes, so each note here is
rendered once, the first time it is played, and kept, as the piano's are.

Most die away on their own, like the piano. The organ, the strings and the pad
sound for as long as they are held: each note is an attack, then a stretch the
mixer repeats until the note is let go. Every partial makes a whole number of
turns in that stretch, so it repeats without a seam.

`sampled` plays a sample set saved in tSampler, which the player picks.

V goes through them in this order, which keeps like next to like.
*/

export const SOUNDS = [
  'piano',
  'grand-piano',
  'felt-piano',
  'honky-tonk',
  'electric-piano',
  'reed-piano',
  'clavinet',
  'harpsichord',
  'vibraphone',
  'music-box',
  'organ',
  'strings',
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
  'felt-piano': 'felt piano',
  'honky-tonk': 'honky-tonk',
  'electric-piano': 'electric piano',
  'reed-piano': 'reed piano',
  clavinet: 'clavinet',
  harpsichord: 'harpsichord',
  vibraphone: 'vibraphone',
  'music-box': 'music box',
  organ: 'organ',
  strings: 'strings',
  pad: 'pad',
  sampled: 'sampled',
}

/**
The General MIDI program a loop is saved with for each sound.
*/
export const SOUND_PROGRAMS: Record<SoundName, number> = {
  piano: 0, // Acoustic Grand Piano.
  'grand-piano': 0,
  'felt-piano': 0,
  'honky-tonk': 3, // Honky-tonk Piano.
  'electric-piano': 4, // Electric Piano 1.
  'reed-piano': 4,
  clavinet: 7, // Clavi.
  harpsichord: 6, // Harpsichord.
  vibraphone: 11, // Vibraphone.
  'music-box': 10, // Music Box.
  organ: 16, // Drawbar Organ.
  strings: 48, // String Ensemble 1.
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
  'felt-piano': 0.22,
  'honky-tonk': 0.18,
  'electric-piano': 0.3,
  'reed-piano': 0.15,
  clavinet: 0.06,
  harpsichord: 0.1,
  vibraphone: 0.45,
  // Nothing damps a music box.
  'music-box': 1.5,
  organ: 0.05,
  strings: 0.4,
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
  'felt-piano': true,
  'honky-tonk': true,
  'electric-piano': true,
  'reed-piano': true,
  clavinet: true,
  harpsichord: true,
  vibraphone: true,
  'music-box': true,
  organ: false,
  strings: false,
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
Saws played together that swell in and sound for as long as they are held.
*/
type Ensemble = {
  /**
  Detuned copies of the saw, in cents, and their levels. The first is the note.
  */
  readonly copies: ReadonlyArray<readonly [cents: number, level: number]>
  /**
  Where the filter closes: a frequency, and how far it follows the note up.
  */
  readonly cutoff: readonly [from: number, follows: number]
  /**
  Seconds to full, then seconds to settle, and the level it settles at.
  */
  readonly swell: readonly [rise: number, settle: number, level: number]
  /**
  How far each copy's own vibrato goes either way, in cents.
  */
  readonly vibrato: number
  readonly peak: number
}

/**
A warm pad, after tBand's Warm Pad: three saws through a soft filter.
*/
const PAD: Ensemble = {
  copies: [
    [0, 1],
    [9, 0.8],
    [-12, 0.6],
  ],
  cutoff: [1200, 1],
  swell: [0.45, 0.8, 0.85],
  vibrato: 0,
  peak: 0.4,
}

/**
A string section: more players, brighter, in sooner, each with a vibrato that
isn't quite in step with the others'.
*/
const STRINGS: Ensemble = {
  copies: [
    [0, 1],
    [6, 0.75],
    [-7, 0.75],
    [13, 0.45],
    [-15, 0.45],
  ],
  cutoff: [2300, 1.5],
  swell: [0.16, 0.5, 0.88],
  vibrato: 7,
  peak: 0.4,
}

/**
Turns each copy's vibrato makes in the stretch that repeats, which is about
four seconds: 4.5 to 6 a second.
*/
const VIBRATO_TURNS = [21, 19, 23, 18, 24] as const

const ensemble = (
  midi: number,
  rate: number,
  { copies: saws, cutoff, swell: shape, vibrato, peak }: Ensemble
): SoundNote => {
  const frequency = frequencyOf(midi)
  const nyquist = rate * 0.45
  const table = sawTable(frequency, cutoff[0] + cutoff[1] * frequency, nyquist)
  // Four seconds, so the copies beat slowly against each other.
  const { length: loopLength, turns } = loopFor(frequency, 4, rate)
  const [rise, settle, settled] = shape
  const swell = Math.round((rise + settle + 0.05) * rate)
  const length = swell + loopLength
  const samples = new Float64Array(length)
  const copies = saws.map(([cents, level], copy) => {
    let copyTurns = copy === 0 ? turns : Math.round(turns * 2 ** (cents / 1200))
    // A copy that rounds onto the note itself would only make it louder.
    if (copyTurns === turns && copy > 0) {
      copyTurns += Math.sign(cents)
    }

    const wobbles = VIBRATO_TURNS[copy % VIBRATO_TURNS.length]!
    return {
      turns: copyTurns,
      level,
      wobbles,
      // How far ahead of itself the vibrato takes the copy, in turns.
      reach: (turns * (2 ** (vibrato / 1200) - 1)) / (2 * Math.PI * wobbles),
    }
  })
  for (let index = 0; index < length; index++) {
    // Measured from the start of the repeating stretch, so it repeats exactly.
    const step = (((index - swell) % loopLength) + loopLength) % loopLength
    let value = 0
    for (const copy of copies) {
      let turned = ((step * copy.turns) % loopLength) / loopLength
      if (copy.reach > 0) {
        turned +=
          copy.reach *
          Math.sin((2 * Math.PI * copy.wobbles * step) / loopLength)
        turned -= Math.floor(turned)
        // A hair below nothing rounds to a whole turn, which is past the table.
        turned %= 1
      }

      const place = turned * TABLE_SIZE
      const whole = Math.floor(place)
      const part = place - whole
      value +=
        copy.level * (table[whole]! * (1 - part) + table[whole + 1]! * part)
    }

    const time = index / rate
    const level =
      time < rise
        ? Math.sin(((time / rise) * Math.PI) / 2) ** 2
        : settled + (1 - settled) * Math.max(0, 1 - (time - rise) / settle)
    samples[index] = value * level
  }

  return { samples: normalize(samples, peak), loopFrom: swell }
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

    case 'felt-piano': {
      return { samples: grandPiano(midi, rate, FELT_PIANO) }
    }

    case 'honky-tonk': {
      return { samples: grandPiano(midi, rate, HONKY_TONK) }
    }

    case 'reed-piano': {
      return { samples: reedPiano(midi, rate) }
    }

    case 'clavinet': {
      return { samples: clavinet(midi, rate) }
    }

    case 'harpsichord': {
      return { samples: harpsichord(midi, rate) }
    }

    case 'vibraphone': {
      return { samples: vibraphone(midi, rate) }
    }

    case 'music-box': {
      return { samples: musicBox(midi, rate) }
    }

    case 'electric-piano': {
      return { samples: electricPiano(midi, rate) }
    }

    case 'organ': {
      return organ(midi, rate)
    }

    case 'strings': {
      return ensemble(midi, rate, STRINGS)
    }

    case 'pad': {
      return ensemble(midi, rate, PAD)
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

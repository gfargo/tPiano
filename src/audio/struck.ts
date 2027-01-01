import { addSine, randomFor } from './grand.js'

/**
Sounds that are struck or plucked once and ring out: a reed piano, a clavinet,
a harpsichord, a vibraphone and a music box. Each is a set of sines that die
away at their own pace, as the parts of a real string, reed or bar do, with the
small noise of whatever set it going.
*/

/**
One of the sines in a note: how many times the note's frequency it is, how
loud, and the seconds it takes to fall by e.
*/
type Mode = {
  readonly ratio: number
  readonly level: number
  readonly decay: number
}

type Struck = {
  readonly modes: readonly Mode[]
  /**
  Seconds from nothing to full.
  */
  readonly attack: number
  /**
  The noise at the start: how loud beside the loudest sine, how many seconds it
  lasts and the frequency it is dull above.
  */
  readonly noise: readonly [level: number, seconds: number, dull: number]
  /**
  A wobble in loudness: turns a second and how deep.
  */
  readonly tremolo?: readonly [speed: number, depth: number]
  readonly peak: number
}

/**
The longest a note rings, in seconds, and where a sine is let go: 75 dB down.
*/
const LONGEST = 10
const LET_GO = 10 ** (-75 / 20)

/**
How far up the keys a note is, 0 to 1.
*/
const placeOf = (midi: number): number => (midi - 21) / 87

const strike = (
  midi: number,
  rate: number,
  { modes, attack, noise, tremolo, peak }: Struck
): Float32Array => {
  const base = 440 * 2 ** ((midi - 69) / 12)
  const heard = modes.filter(({ ratio }) => base * ratio < rate * 0.45)
  const loudest = Math.max(...heard.map(({ level }) => Math.abs(level)))
  const quiet = loudest * LET_GO
  const ring = Math.max(
    ...heard.map(
      ({ level, decay }) => decay * Math.log(Math.abs(level) / quiet)
    )
  )
  const total = Math.round(Math.min(LONGEST, Math.max(0.3, ring)) * rate)
  const samples = new Float64Array(total)
  for (const { ratio, level, decay } of heard) {
    addSine(
      samples,
      { frequency: base * ratio, amplitude: level, decay },
      rate,
      quiet
    )
  }

  if (tremolo !== undefined) {
    const [speed, depth] = tremolo
    const step = (2 * Math.PI * speed) / rate
    for (let index = 0; index < total; index++) {
      samples[index]! *= 1 - depth * (0.5 - 0.5 * Math.cos(step * index))
    }
  }

  const [noiseLevel, seconds, dull] = noise
  const random = randomFor(midi)
  const burst = Math.min(total, Math.round(seconds * rate))
  const smooth = 1 - Math.exp((-2 * Math.PI * dull) / rate)
  let breath = 0
  for (let index = 0; index < burst; index++) {
    breath += (random() - breath) * smooth
    samples[index]! += breath * loudest * noiseLevel * (1 - index / burst) ** 2
  }

  const rise = Math.max(1, Math.round(attack * rate))
  for (let index = 0; index < rise; index++) {
    samples[index]! *= Math.sin(((index / rise) * Math.PI) / 2) ** 2
  }

  const fade = Math.round(0.04 * rate)
  for (let index = 0; index < fade; index++) {
    samples[total - 1 - index]! *= index / fade
  }

  let highest = 0
  for (const value of samples) {
    highest = Math.max(highest, Math.abs(value))
  }

  return Float32Array.from(samples, (value) => (value * peak) / highest)
}

/**
The overtones of a string or reed, 1 to `count`.
*/
const overtones = (
  count: number,
  mode: (number: number) => Omit<Mode, 'ratio'>
): Mode[] =>
  Array.from({ length: count }, (_, index) => ({
    ratio: index + 1,
    ...mode(index + 1),
  }))

/**
A reed piano, as the small electric ones with steel reeds: it barks when
struck, then settles to a rounder tone, through a slow tremolo.
*/
export const reedPiano = (midi: number, rate: number): Float32Array => {
  const ring = 1.5 - 1.1 * placeOf(midi)
  return strike(midi, rate, {
    modes: overtones(12, (number) => ({
      // The pickup sits to one side of the reed, which brings out the even
      // overtones.
      level: number ** -1.15 * (number % 2 === 0 ? 1.15 : 0.9),
      decay: ring / (1 + 0.55 * (number - 1)),
    })),
    attack: 0.0015,
    noise: [0.25, 0.012, 1800],
    tremolo: [5.6, 0.16],
    peak: 0.45,
  })
}

/**
A clavinet: short strings struck on a metal anvil and heard through a pickup
close to their end. Bright, thin and quick to fade.
*/
export const clavinet = (midi: number, rate: number): Float32Array => {
  const base = 440 * 2 ** ((midi - 69) / 12)
  const ring = 1.3 - placeOf(midi)
  return strike(midi, rate, {
    modes: overtones(36, (number) => ({
      level:
        (0.1 + Math.abs(Math.sin(number * Math.PI * 0.18))) *
        number ** -0.45 *
        Math.exp((-number * base) / 5200),
      decay: ring / (1 + (number * base) / 1500),
    })),
    attack: 0.0008,
    noise: [0.6, 0.006, 5000],
    peak: 0.5,
  })
}

/**
A harpsichord: a quill plucks the string near its end, with a second string an
octave up. It sounds as loud however it is played on a real one; here the keys
still play it louder and softer, as they do every sound.
*/
export const harpsichord = (midi: number, rate: number): Float32Array => {
  const base = 440 * 2 ** ((midi - 69) / 12)
  const ring = 2.1 - 1.6 * placeOf(midi)
  const string = (octave: 1 | 2, loud: number): Mode[] =>
    overtones(octave === 1 ? 44 : 22, (number) => ({
      level:
        loud *
        (0.15 + Math.abs(Math.sin(number * Math.PI * 0.13))) *
        number ** -0.35 *
        Math.exp((-number * octave * base) / 6500),
      decay: ring / octave ** 0.5 / (1 + (number * octave * base) / 3800),
    })).map((mode) => ({
      ...mode,
      // A hair sharp, so that the two strings are heard as two.
      ratio: mode.ratio * octave * (octave === 1 ? 1 : 1.0009),
    }))

  return strike(midi, rate, {
    modes: [...string(1, 1), ...string(2, 0.5)],
    attack: 0.0006,
    noise: [0.9, 0.008, 6000],
    peak: 0.5,
  })
}

/**
A vibraphone with its motor on: metal bars, tuned so that the first overtone is
two octaves up, struck with soft mallets.
*/
export const vibraphone = (midi: number, rate: number): Float32Array => {
  const ring = 2.6 - 1.9 * placeOf(midi)
  return strike(midi, rate, {
    modes: [
      { ratio: 1, level: 1, decay: ring },
      { ratio: 4, level: 0.22, decay: ring * 0.3 },
      { ratio: 10.1, level: 0.08, decay: ring * 0.07 },
    ],
    attack: 0.003,
    noise: [0.12, 0.015, 900],
    tremolo: [4.8, 0.38],
    peak: 0.5,
  })
}

/**
A music box: steel teeth, each plucked by a pin. Their overtones are far above
the note and gone at once, which leaves a small clear bell.
*/
export const musicBox = (midi: number, rate: number): Float32Array => {
  const ring = 1.9 - 1.3 * placeOf(midi)
  return strike(midi, rate, {
    modes: [
      { ratio: 1, level: 1, decay: ring },
      { ratio: 2.003, level: 0.16, decay: ring * 0.5 },
      { ratio: 6.27, level: 0.34, decay: ring * 0.13 },
      { ratio: 17.55, level: 0.12, decay: ring * 0.04 },
    ],
    attack: 0.0005,
    noise: [0.35, 0.004, 7000],
    peak: 0.45,
  })
}

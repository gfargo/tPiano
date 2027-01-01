/**
A grand piano, synthesized: tPiano's own `piano` is ten overtones at the most,
which sounds closer to an electric one. This one follows what a real string
does.

- Up to sixty partials a note, each a little sharp of a true harmonic, as a
  stiff steel string's are, and more so towards both ends of the keyboard.
- The hammer strikes an eighth of the way along the string, so the overtones
  with a still point there are weak, and its felt keeps the highest ones down.
- Each note has up to three strings, a hair out of tune with each other. They
  start together and fall fast, then drift apart and ring on, which gives a
  piano note its bright start and long, slowly beating tail.
- High partials die before low ones, and high notes before low ones.
- The knock of the key and the soundboard under the start of each note.

Nothing here is a recording.
*/

const LOWEST = 21
const HIGHEST = 108

const PEAK = 0.6

/**
The most partials a note has, and how far below its loudest one a partial is
left out: 70 dB.
*/
const MOST_PARTIALS = 60
const TOO_QUIET = 10 ** (-70 / 20)

/**
The longest a note rings, in seconds, and how far below its start a partial
is let go: 80 dB.
*/
const LONGEST = 14
const LET_GO = 10 ** (-80 / 20)

/**
Where the hammer strikes, as a part of the string's length.
*/
const STRIKE = 1 / 8

/**
How many times faster than the rest a partial falls while the strings still
move together.
*/
const PROMPT_SPEED = 2.6

/**
What sets one piano apart from another, built on the same strings.
*/
export type PianoBuild = {
  /**
  Where the hammer's felt starts to take the high overtones away: a frequency,
  and how far it follows the note up. Lower is softer.
  */
  readonly felt: number
  readonly feltFollows: number
  /**
  How much of a partial falls away quickly, while the strings still move
  together. The further the strings are out of tune, the less do.
  */
  readonly prompt: number
  /**
  How far apart the strings are tuned, as times a grand's.
  */
  readonly detune: number
  /**
  How long notes ring, as times a grand's.
  */
  readonly ring: number
  /**
  How loud the knock of the key and the felt are, as times a grand's.
  */
  readonly knock: number
  /**
  How long the hammer stays on the string, as times a grand's.
  */
  readonly attack: number
}

const GRAND: PianoBuild = {
  felt: 1700,
  feltFollows: 1.2,
  prompt: 0.6,
  detune: 1,
  ring: 1,
  knock: 1,
  attack: 1,
}

/**
An upright with a strip of felt between the hammers and the strings: dark and
close, with as much of the keys in it as of the strings.
*/
export const FELT_PIANO: PianoBuild = {
  felt: 420,
  feltFollows: 0.55,
  prompt: 0.5,
  detune: 2,
  ring: 0.55,
  knock: 2.2,
  attack: 3.5,
}

/**
An old bar-room upright: hard hammers, and the strings of each note well out
of tune with each other.
*/
export const HONKY_TONK: PianoBuild = {
  felt: 2600,
  feltFollows: 1.4,
  prompt: 0.12,
  detune: 16,
  ring: 0.6,
  knock: 1.3,
  attack: 0.8,
}

/**
The soundboard's own notes, heard as the knock under each start: frequency,
level and how many seconds it takes to fall by e.
*/
const KNOCK: ReadonlyArray<readonly [number, number, number]> = [
  [92, 1, 0.045],
  [147, 0.8, 0.035],
  [231, 0.6, 0.025],
  [388, 0.4, 0.016],
  [610, 0.25, 0.01],
]

type Partial = {
  readonly frequency: number
  /**
  Below zero where the hammer pushes that part of the string the other way.
  */
  readonly amplitude: number
  /**
  Seconds for its long tail to fall by e.
  */
  readonly decay: number
}

/**
Numbers from -1 to 1 that are the same for a note every time it is made.
*/
export const randomFor = (midi: number): (() => number) => {
  let seed = midi * 48_611 + 11
  return () => {
    seed = (seed * 16_807) % 2_147_483_647
    return (seed / 2_147_483_647) * 2 - 1
  }
}

/**
How far a string of `midi` pulls its overtones sharp. The wound bass strings
and the short treble ones are the stiffest.
*/
const stiffness = (midi: number): number =>
  Math.exp(0.0926 * midi - 13.64) + Math.exp(-0.0847 * midi - 5.82)

const partialsOf = (
  midi: number,
  top: number,
  random: () => number,
  build: PianoBuild
): Partial[] => {
  const base = 440 * 2 ** ((midi - 69) / 12)
  const position = (midi - LOWEST) / (HIGHEST - LOWEST)
  const stiff = stiffness(midi)
  // Where the felt starts to take the high overtones away.
  const felt = build.felt + build.feltFollows * base
  const slowest = 1 / (4.5 * build.ring * Math.exp(-2.7 * position ** 1.7))
  const first = Math.sqrt(1 + stiff)
  const partials: Partial[] = []
  for (let number = 1; number <= MOST_PARTIALS; number++) {
    // Measured from the first, so the note itself is in tune.
    const frequency =
      (number * base * Math.sqrt(1 + stiff * number * number)) / first
    if (frequency >= top) {
      break
    }

    // A little unevenness, as a soundboard passes some notes better.
    const uneven = 10 ** ((random() * 2.5) / 20)
    const strike = Math.sin(number * Math.PI * STRIKE)
    // The soundboard is too small to pass on the lowest bass.
    const board = 1 / Math.sqrt(1 + (70 / frequency) ** 4)
    partials.push({
      frequency,
      amplitude:
        (strike < 0 ? -1 : 1) *
        (0.12 + 0.88 * Math.abs(strike)) *
        number ** -0.7 *
        Math.exp(-(frequency - base) / felt) *
        board *
        uneven,
      decay: 1 / (slowest + (0.5 * (frequency - base)) / 1000),
    })
  }

  const loudest = Math.max(
    ...partials.map(({ amplitude }) => Math.abs(amplitude))
  )
  return partials.filter(
    ({ amplitude }) => Math.abs(amplitude) > loudest * TOO_QUIET
  )
}

type Sine = {
  readonly frequency: number
  readonly amplitude: number
  readonly decay: number
}

/**
Add a sine that starts from nothing and dies away, by turning a complex number
a little each sample rather than calling `sin` and `exp`. It stops once it is
`quiet`.
*/
export const addSine = (
  samples: Float64Array,
  { frequency, amplitude, decay }: Sine,
  rate: number,
  quiet: number
): void => {
  const level = Math.abs(amplitude)
  if (level <= quiet) {
    return
  }

  const step = (2 * Math.PI * frequency) / rate
  const shrink = Math.exp(-1 / (rate * decay))
  const turnReal = shrink * Math.cos(step)
  const turnImaginary = shrink * Math.sin(step)
  const end = Math.min(
    samples.length,
    Math.ceil(decay * rate * Math.log(level / quiet))
  )
  let real = amplitude
  let imaginary = 0
  for (let index = 0; index < end; index++) {
    samples[index]! += imaginary
    const next = real * turnReal - imaginary * turnImaginary
    imaginary = real * turnImaginary + imaginary * turnReal
    real = next
  }
}

/**
The strings a note's tail is made of, each in cents from the note and with its
share of the tail: one for the lowest, two above those and three from there
up. No two are as loud, so they never cancel each other out, and the higher
the note the closer they are tuned, so the tail doesn't flutter.
*/
const stringsOf = (
  midi: number,
  detune: number
): ReadonlyArray<{ readonly cents: number; readonly share: number }> => {
  const spread = detune * Math.min(1, 2 ** ((60 - midi) / 16))
  if (midi < 34) {
    return [{ cents: 0, share: 1 }]
  }

  return midi < 48
    ? [
        { cents: -0.3 * detune, share: 0.62 },
        { cents: 0.4 * detune, share: 0.38 },
      ]
    : [
        { cents: 0.1 * spread, share: 0.52 },
        { cents: -0.55 * spread, share: 0.28 },
        { cents: 0.6 * spread, share: 0.2 },
      ]
}

/**
A note of the grand piano, or of another built like it, at `rate`, from its
hammer until it has died away.
*/
export const grandPiano = (
  midi: number,
  rate: number,
  build: PianoBuild = GRAND
): Float32Array => {
  const { prompt } = build
  const partials = partialsOf(midi, rate * 0.45, randomFor(midi), build)
  const loudest = Math.max(
    ...partials.map(({ amplitude }) => Math.abs(amplitude))
  )
  const quiet = loudest * LET_GO
  const strings = stringsOf(midi, build.detune)
  const longest = Math.max(
    ...partials.map(
      ({ amplitude, decay }) =>
        decay * Math.log((Math.abs(amplitude) * (1 - prompt)) / quiet)
    )
  )
  const total = Math.round(Math.min(LONGEST, Math.max(0.4, longest)) * rate)
  const samples = new Float64Array(total)
  for (const { frequency, amplitude, decay } of partials) {
    addSine(
      samples,
      {
        frequency,
        amplitude: amplitude * prompt,
        decay: decay / PROMPT_SPEED,
      },
      rate,
      quiet
    )
    for (const { cents, share } of strings) {
      addSine(
        samples,
        {
          frequency: frequency * 2 ** (cents / 1200),
          amplitude: amplitude * (1 - prompt) * share,
          decay,
        },
        rate,
        quiet
      )
    }
  }

  // From numbers of its own: how many partials there are depends on the rate.
  const knockRandom = randomFor(midi + HIGHEST)
  // Heard most where the strings are short and quick to fade.
  const position = (midi - LOWEST) / (HIGHEST - LOWEST)
  const knock = loudest * (0.05 + 0.13 * position) * build.knock
  for (const [frequency, level, decay] of KNOCK) {
    addSine(
      samples,
      {
        frequency: frequency * (1 + 0.04 * knockRandom()),
        amplitude: level * knock,
        decay,
      },
      rate,
      quiet
    )
  }

  // The felt itself: a breath of soft noise.
  const felt = Math.min(total, Math.round(0.02 * rate))
  const smooth = 1 - Math.exp((-2 * Math.PI * 2200) / rate)
  let noise = 0
  for (let index = 0; index < felt; index++) {
    noise += (knockRandom() - noise) * smooth
    samples[index]! += noise * knock * 0.8 * (1 - index / felt) ** 2
  }

  // The bass hammers are heavier and stay on the string longer.
  const attack = Math.round((0.0025 - 0.0017 * position) * build.attack * rate)
  for (let index = 0; index < attack; index++) {
    samples[index]! *= Math.sin(((index / attack) * Math.PI) / 2) ** 2
  }

  const fade = Math.round(0.05 * rate)
  for (let index = 0; index < fade; index++) {
    samples[total - 1 - index]! *= index / fade
  }

  let peak = 0
  for (const value of samples) {
    peak = Math.max(peak, Math.abs(value))
  }

  const note = new Float32Array(total)
  for (const [index, value] of samples.entries()) {
    note[index] = (value * PEAK) / peak
  }

  return note
}

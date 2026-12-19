import { resample } from '@gfargo/tsoundkit/wav'

/**
The piano's notes, synthesized the same way scripts/generate-notes.mjs makes
the WAV files in assets/piano-sounds, but rung out to the end.

The WAV files stop after 1.4 to 3.2 seconds, with a 40 ms fade, to keep the
package small. A key or the pedal held past that made the note stop dead,
while a real string is still clearly sounding. Each note here keeps every
partial decaying until the whole note is 60 dB down, so a held note fades
away on its own. Up to that point it matches the WAV file sample for sample
(a test checks this), so playing short notes sounds the same as before.

Each partial is a damped sine, made by turning one complex number a little
every sample instead of calling `sin` and `exp`, so even the longest note
takes a few milliseconds.

A note can be made at any rate, so its top end is real rather than an
upsampled copy of the 22,050 Hz one. Its phases and hammer noise are the
22,050 Hz note's, so it is the same note; a higher rate only adds the
overtones that 22,050 Hz has no room for.
*/

/**
The rate the WAV files are stored at, and the notes' rate by default.
*/
export const PIANO_RATE = 22_050

/**
The lowest and highest notes, A0 and C8.
*/
export const LOWEST_NOTE = 21
export const HIGHEST_NOTE = 108

const PEAK = 0.55

/**
How far below its peak a note is let go: 60 dB, the usual measure of a
sound dying away.
*/
const FLOOR = 0.001

/**
The longest a note may ring, in seconds, whatever its decay says.
*/
const LONGEST = 20

/**
How far below the note's starting level a partial is let go: 120 dB, far
under a 16-bit step.
*/
const INAUDIBLE = 1e-6

/**
The fade at the very end of a note, which is already 60 dB down by then.
*/
const END_FADE = 0.04

type Partial = {
  frequency: number
  amplitude: number
  decay: number
  phase: number
}

type Recipe = {
  /**
  The partials under the top of 22,050 Hz, then the ones above it, which
  only a higher rate plays.
  */
  partials: Partial[]
  /**
  The low-passed noise of the hammer at `PIANO_RATE`, already scaled.
  */
  hammer: Float64Array
  /**
  How long the WAV file is, in seconds.
  */
  fileSeconds: number
}

/**
The highest a partial may be at `rate`: a little under half of it, so
nothing folds back.
*/
const topOf = (rate: number) => rate * 0.45

/**
Every note's partials and hammer noise, worked out once. The generator draws
phases and noise for all 88 notes from one random sequence, lowest first, so
a note's numbers depend on the notes below it: they are made together.
*/
let recipes: Map<number, Recipe> | undefined

const makeRecipes = (): Map<number, Recipe> => {
  // The generator's PRNG, seed and all.
  let seed = 0x9e_37_79_b9
  const random = () => {
    seed ^= seed << 13
    seed ^= seed >>> 17
    seed ^= seed << 5
    return ((seed >>> 0) / 0xff_ff_ff_ff) * 2 - 1
  }

  const made = new Map<number, Recipe>()
  for (let midi = LOWEST_NOTE; midi <= HIGHEST_NOTE; midi++) {
    const position = (midi - 21) / 87
    const partials = partialsFor(midi, position, random)
    const hammer = new Float64Array(Math.round(0.012 * PIANO_RATE))
    let smoothed = 0
    for (let index = 0; index < hammer.length; index++) {
      smoothed += (random() - smoothed) * 0.25
      hammer[index] = smoothed * 0.25 * (1 - index / hammer.length)
    }

    made.set(midi, {
      partials,
      hammer,
      fileSeconds: 3.2 - position * 1.8,
    })
  }

  return made
}

/**
A note's partials as the generator makes them: low strings ring longer and
are richer in overtones, and every partial is a little sharp of a true
harmonic, as on a real string. Each partial under the top of 22,050 Hz takes
one random phase from the generator's sequence, as the generator does. Those
above it take theirs from a sequence of the note's own, so the notes below
and above keep the phases they have at 22,050 Hz.
*/
const partialsFor = (
  midi: number,
  position: number,
  random: () => number
): Partial[] => {
  const f0 = 440 * 2 ** ((midi - 69) / 12)
  const baseDecay = 0.35 + (1 - position) ** 1.5 * 1.6
  const harmonics = Math.max(2, Math.round(10 - position * 7))
  const inharmonicity = 0.0001 + position * 0.0008
  const partials: Partial[] = []
  let own = midi * 2_654_435_761
  const ownRandom = () => {
    own = (own * 16_807) % 2_147_483_647
    return (own / 2_147_483_647) * 2 - 1
  }

  for (let h = 1; h <= harmonics; h++) {
    const frequency = h * f0 * Math.sqrt(1 + inharmonicity * h * h)
    partials.push({
      frequency,
      amplitude: 1 / h ** (1.1 + position * 0.8),
      decay: baseDecay / (1 + 0.5 * (h - 1)),
      phase: (frequency < topOf(PIANO_RATE) ? random() : ownRandom()) * Math.PI,
    })
  }

  return partials
}

/**
How many samples a note needs before its partials, together, are `floor`
times their starting level.
*/
const ringLength = (
  partials: Partial[],
  floor: number,
  rate: number
): number => {
  const level = (seconds: number) =>
    partials.reduce(
      (sum, partial) =>
        sum + partial.amplitude * Math.exp(-seconds / partial.decay),
      0
    )
  const target = level(0) * floor
  if (level(LONGEST) > target) {
    return Math.round(LONGEST * rate)
  }

  // The sum only falls, so halve the search range until it is close.
  let low = 0
  let high = LONGEST
  while (high - low > 0.005) {
    const middle = (low + high) / 2
    if (level(middle) > target) {
      low = middle
    } else {
      high = middle
    }
  }

  return Math.round(high * rate)
}

/**
The hammer's noise at each rate, made once.
*/
const hammers = new Map<string, Float32Array>()

const hammerAt = (
  midi: number,
  hammer: Float64Array,
  rate: number
): ArrayLike<number> => {
  if (rate === PIANO_RATE) {
    return hammer
  }

  const key = `${midi} ${rate}`
  let made = hammers.get(key)
  if (!made) {
    // It is low-passed well under 22,050 Hz's top, so converting it keeps
    // it as it is.
    made = resample(Float32Array.from(hammer), PIANO_RATE, rate)
    hammers.set(key, made)
  }

  return made
}

/**
A note of the built-in piano at `rate` (default `PIANO_RATE`), from its
hammer until it has died away, or undefined outside A0 to C8.

`length` cuts it to the WAV file's length with the file's 40 ms fade, which
is how the generator makes the files.
*/
export const pianoNote = (
  midi: number,
  length: 'full' | 'file' = 'full',
  rate: number = PIANO_RATE
): Float32Array | undefined => {
  recipes ??= makeRecipes()
  const recipe = recipes.get(midi)
  if (!recipe) {
    return undefined
  }

  const partials = recipe.partials.filter(
    (partial) => partial.frequency < topOf(rate)
  )
  const hammer = hammerAt(midi, recipe.hammer, rate)
  const fileLength = Math.round(recipe.fileSeconds * rate)
  const total =
    length === 'file'
      ? fileLength
      : Math.max(fileLength, ringLength(partials, FLOOR, rate))
  const samples = new Float64Array(total)
  const inaudible =
    INAUDIBLE * partials.reduce((sum, partial) => sum + partial.amplitude, 0)
  for (const partial of partials) {
    // The partial is amplitude * exp(-t / decay) * sin(step * n + phase): the imaginary
    // part of a complex number that shrinks and turns a little each sample.
    const step = (2 * Math.PI * partial.frequency) / rate
    const shrink = Math.exp(-1 / (rate * partial.decay))
    const turnReal = shrink * Math.cos(step)
    const turnImaginary = shrink * Math.sin(step)
    let real = partial.amplitude * Math.cos(partial.phase)
    let imaginary = partial.amplitude * Math.sin(partial.phase)
    // A high partial dies away long before the note does. Past the point
    // where it is far below a 16-bit step it is left out, which saves most
    // of the work on a long note and changes nothing that can be heard.
    const audible = Math.min(
      total,
      Math.ceil(partial.decay * rate * Math.log(partial.amplitude / inaudible))
    )
    for (let index = 0; index < audible; index++) {
      samples[index]! += imaginary
      const nextReal = real * turnReal - imaginary * turnImaginary
      imaginary = real * turnImaginary + imaginary * turnReal
      real = nextReal
    }
  }

  for (let index = 0; index < Math.min(hammer.length, total); index++) {
    samples[index]! += hammer[index]!
  }

  const attack = Math.round(0.003 * rate)
  for (let index = 0; index < attack; index++) {
    samples[index]! *= index / attack
  }

  const fade = Math.round(END_FADE * rate)
  for (let index = 0; index < fade; index++) {
    samples[total - 1 - index]! *= index / fade
  }

  // The generator scales each file to the same peak. The peak is in the
  // first few milliseconds, so the long note scales the same way.
  let peak = 0
  for (let index = 0; index < Math.min(total, fileLength); index++) {
    peak = Math.max(peak, Math.abs(samples[index]!))
  }

  const gain = PEAK / peak
  const note = new Float32Array(total)
  for (const [index, value] of samples.entries()) {
    note[index] = value * gain
  }

  return note
}

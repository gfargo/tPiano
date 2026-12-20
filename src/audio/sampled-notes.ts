import type {
  InstrumentSlice,
  SampledInstrument,
  SampledInstrumentOptions,
  SampledNote,
} from '@gfargo/tsoundkit/instrument'

/*
The notes a sample set plays, kept once made: here on the main thread when a
key is played, or on a note thread ahead of time. Both are kept in the same
place, which the piano reads, so a note is made once whichever comes first.
*/

/**
How many notes of each set are kept, as the instrument keeps its own: a
few octaves' worth, the most recently played.
*/
const KEPT_NOTES = 64

const kept = new WeakMap<
  SampledInstrument,
  Map<number, SampledNote | undefined>
>()

const keptFor = (instrument: SampledInstrument) => {
  let notes = kept.get(instrument)
  if (!notes) {
    notes = new Map()
    kept.set(instrument, notes)
  }

  return notes
}

const remember = (
  notes: Map<number, SampledNote | undefined>,
  midi: number,
  note: SampledNote | undefined
) => {
  notes.delete(midi)
  notes.set(midi, note)
  while (notes.size > KEPT_NOTES) {
    notes.delete(notes.keys().next().value!)
  }
}

/**
Whether `midi` on `instrument` is made and kept.
*/
export const hasSampledNote = (
  instrument: SampledInstrument,
  midi: number
): boolean => kept.get(instrument)?.has(midi) ?? false

/**
Keep a note of `instrument` made elsewhere, as on a note thread, unless one
is kept already.
*/
export const keepSampledNote = (
  instrument: SampledInstrument,
  midi: number,
  note: SampledNote | undefined
): void => {
  const notes = keptFor(instrument)
  if (!notes.has(midi)) {
    remember(notes, midi, note)
  }
}

/**
`instrument.noteFor(midi)`, made the first time it is asked for and kept, or
found made on a note thread.
*/
export const sampledNote = (
  instrument: SampledInstrument,
  midi: number
): SampledNote | undefined => {
  const notes = keptFor(instrument)
  const note = notes.has(midi) ? notes.get(midi) : instrument.noteFor(midi)
  remember(notes, midi, note)
  return note
}

/**
What a note thread needs to make the notes `instrument` makes: its slices
and how it was made. A thread makes an instrument of its own from these,
so its notes are the instrument's notes.
*/
export type InstrumentRecipe = {
  slices: readonly InstrumentSlice[]
  options: SampledInstrumentOptions
}

const recipes = new WeakMap<
  SampledInstrument,
  InstrumentRecipe & { onThreads?: InstrumentRecipe }
>()

/**
Remember how `instrument` was made, so its notes can be made on a thread.
*/
export const keepRecipe = (
  instrument: SampledInstrument,
  recipe: InstrumentRecipe
): void => {
  recipes.set(instrument, recipe)
}

/**
A copy of `sound` in memory the threads share, where there is any, so
sending it with each note copies nothing.
*/
const shared = (sound: Float32Array): Float32Array => {
  if (typeof SharedArrayBuffer !== 'function') {
    return sound
  }

  const copy = new Float32Array(new SharedArrayBuffer(sound.byteLength))
  copy.set(sound)
  return copy
}

/**
How `instrument` was made, for making its notes on a thread, with its
slices copied once into shared memory the first time. Only a set played
`pitched` is worth it: in `keys` mode each key plays its slice as it is,
which takes no time. Undefined for those, and for an instrument whose
recipe wasn't kept.
*/
export const recipeOf = (
  instrument: SampledInstrument
): InstrumentRecipe | undefined => {
  const recipe = recipes.get(instrument)
  if (!recipe || instrument.mode !== 'pitched') {
    return undefined
  }

  recipe.onThreads ??= {
    slices: recipe.slices.map((slice) => ({
      ...slice,
      sound: shared(slice.sound),
    })),
    options: recipe.options,
  }
  return recipe.onThreads
}

import path from 'node:path'
import { SampledInstrument } from '@gfargo/tsoundkit/instrument'
import { isSetName, peakOf, setGain } from '@gfargo/tsoundkit/sample-sets'
import {
  loadSliceSet,
  slicesDirectory,
  type LoadedSliceSet,
  type SliceKind,
} from '@gfargo/tsoundkit/slices'
import type { AudioWorker, JobResult } from '@gfargo/tsoundkit/worker'
import { HIGHEST_MIDI, LOWEST_MIDI, noteLabel } from '../notes.js'
import { setsOf, type NoteSound } from './note-sound.js'
import { keepRecipe } from './sampled-notes.js'

/**
How the keys play a sample set: `pitched` plays one sound on every key,
higher or lower from its own note (each slice with a note is a zone of the
keyboard), `keys` puts each slice on a key of its own.
*/
export const SAMPLE_MODES = ['pitched', 'keys'] as const

export type SampleMode = (typeof SAMPLE_MODES)[number]

export const isSampleMode = (value: string): value is SampleMode =>
  (SAMPLE_MODES as readonly string[]).includes(value)

/**
In `keys` mode the first slice is on middle C, which the A key plays at the
starting octave, and each slice after it on the next key up.
*/
export const KEYS_FIRST_NOTE = 60

/**
The longest a pitched note is kept, in seconds: about as long as the
piano's lowest note rings.
*/
const MAX_SECONDS = 10

/**
How a loaded set is levelled: its loudest slice peaks at `level`, about as
loud as the piano, and a quiet set is turned up by at most `maxGain`, so a
near-silent recording isn't turned into loud noise. The picker levels its
previews the same way, so a set sounds as loud there as once it's loaded.
*/
export const SET_LEVEL = { level: 0.5, maxGain: 16 } as const

const count = (number: number, word: string): string =>
  `${number} ${word}${number === 1 ? '' : 's'}`

/**
A sample set loaded and ready to play.
*/
export type SampleSource = {
  readonly name: string
  readonly kind: SliceKind
  readonly mode: SampleMode
  readonly instrument: SampledInstrument
  /**
  The lowest and highest keys it plays, of the piano's 88.
  */
  readonly lowest: number
  readonly highest: number
  /**
  Slices that couldn't be read. The rest still play.
  */
  readonly problems: readonly string[]
}

export type LoadSampleOptions = {
  /**
  The rate the mixer runs at.
  */
  readonly sampleRate: number
  /**
  Where sets are saved. Default: the folder every app shares.
  */
  readonly directory?: string
}

/**
Load the set `name` from the slices folder, to play in `mode` at the
mixer's rate. Its slices are turned up or down together so the loudest
plays about as loud as the piano. Throws with a short reason when it can't
be played: `not a slice set` for one that's gone, or why its slices can't
be read.
*/
export const loadSampleSource = (
  name: string,
  mode: SampleMode,
  { sampleRate, directory = slicesDirectory() }: LoadSampleOptions
): SampleSource => {
  if (!isSetName(name)) {
    throw new Error('not a slice set')
  }

  const set = loadSliceSet(path.join(directory, name), sampleRate)
  if (set.slices.length === 0) {
    throw new Error(set.problems[0] ?? 'it has no slices')
  }

  // A sample that isn't a number, as a broken float file can hold, is left
  // out of the level and made silent: one would make the whole set silent.
  // Throws `it is silent` for a set with no sound in it.
  const gain = setGain(peakOf(set.slices.map(({ sound }) => sound)), SET_LEVEL)
  const slices = set.slices.map((slice) => ({
    ...slice,
    sound: slice.sound.map((value) =>
      Number.isFinite(value) ? value * gain : 0
    ),
  }))
  return sourceOf(name, mode, { ...set, slices }, sampleRate)
}

/**
A set already read and levelled, made playable: only the instrument is made
here, which takes no time. What it is made from is kept for the note
threads.
*/
const sourceOf = (
  name: string,
  mode: SampleMode,
  set: LoadedSliceSet,
  sampleRate: number
): SampleSource => {
  const options = {
    sampleRate,
    mode,
    firstNote: KEYS_FIRST_NOTE,
    maxSeconds: MAX_SECONDS,
  }
  const instrument = new SampledInstrument(set.slices, options)
  // So its notes can be made on the note threads, ahead of being played.
  keepRecipe(instrument, { slices: set.slices, options })
  return {
    name,
    kind: set.kind,
    mode,
    instrument,
    lowest: Math.max(LOWEST_MIDI, instrument.lowest),
    highest: Math.min(HIGHEST_MIDI, instrument.highest),
    problems: set.problems,
  }
}

/**
What reads sets off the main thread: tSoundKit's audio worker.
*/
export type SetWorker = Pick<AudioWorker, 'run'>

/**
`loadSampleSource` with the reading and levelling done on `worker`, so the
keys and a loop that is playing never wait for it. Ends as a value: the
source, or why it can't be played, the same reasons `loadSampleSource`
throws with, or `cancelled` when `signal` aborts first.
*/
export const loadSampleSourceAsync = async (
  worker: SetWorker,
  name: string,
  mode: SampleMode,
  { sampleRate, directory = slicesDirectory() }: LoadSampleOptions,
  signal?: AbortSignal
): Promise<JobResult<SampleSource>> => {
  if (!isSetName(name)) {
    return { ok: false, reason: 'failed', error: 'not a slice set' }
  }

  const read = await worker.run(
    'loadSliceSet',
    { folder: path.join(directory, name), sampleRate, level: SET_LEVEL },
    signal === undefined ? {} : { signal }
  )
  if (!read.ok) {
    return read
  }

  if (read.value.slices.length === 0) {
    return {
      ok: false,
      reason: 'failed',
      error: read.value.problems[0] ?? 'it has no slices',
    }
  }

  return { ok: true, value: sourceOf(name, mode, read.value, sampleRate) }
}

/**
What a loaded set plays, for a line on screen: `pitched from C4, C1–C7` or
`2 slices on C4–C#4`.
*/
export const sourceText = (source: SampleSource): string => {
  const range = `${noteLabel(source.lowest)}–${noteLabel(source.highest)}`
  if (source.mode === 'keys') {
    const slices = source.highest - source.lowest + 1
    return slices === 1
      ? `1 slice on ${noteLabel(source.lowest)}`
      : `${count(slices, 'slice')} on ${range}`
  }

  const roots = source.instrument.roots.map((note) => noteLabel(note))
  return `pitched from ${roots.length > 3 ? `${roots.length} notes` : roots.join(' ')}, ${range}`
}

/**
What a set just picked plays, and how many of its slices couldn't be read.
*/
export const playedText = (source: SampleSource): string => {
  const unread = source.problems.length
  return unread === 0
    ? sourceText(source)
    : `${sourceText(source)}. ${count(unread, 'slice')} couldn't be read`
}

/**
A sample set a loop's notes were played on that can't be played now.
*/
export type MissingSet = {
  readonly name: string
  /**
  Why: `not a slice set` for one that's gone, or why its slices can't be
  read.
  */
  readonly reason: string
}

/**
Load every sample set the loop's `notes` were played on, so each plays as it
did, except one already `loaded`. A set that has gone, or can't be read, is
in `missing`, and its notes play on the piano.
*/
export const loadLoopSets = (
  notes: Iterable<{ readonly sound?: NoteSound }>,
  options: LoadSampleOptions & { readonly loaded?: SampleSource }
): { sets: SampleSource[]; missing: MissingSet[] } => {
  const sets: SampleSource[] = []
  const missing: MissingSet[] = []
  for (const { set, mode } of setsOf(notes)) {
    if (options.loaded?.name === set && options.loaded.mode === mode) {
      sets.push(options.loaded)
      continue
    }

    try {
      sets.push(loadSampleSource(set, mode, options))
    } catch (error) {
      // A set played in both modes is missing once.
      if (missing.every((each) => each.name !== set)) {
        missing.push({ name: set, reason: (error as Error).message })
      }
    }
  }

  return { sets, missing }
}

/**
What to say when sample sets a loop was played on can't be played: their
notes play on the piano.
*/
export const missingSetsText = (missing: readonly MissingSet[]): string => {
  const names = missing.map(({ name }) => `"${name}"`)
  const listed =
    names.length === 1
      ? `The sample set ${names[0]!}`
      : `The sample sets ${names.slice(0, -1).join(', ')} and ${names.at(-1)!}`
  const why = missing.every(({ reason }) => reason === 'not a slice set')
    ? names.length === 1
      ? "isn't there any more"
      : "aren't there any more"
    : "can't be played"
  return `${listed} in the loop ${why}, so the piano plays ${names.length === 1 ? 'its' : 'their'} notes`
}

import { readFile, stat } from 'node:fs/promises'
import path from 'node:path'
import { fadeEdges } from '@gfargo/tsoundkit/dsp'
import { SampledInstrument } from '@gfargo/tsoundkit/instrument'
import {
  listSliceSets,
  loadSliceSet,
  readSliceManifest,
  slicesDirectory,
  type SliceKind,
} from '@gfargo/tsoundkit/slices'
import { decodeWav, resample } from '@gfargo/tsoundkit/wav'
import { HIGHEST_MIDI, LOWEST_MIDI, noteLabel } from '../notes.js'
import { setsOf, type NoteSound } from './note-sound.js'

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
How loud a set's loudest slice plays: about as loud as the piano.
*/
const PEAK = 0.5

/**
The most a quiet set is turned up, so a near-silent recording isn't
turned into loud noise.
*/
const MAX_GAIN = 16

/**
A set's name as the settings file and --slices hold it: a plain folder name
in the slices folder, never a path.
*/
export const isSetName = (name: string): boolean =>
  name.trim() !== '' &&
  name !== '.' &&
  name !== '..' &&
  name.length <= 255 &&
  !name.includes('/') &&
  !name.includes('\\') &&
  !name.includes('\0')

/**
A saved set as the picker lists it.
*/
export type SampleSetInfo = {
  /**
  The set's folder name, which is what the settings file keeps.
  */
  readonly name: string
  readonly kind: SliceKind
  readonly slices: number
  /**
  The notes its slices sound at, lowest first, where they're known.
  */
  readonly roots: readonly number[]
}

/**
The saved sets in `directory`: sets made to play as notes first, then
hits, each newest first.
*/
export const listSampleSets = (
  directory: string = slicesDirectory()
): SampleSetInfo[] =>
  listSliceSets(directory)
    .map((entry) => {
      let roots: number[] = []
      try {
        const notes = readSliceManifest(entry.folder)
          .slices.map((slice) => slice.note)
          .filter((note) => note !== undefined)
        roots = [...new Set(notes)].toSorted((a, b) => a - b)
      } catch {
        // Listed a moment ago and gone since: show it without notes.
      }

      return { name: entry.name, kind: entry.kind, slices: entry.slices, roots }
    })
    .toSorted(
      (a, b) =>
        Number(b.kind === 'instrument') - Number(a.kind === 'instrument')
    )

const count = (number: number, word: string): string =>
  `${number} ${word}${number === 1 ? '' : 's'}`

/**
A set as the picker describes it: its kind, its slices and its notes.
*/
export const setText = (set: SampleSetInfo): string => {
  const roots =
    set.roots.length === 0
      ? ''
      : set.roots.length === 1
        ? `, at ${noteLabel(set.roots[0]!)}`
        : `, ${noteLabel(set.roots[0]!)}–${noteLabel(set.roots.at(-1)!)}`
  return `${set.kind}, ${count(set.slices, 'slice')}${roots}`
}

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
  // out: one would make the whole set silent.
  let peak = 0
  for (const { sound } of set.slices) {
    for (const value of sound) {
      if (Number.isFinite(value)) {
        peak = Math.max(peak, Math.abs(value))
      }
    }
  }

  if (peak === 0) {
    throw new Error('it is silent')
  }

  const gain = Math.min(MAX_GAIN, PEAK / peak)
  const slices = set.slices.map((slice) => ({
    ...slice,
    sound: slice.sound.map((value) =>
      Number.isFinite(value) ? value * gain : 0
    ),
  }))
  const instrument = new SampledInstrument(slices, {
    sampleRate,
    mode,
    firstNote: KEYS_FIRST_NOTE,
    maxSeconds: MAX_SECONDS,
  })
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
The longest a set's preview in the picker plays, in seconds, and how long
it fades out over at the end, so a long slice doesn't drone.
*/
export const PREVIEW_SECONDS = 2
const PREVIEW_FADE = 0.15

/**
A slice file bigger than this isn't previewed: about a minute of stereo
24-bit audio, far past what's heard of it.
*/
const PREVIEW_MAX_BYTES = 16 * 1024 * 1024

/**
What the picker plays as the highlight moves to the set `name`: its first
slice as it is, at its own note, at most `PREVIEW_SECONDS` long and turned
up or down as a set is, to about as loud as the piano. Read without holding
up the keys; rejects with a short reason when it can't be played.
*/
export const loadPreview = async (
  name: string,
  { sampleRate, directory = slicesDirectory() }: LoadSampleOptions
): Promise<Float32Array> => {
  if (!isSetName(name)) {
    throw new Error('not a slice set')
  }

  const folder = path.join(directory, name)
  const first = readSliceManifest(folder).slices[0]
  if (first === undefined) {
    throw new Error('it has no slices')
  }

  const file = path.join(folder, first.file)
  const { size } = await stat(file)
  if (size > PREVIEW_MAX_BYTES) {
    throw new Error('too big')
  }

  const wav = decodeWav(await readFile(file))
  const kept = wav.data.slice(0, Math.round(PREVIEW_SECONDS * wav.sampleRate))
  const cut = kept.length < wav.data.length
  const sound = resample(kept, wav.sampleRate, sampleRate)
  let peak = 0
  for (const value of sound) {
    if (Number.isFinite(value)) {
      peak = Math.max(peak, Math.abs(value))
    }
  }

  if (peak === 0) {
    throw new Error('it is silent')
  }

  const gain = Math.min(MAX_GAIN, PEAK / peak)
  for (const [index, value] of sound.entries()) {
    sound[index] = Number.isFinite(value) ? value * gain : 0
  }

  return fadeEdges(sound, sampleRate, 0.0005, cut ? PREVIEW_FADE : 0.005)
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

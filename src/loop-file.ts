import fs from 'node:fs'
import path from 'node:path'
import { configDirectory } from '@gfargo/tsoundkit/settings'
import { isSetName } from '@gfargo/tsoundkit/sample-sets'
import type { NoteSound } from './audio/note-sound.js'
import { isSampleMode } from './audio/sample-sets.js'
import { isSound } from './audio/sounds.js'
import {
  BAR_TICKS,
  MAX_TEMPO,
  MIN_TEMPO,
  PPQ,
  QUANTIZE_STEPS,
  type Quantize,
} from './looper.js'
import { HIGHEST_MIDI, LOWEST_MIDI } from './notes.js'

/**
The loop kept between sessions: saved in the config folder as you go and
when quitting, and offered again at the next start.
*/

/**
The file's name in tPiano's config folder.
*/
export const LOOP_FILE = 'loop.json'

/**
The file's format, so a later tPiano can read an older file. Version 2
keeps each note's sound; a version 1 note has none and plays on whichever
sound the keys play. An older tPiano says a version 2 file is from a newer
one and keeps it aside, rather than opening it on one sound and saving it
back without the rest.
*/
export const VERSION = 2

/**
The most bars a kept loop can have: far more than anyone records, but a
limit, so a broken file can't ask for a huge loop.
*/
const MAX_BARS = 1024

/**
One kept note: where it starts in the loop and for how long, in ticks, and
the sound it was played on, if it was kept with one.
*/
export type KeptNote = {
  midi: number
  tick: number
  length: number
  velocity: number
  sound?: NoteSound
}

/**
A note's sound as the file holds it: the sound's name, and for a sample set
its name and how the keys played it.
*/
const soundFields = (sound: NoteSound | undefined) => {
  if (sound === undefined) {
    return {}
  }

  return sound.name === 'sampled'
    ? { sound: sound.name, set: sound.set, mode: sound.mode }
    : { sound: sound.name }
}

/**
A note's sound read from the file: none for a note kept without one. Throws
for one tPiano can't play.
*/
const readSound = (note: Record<string, unknown>): NoteSound | undefined => {
  const { sound, set, mode } = note
  if (sound === undefined) {
    return undefined
  }

  if (typeof sound !== 'string' || !isSound(sound)) {
    throw new Error("a note's sound isn't one tPiano plays")
  }

  if (sound !== 'sampled') {
    return { name: sound }
  }

  if (
    typeof set !== 'string' ||
    typeof mode !== 'string' ||
    !isSetName(set) ||
    !isSampleMode(mode)
  ) {
    throw new Error("a sampled note doesn't say which set it plays")
  }

  return { name: sound, set, mode }
}

/**
A loop as it's kept: its notes in layers, oldest first, and the tempo, grid
and click it was played with.
*/
export type KeptLoop = {
  tempo: number
  quantize: Quantize
  click: boolean
  /**
  The loop's length in ticks: a whole number of bars.
  */
  loopTicks: number
  layers: KeptNote[][]
}

/**
Where the loop is kept: tPiano's config folder, as the settings file.
*/
export const loopPath = (
  app: string,
  options?: Parameters<typeof configDirectory>[1]
): string => path.join(configDirectory(app, options), LOOP_FILE)

/**
How many notes a kept loop has.
*/
export const noteCount = (loop: KeptLoop): number =>
  loop.layers.reduce((count, layer) => count + layer.length, 0)

/**
The loop as the file's text.
*/
export const serializeLoop = (loop: KeptLoop): string =>
  `${JSON.stringify(
    {
      version: VERSION,
      ticksPerQuarter: PPQ,
      tempo: loop.tempo,
      quantize: loop.quantize,
      click: loop.click,
      bars: loop.loopTicks / BAR_TICKS,
      layers: loop.layers.map((layer) =>
        layer.map(({ midi, tick, length, velocity, sound }) => ({
          midi,
          tick,
          length,
          velocity,
          ...soundFields(sound),
        }))
      ),
    },
    undefined,
    2
  )}\n`

const isWhole = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' &&
  Number.isSafeInteger(value) &&
  value >= min &&
  value <= max

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/**
Read a kept loop from the file's text. Throws an error that says what's
wrong with it.
*/
export const parseLoop = (text: string): KeptLoop => {
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    throw new Error("it isn't JSON")
  }

  if (!isRecord(data)) {
    throw new Error("it isn't a loop")
  }

  const { version } = data
  if (version === undefined) {
    throw new Error('it has no version')
  }

  if (!isWhole(version, 1, Number.MAX_SAFE_INTEGER)) {
    throw new Error("its version isn't a whole number from 1 up")
  }

  if (version > VERSION) {
    throw new Error('it was saved by a newer tPiano')
  }

  const scale = data['ticksPerQuarter'] ?? PPQ
  if (scale !== PPQ) {
    throw new Error(`its notes aren't on a grid of ${PPQ} to the beat`)
  }

  const { tempo, quantize, click, bars, layers } = data
  if (!isWhole(tempo, MIN_TEMPO, MAX_TEMPO)) {
    throw new Error(
      `its tempo isn't a whole number from ${MIN_TEMPO} to ${MAX_TEMPO}`
    )
  }

  if (
    typeof quantize !== 'string' ||
    !(QUANTIZE_STEPS as readonly string[]).includes(quantize)
  ) {
    throw new Error(`its grid isn't one of ${QUANTIZE_STEPS.join(', ')}`)
  }

  if (typeof click !== 'boolean') {
    throw new TypeError("its click isn't true or false")
  }

  if (!isWhole(bars, 1, MAX_BARS)) {
    throw new Error(
      `its length isn't a whole number of bars from 1 to ${MAX_BARS}`
    )
  }

  if (!Array.isArray(layers)) {
    throw new TypeError('it has no layers of notes')
  }

  const loopTicks = bars * BAR_TICKS

  const kept: KeptNote[][] = layers.map((layer: unknown) => {
    if (!Array.isArray(layer)) {
      throw new TypeError("a layer isn't a list of notes")
    }

    return layer.map((note: unknown) => {
      if (
        !isRecord(note) ||
        !isWhole(note['midi'], LOWEST_MIDI, HIGHEST_MIDI) ||
        !isWhole(note['tick'], 0, loopTicks - 1) ||
        !isWhole(note['length'], 1, loopTicks) ||
        !isWhole(note['velocity'], 1, 127)
      ) {
        throw new Error('a note is out of range')
      }

      const sound = readSound(note)
      return {
        midi: note['midi'],
        tick: note['tick'],
        length: note['length'],
        velocity: note['velocity'],
        ...(sound && { sound }),
      }
    })
  })
  return {
    tempo,
    quantize: quantize as Quantize,
    click,
    loopTicks,
    layers: kept.filter((layer) => layer.length > 0),
  }
}

/**
What reading the kept loop found: the loop, or why it couldn't be used.
Both are missing when nothing was kept.
*/
export type ReadLoop = {
  loop?: KeptLoop
  /**
  What the file and its text were, for the autosaver to start from.
  */
  text?: string
  problem?: string
  /**
  The file is there but isn't a loop tPiano can open: copy it to
  `backupPath(file)` before writing over it.
  */
  broken?: boolean
}

/**
Where a file that isn't a loop is copied before a new loop replaces it.
*/
export const backupPath = (file: string): string => `${file}.bak`

/**
What happens to a file that isn't a loop.
*/
const keptAside = (file: string): string =>
  `. It's copied to ${path.basename(backupPath(file))} before a new loop is kept`

/**
Read the kept loop. A missing file, or one without notes, is no loop and no
problem.
*/
export const readLoop = (file: string): ReadLoop => {
  let text: string
  try {
    text = fs.readFileSync(file, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return {}
    }

    return {
      problem: `Couldn't read the last loop (${file}): ${(error as Error).message}`,
      broken: true,
    }
  }

  try {
    const loop = parseLoop(text)
    return noteCount(loop) === 0 ? { text } : { loop, text }
  } catch (error) {
    return {
      problem: `Couldn't open the last loop (${file}): ${(error as Error).message}${keptAside(file)}`,
      broken: true,
    }
  }
}

/**
A kept loop in a few words: "2 bars, 14 notes at 96 bpm".
*/
export const describeLoop = (loop: KeptLoop): string => {
  const bars = loop.loopTicks / BAR_TICKS
  const notes = noteCount(loop)
  return `${bars} ${bars === 1 ? 'bar' : 'bars'}, ${notes} ${notes === 1 ? 'note' : 'notes'} at ${loop.tempo} bpm`
}

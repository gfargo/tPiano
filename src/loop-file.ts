import { isSetName } from '@gfargo/tsoundkit/sample-sets'
import {
  parseLoop as parseKitLoop,
  readLoop as readKitLoop,
  serializeLoop as serializeKitLoop,
  type KeptLoop as KitKeptLoop,
  type KeptNote as KitKeptNote,
  type LoopFormat,
  type ReadLoop as KitReadLoop,
} from '@gfargo/tsoundkit/loop-file'
import type { NoteSound } from './audio/note-sound.js'
import { isSampleMode } from './audio/sample-sets.js'
import { isSound } from './audio/sounds.js'
import { HIGHEST_MIDI, LOWEST_MIDI } from './notes.js'

/**
The loop kept between sessions, in tSoundKit's loop file: saved in the
config folder as you go and when quitting, and offered again at the next
start. tPiano's files are version 3: each note keeps its sound (version 2)
and the loop its beats to a bar (version 3). A version 1 note has none and
plays on whichever sound the keys play, and an older file's loop is in 4/4.
A newer file is from a newer tPiano and is kept aside, rather than opened
on one sound or in 4/4 and saved back without the rest.
*/

export {
  barCount,
  barsText,
  describeLoop,
  LOOP_FILE,
  loopPath,
  noteCount,
  VERSION,
} from '@gfargo/tsoundkit/loop-file'

export type KeptNote = KitKeptNote<NoteSound>
export type KeptLoop = KitKeptLoop<NoteSound>
export type ReadLoop = KitReadLoop<NoteSound>

/**
A note's sound read from the file: none for a note kept without one. Throws
for one tPiano can't play.
*/
const readSound = ({
  sound,
  set,
  mode,
}: Readonly<Record<string, unknown>>): NoteSound | undefined => {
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
What tPiano keeps in its loop file: the beats to a bar, each note's sound
(its name, and for a sample set its name and how the keys played it), notes
on the piano's keys, and a file that isn't a loop kept aside as a
`loop.broken-…` copy.
*/
export const TPIANO_LOOPS: LoopFormat<NoteSound> = {
  app: 'tPiano',
  meter: true,
  midi: { lowest: LOWEST_MIDI, highest: HIGHEST_MIDI },
  brokenCopies: true,
  sound: {
    write: (sound) =>
      sound.name === 'sampled'
        ? { sound: sound.name, set: sound.set, mode: sound.mode }
        : { sound: sound.name },
    read: readSound,
  },
}

/**
The loop as the file's text.
*/
export const serializeLoop = (loop: KeptLoop): string =>
  serializeKitLoop(loop, TPIANO_LOOPS)

/**
Read a kept loop from the file's text. Throws an error that says what's
wrong with it.
*/
export const parseLoop = (text: string): KeptLoop =>
  parseKitLoop(text, TPIANO_LOOPS)

/**
Read the kept loop. A missing file, or one without notes, is no loop and no
problem.
*/
export const readLoop = (file: string): ReadLoop =>
  readKitLoop(file, TPIANO_LOOPS)

import fs from 'node:fs'
import {
  DRUM_CHANNEL,
  encodeMidi,
  writeNewFile as writeFile,
  type MidiTrack,
} from '@gfargo/tsoundkit/midi'
import {
  soundKey,
  soundProgram,
  soundsOf,
  type NoteSound,
} from './audio/note-sound.js'
import { BEATS_PER_BAR, PPQ, type LoopNote } from './looper.js'

/**
Write a file that doesn't exist yet in `directory`: `name.ext`, or
`name-2.ext` and so on when it does. The folder is made first if it isn't
there yet, so a new export folder doesn't lose what was played. Returns the
path it wrote.
*/
export const writeNewFile = (
  directory: string,
  name: string,
  extension: string,
  bytes: Uint8Array
): string => {
  fs.mkdirSync(directory, { recursive: true })
  return writeFile(directory, name, extension, bytes)
}

const PIANO: NoteSound = { name: 'piano' }

/**
One pass of the loop as a type-0 Standard MIDI File, like a take: the
tempo, the loop's time (4/4 unless it has another number of beats to a
bar), and an end exactly one loop long so a DAW can loop it. Each
sound the loop was played on has its own channel, set to its General MIDI
program, from channel 1 in the order the sounds were first played, skipping
channel 10 for drums, as takes do. Each sample set has a channel of its own
too, so a DAW can tell them apart, though a MIDI file can't carry samples
and the piano's program stands in for them. A note without a sound of its
own, from a loop kept before notes kept theirs, is on `selected`: the sound
the keys play, or the piano. Notes that ring past the end are cut there, and
each keeps how hard it was struck as its velocity. tSoundKit writes it, the
same way tDrums and tBand write theirs.
*/
export const loopToMidi = (
  notes: readonly LoopNote[],
  loopTicks: number,
  tempo: number,
  {
    selected,
    beatsPerBar = BEATS_PER_BAR,
  }: { selected?: NoteSound; beatsPerBar?: number } = {}
): Uint8Array => {
  const keys = selected ?? PIANO
  const played = soundsOf(notes, keys)
  const tracks = (played.length === 0 ? [keys] : played).map(
    (sound, index): MidiTrack => ({
      channel: channelFor(index),
      program: soundProgram(sound),
      notes: notes
        .filter((note) => soundKey(note.sound ?? keys) === soundKey(sound))
        .map((note) => ({
          // A note recorded in the loop's last moment stays in this pass.
          tick: Math.min(Math.round(note.tick), loopTicks - 1),
          note: note.midi,
          velocity: note.velocity,
          duration: note.length,
        })),
    })
  )
  return encodeMidi(tracks, {
    tempo,
    ticksPerBeat: PPQ,
    name: 'tPiano',
    end: loopTicks,
    format: 0,
    timeSignature: [beatsPerBar, 4],
  })
}

/**
The channel of the sound played `index`th, from 0: channel 10 is for drums,
and past the last channel the sounds share it.
*/
const channelFor = (index: number): number =>
  Math.min(index < DRUM_CHANNEL ? index : index + 1, 15)

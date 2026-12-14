import fs from 'node:fs'
import { encodeMidi, writeNewFile as writeFile } from '@gfargo/tsoundkit/midi'
import { PPQ, type LoopNote } from './looper.js'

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

/**
One pass of the loop as a type-0 Standard MIDI File: a piano on channel 1,
the tempo, 4/4 time, and an end exactly one loop long so a DAW can loop it.
Notes that ring past the end are cut there, and each keeps how hard it was
struck as its velocity. `program` is the General MIDI sound it's set to:
the piano unless another sound was playing. tSoundKit writes it, the same
way tDrums and tBand write theirs.
*/
export const loopToMidi = (
  notes: readonly LoopNote[],
  loopTicks: number,
  tempo: number,
  // Acoustic Grand Piano.
  program = 0
): Uint8Array =>
  encodeMidi(
    [
      {
        channel: 0,
        program,
        notes: notes.map((note) => ({
          // A note recorded in the loop's last moment stays in this pass.
          tick: Math.min(Math.round(note.tick), loopTicks - 1),
          note: note.midi,
          velocity: note.velocity,
          duration: note.length,
        })),
      },
    ],
    { tempo, ticksPerBeat: PPQ, name: 'tPiano', end: loopTicks }
  )

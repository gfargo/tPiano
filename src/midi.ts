import { encodeMidi } from '@gfargo/tsoundkit/midi'
import { PPQ, type LoopNote } from './looper.js'

export { writeNewFile } from '@gfargo/tsoundkit/midi'

/**
Velocity for every note: the keyboard can't tell how hard a key was hit.
*/
const VELOCITY = 96

/**
One pass of the loop as a type-0 Standard MIDI File: a piano on channel 1,
the tempo, 4/4 time, and an end exactly one loop long so a DAW can loop it.
Notes that ring past the end are cut there. tSoundKit writes it, the same
way tDrums and tBand write theirs.
*/
export const loopToMidi = (
  notes: readonly LoopNote[],
  loopTicks: number,
  tempo: number
): Uint8Array =>
  encodeMidi(
    [
      {
        channel: 0,
        // Acoustic Grand Piano.
        program: 0,
        notes: notes.map((note) => ({
          // A note recorded in the loop's last moment stays in this pass.
          tick: Math.min(Math.round(note.tick), loopTicks - 1),
          note: note.midi,
          velocity: VELOCITY,
          duration: note.length,
        })),
      },
    ],
    { tempo, ticksPerBeat: PPQ, name: 'tPiano', end: loopTicks }
  )

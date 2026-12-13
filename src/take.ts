import {
  DRUM_CHANNEL,
  encodeMidi,
  type MidiTrack,
} from '@gfargo/tsoundkit/midi'

/**
Ticks per beat in a take's MIDI file: at 120 bpm a tick is about a
millisecond, so a take keeps its timing as played.
*/
export const TAKE_TICKS_PER_BEAT = 480

/**
The tempo a take's file is written at when there is no loop tempo to use.
*/
export const TAKE_TEMPO = 120

export type TakeNote = {
  midi: number
  /**
  How hard it was struck, as MIDI velocity.
  */
  velocity: number
  /**
  When it started, in milliseconds from the take's first note.
  */
  start: number
  /**
  How long it sounded, in milliseconds: while its key was held, or the pedal
  kept it ringing, or until it died away.
  */
  length: number
  /**
  The General MIDI program of the sound it was played on, when known.
  */
  program?: number
}

/**
A free performance being recorded: every note from the first one played
until the take is stopped, with no tempo or bars, as it was played. Notes
last as long as they sounded, so the pedal is kept in their lengths.
*/
export class Take {
  private readonly notes: TakeNote[] = []
  // Notes sounding now, by key, with when they started.
  private readonly sounding = new Map<
    number,
    { velocity: number; start: number; program?: number }
  >()

  private firstNote: number | undefined

  constructor(private readonly now: () => number = () => performance.now()) {}

  /**
  Whether the first note has been played yet.
  */
  get started(): boolean {
    return this.firstNote !== undefined
  }

  /**
  A note was struck, on the sound with General MIDI `program` if given.
  Striking a sounding note again ends it first.
  */
  noteOn(midi: number, velocity: number, program?: number): void {
    const time = this.now()
    this.firstNote ??= time
    this.noteOff(midi)
    this.sounding.set(midi, {
      velocity,
      start: time - this.firstNote,
      ...(program !== undefined && { program }),
    })
  }

  /**
  A note stopped sounding.
  */
  noteOff(midi: number): void {
    const note = this.sounding.get(midi)
    if (!note || this.firstNote === undefined) {
      return
    }

    this.sounding.delete(midi)
    this.notes.push({
      midi,
      velocity: note.velocity,
      start: note.start,
      length: Math.max(0, this.now() - this.firstNote - note.start),
      ...(note.program !== undefined && { program: note.program }),
    })
  }

  /**
  Stop the take: notes still sounding end now. Returns every note, in the
  order they started.
  */
  finish(): TakeNote[] {
    for (const midi of this.sounding.keys()) {
      this.noteOff(midi)
    }

    return this.notes.toSorted((a, b) =>
      a.start === b.start ? a.midi - b.midi : a.start - b.start
    )
  }
}

/**
A take as a type-0 Standard MIDI File: each note at the moment it was played
and for as long as it sounded, with how hard it was struck as its velocity.
Each sound played has its own channel, set to its General MIDI program,
from channel 1 in the order the sounds were first played, so a take that
moves from the piano to the organ plays back on both. A note with no program
of its own is on `program`: the piano unless another sound was playing. The
file needs a tempo; it only changes where a sequencer draws the bars, never
when the notes play.
*/
export const takeToMidi = (
  notes: readonly TakeNote[],
  tempo = TAKE_TEMPO,
  // Acoustic Grand Piano.
  program = 0
): Uint8Array => {
  const ticksPerMillisecond = (tempo * TAKE_TICKS_PER_BEAT) / 60_000
  const ticks = (milliseconds: number) =>
    Math.round(milliseconds * ticksPerMillisecond)
  const soundOf = (note: TakeNote) => note.program ?? program
  // The sounds in the order they were first played.
  const programs = [...new Set(notes.map((note) => soundOf(note)))]
  const tracks = (programs.length === 0 ? [program] : programs).map(
    (sound, index): MidiTrack => ({
      // Channel 10 is for drums.
      channel: index < DRUM_CHANNEL ? index : index + 1,
      program: sound,
      notes: notes
        .filter((note) => soundOf(note) === sound)
        .map((note) => ({
          tick: ticks(note.start),
          note: note.midi,
          velocity: note.velocity,
          duration: Math.max(1, ticks(note.length)),
        })),
    })
  )
  return encodeMidi(tracks, {
    tempo,
    ticksPerBeat: TAKE_TICKS_PER_BEAT,
    name: 'tPiano',
    format: 0,
  })
}

import { playKey } from '@gfargo/tsoundkit/scales'
import { NOTE_NAMES } from '@gfargo/tsoundkit/instrument'
import { noteKeys } from './layout.js'

export type NoteName = (typeof NOTE_NAMES)[number]

/**
A0, the lowest key on an 88-key piano.
*/
export const LOWEST_MIDI = 21
/**
C8, the highest key on an 88-key piano.
*/
export const HIGHEST_MIDI = 108

export const MIN_OCTAVE = 0
export const MAX_OCTAVE = 7

export const midiFor = (name: NoteName, octave: number): number =>
  12 * (octave + 1) + NOTE_NAMES.indexOf(name)

export const noteName = (midi: number): NoteName => NOTE_NAMES[midi % 12]!

export const octaveOf = (midi: number): number => Math.floor(midi / 12) - 1

export const noteLabel = (midi: number): string =>
  `${noteName(midi)}${octaveOf(midi)}`

export const isBlackKey = (midi: number): boolean =>
  noteName(midi).endsWith('#')

export const isInRange = (midi: number): boolean =>
  midi >= LOWEST_MIDI && midi <= HIGHEST_MIDI

/**
Equal temperament, A4 = 440 Hz.
*/
export const frequency = (midi: number): number => 440 * 2 ** ((midi - 69) / 12)

export const sampleFileName = (midi: number): string =>
  `${noteName(midi).replace('#', 'sharp')}${octaveOf(midi)}.wav`

/**
The note a computer key plays in the given octave in the keyboard layout,
if it plays one.
*/
export const midiForKey = (
  key: string,
  baseOctave: number
): number | undefined => {
  const offset = noteKeys()[key]
  return offset === undefined ? undefined : midiFor('C', baseOctave) + offset
}

/**
The computer key that plays a note in the given octave in the keyboard
layout, if any.
*/
export const keyForMidi = (
  midi: number,
  baseOctave: number
): string | undefined => {
  const offset = midi - midiFor('C', baseOctave)
  return Object.entries(noteKeys()).find(([, o]) => o === offset)?.[0]
}

/**
The note a key plays: its own, or in a key the nearest one in the scale that
the piano has.
*/
export const noteInKey = (midi: number): number => {
  const fitted = playKey.fit(midi)
  return isInRange(fitted) ? fitted : midi
}

export const clampOctave = (octave: number): number =>
  Math.min(MAX_OCTAVE, Math.max(MIN_OCTAVE, octave))

/**
How hard a plain key strikes its note, as MIDI velocity: a little softer
than one level for every note was, so Shift has room above it.
*/
export const PLAIN_VELOCITY = 80

/**
How hard a key held with Shift strikes its note: an accent.
*/
export const ACCENT_VELOCITY = 120

export type Velocities = {
  velocity: number
  accentVelocity: number
}

export const DEFAULT_VELOCITIES: Velocities = {
  velocity: PLAIN_VELOCITY,
  accentVelocity: ACCENT_VELOCITY,
}

export const velocityFor = (
  accent: boolean,
  { velocity, accentVelocity }: Velocities = DEFAULT_VELOCITIES
): number => (accent ? accentVelocity : velocity)

/**
Whether a note was struck harder than a plain key strikes.
*/
export const isAccent = (
  velocity: number,
  plain: number = PLAIN_VELOCITY
): boolean => velocity > plain

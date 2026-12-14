export const NOTE_NAMES = [
  'C',
  'C#',
  'D',
  'D#',
  'E',
  'F',
  'F#',
  'G',
  'G#',
  'A',
  'A#',
  'B',
] as const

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

/**
 Computer keyboard layout, as semitone offsets from the C of the current
 octave. Same layout Ableton and most DAWs use: the home row plays the white
 keys and the row above it plays the black keys.
 */
export const KEY_OFFSETS: Readonly<Record<string, number>> = {
  a: 0,
  w: 1,
  s: 2,
  e: 3,
  d: 4,
  f: 5,
  t: 6,
  g: 7,
  y: 8,
  h: 9,
  u: 10,
  j: 11,
  k: 12,
  o: 13,
  l: 14,
  p: 15,
  ';': 16,
  "'": 17,
}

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
The note a computer key plays in the given octave, if it plays one.
*/
export const midiForKey = (
  key: string,
  baseOctave: number
): number | undefined => {
  const offset = KEY_OFFSETS[key]
  return offset === undefined ? undefined : midiFor('C', baseOctave) + offset
}

/**
The computer key that plays a note in the given octave, if any.
*/
export const keyForMidi = (
  midi: number,
  baseOctave: number
): string | undefined => {
  const offset = midi - midiFor('C', baseOctave)
  return Object.entries(KEY_OFFSETS).find(([, o]) => o === offset)?.[0]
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

import type { Key } from 'ink'
import type { SharedAction } from '@gfargo/tsoundkit/keymap'
import { keyAt } from './layout.js'

/*
How a key press is read before it acts: the pedal, Shift and Caps Lock, the
octave keys, the keys that act once a press, and which keys act behind the
help or as they repeat.
*/

/**
The sustain pedal's key: plain N, or the key in its place on another
keyboard layout. Shift+N does nothing.
*/
export const pedalKey = (): string => keyAt('n')!

/**
The keys that move the octave, by how far, by their places: Z and X, and
[ and ] as in tBand. Shift does the same.
*/
const OCTAVE_STEPS: Readonly<Record<string, 1 | -1>> = {
  z: -1,
  x: 1,
  '[': -1,
  ']': 1,
}

/**
How far a key in a place moves the octave, if it moves it.
*/
export const octaveStep = (place: string | undefined): 1 | -1 | undefined =>
  place === undefined ? undefined : OCTAVE_STEPS[place]

/**
The letters that act once a press, by their places. ` opens the sample
sets, as a shared key, and acts once a press too.
*/
const ONE_PRESS_KEYS: ReadonlySet<string> = new Set(['r', 'c', 'v'])

/**
The key a press acts on once, by the name `onePress` knows it by, if it's
one of them.
*/
export const onePressKey = (
  action: SharedAction | undefined,
  place: string | undefined
): string | undefined =>
  action === 'sampleSets'
    ? '`'
    : place !== undefined && ONE_PRESS_KEYS.has(place)
      ? place
      : undefined

/**
Whether Shift was held for a letter. Caps Lock makes capitals without Shift:
those count as plain.
*/
export const isShifted = (shift: boolean, key: Key): boolean =>
  key.capsLock ? key.shift : shift

/**
Whether a key works the pedal: plain N. N coming up always counts, even with
Shift pressed since, or the pedal would stay down.
*/
export const worksPedal = (char: string, key: Key, shifted: boolean): boolean =>
  char === pedalKey() &&
  (key.eventType === 'release' || (!shifted && !key.ctrl && !key.meta))

/**
Whether a key acts while the help is open: the keys that close it, Ctrl keys
such as suspend, and releases, so a note held as it opened still ends.
*/
export const actsBehindHelp = (
  action: SharedAction | undefined,
  key: Key
): boolean =>
  action === 'help' ||
  action === 'silence' ||
  key.ctrl ||
  key.eventType === 'release'

/**
Keys other than notes and the pedal act when pressed. Backspace also acts as
it repeats, and so does Ctrl+Y, which brings back what it took.
*/
export const actsNow = (action: SharedAction | undefined, key: Key): boolean =>
  key.eventType !== 'release' &&
  (key.eventType !== 'repeat' ||
    action === 'takeBackNote' ||
    action === 'bringBack')

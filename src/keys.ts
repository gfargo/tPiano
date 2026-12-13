import {
  formatBinding,
  keyMap,
  type ActionKeys,
  type KeyMap,
  type SharedAction,
} from '@gfargo/tsoundkit/keymap'
import type { Quantize } from '@gfargo/tsoundkit/quantize'
import { KEY_OFFSETS } from './notes.js'

/**
The keys tPiano shares with tDrums and tBand, from tSoundKit's key map.
Space is tPiano's sustain pedal, so the loop plays and stops on Tab. `?`
also opens the help unshifted, as `/`, the way it always has here.
*/
export const KEYS: Partial<KeyMap> = keyMap({
  playStop: { keys: [{ name: 'tab' }] },
  help: {
    keys: [
      { char: '/', shift: true },
      { char: '/', shift: false },
    ],
  },
})

/**
The shared actions that work the loop.
*/
export const LOOP_ACTIONS: ReadonlySet<SharedAction> = new Set([
  'record',
  'playStop',
  'takeBackNote',
  'takeBackLayer',
  'clear',
  'tempoDown',
  'tempoUp',
  'tapTempo',
  'click',
  'quantize',
  'exportMidi',
])

/**
The keys only tPiano has, which must stay clear of the shared ones.
*/
export const APP_KEYS: Record<string, ActionKeys> = {
  notes: {
    keys: Object.keys(KEY_OFFSETS).map((char) => ({ char, shift: false })),
    label: 'Play notes',
  },
  accent: {
    keys: Object.keys(KEY_OFFSETS).map((char) => ({ char, shift: true })),
    label: 'Play a note louder',
  },
  pedal: { keys: [{ name: 'space' }], label: 'Sustain pedal' },
  octave: {
    keys: [{ char: 'z' }, { char: 'x' }, { name: 'down' }, { name: 'up' }],
    label: 'Octave down / up',
  },
  octaves: {
    keys: [{ name: 'left' }, { name: 'right' }],
    label: 'Show fewer / more octaves',
  },
  mute: { keys: [{ char: 'm' }], label: 'Mute' },
  roll: { keys: [{ char: 'r' }], label: 'Piano roll layout' },
  take: { keys: [{ char: 'c' }], label: 'Record a take as MIDI' },
  sound: { keys: [{ char: 'v' }], label: 'Next sound' },
}

/**
A row of the help screen: tPiano's own keys as written, or shared actions
named by their first key, in groups split by two spaces.
*/
export type HelpRow = {
  keys: string | ReadonlyArray<readonly SharedAction[]>
  /**
  Shared actions the row's text covers without naming their keys.
  */
  also?: readonly SharedAction[]
  text: string
}

/**
The help's words for the snap key. With the loop's grid they become
"snap (now 1/16)".
*/
const SNAP_TEXT = 'snap to a grid'

export const HELP_ROWS: readonly HelpRow[] = [
  { keys: "A S D F G H J K L ; '", text: 'play notes (Shift: louder)' },
  { keys: 'W E T Y U O P', text: 'play the sharps' },
  { keys: 'Space', text: 'sustain pedal' },
  { keys: 'Z X  or  ↓ ↑', text: 'octave down / up' },
  { keys: '← →', text: 'show fewer / more octaves' },
  { keys: [['record']], text: 'loop: record, close the loop, overdub' },
  {
    keys: [['playStop']],
    text: 'loop: play / stop (stopping the first take keeps it)',
  },
  {
    keys: [['takeBackNote']],
    also: ['takeBackLayer'],
    text: 'loop: take back the last note (Delete: the last layer)',
  },
  { keys: [['clear']], text: 'loop: clear (press twice)' },
  {
    keys: [['tempoDown', 'tempoUp'], ['tapTempo']],
    text: 'loop tempo (Shift: ±5), or tap it on 0',
  },
  {
    keys: [['click'], ['quantize'], ['exportMidi']],
    text: `loop click on / off, ${SNAP_TEXT}, save as MIDI`,
  },
  {
    keys: 'M  R  C  V',
    text: 'mute, roll layout, record or save a take, next sound',
  },
  { keys: [['silence']], text: 'all notes off, or close this help' },
  { keys: [['help']], text: 'show or hide this help' },
  { keys: [['suspend']], text: 'suspend (type fg to come back)' },
  { keys: [['quit']], text: 'quit' },
]

/**
The first key of a shared action, as the help writes it.
*/
const firstKey = (action: SharedAction): string => {
  const binding = KEYS[action]?.keys[0]
  return binding === undefined ? '' : formatBinding(binding)
}

/**
The help screen's rows as text: the keys, and what they do. With the loop's
grid, the snap key's row says which grid it is on.
*/
export const helpLines = (quantize?: Quantize): Array<[string, string]> =>
  HELP_ROWS.map(({ keys, text }) => [
    typeof keys === 'string'
      ? keys
      : keys
          .map((group) => group.map((action) => firstKey(action)).join(' '))
          .join('  '),
    quantize === undefined
      ? text
      : text.replace(SNAP_TEXT, () => `snap (now ${quantize})`),
  ])

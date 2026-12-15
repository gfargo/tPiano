import {
  formatBinding,
  keyMap,
  matchesBinding,
  type ActionKeys,
  type KeyMap,
  type SharedAction,
} from '@gfargo/tsoundkit/keymap'
import type { Key } from 'ink'
import { normalizeKey } from '@gfargo/tsoundkit/keys'
import type { Quantize } from '@gfargo/tsoundkit/quantize'
import { KEY_OFFSETS } from './notes.js'

/**
The keys tPiano shares with tDrums and tBand, from tSoundKit's key map.
Space plays and stops the loop, as in the other apps; the sustain pedal is
on N. `?` also opens the help unshifted, as `/`, the way it always has here.
*/
export const KEYS: Partial<KeyMap> = keyMap({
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
  'bringBack',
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
  pedal: { keys: [{ char: 'n', shift: false }], label: 'Sustain pedal' },
  octave: {
    keys: [
      { char: 'z' },
      { char: 'x' },
      { char: '[' },
      { char: ']' },
      { name: 'down' },
      { name: 'up' },
    ],
    label: 'Octave down / up',
  },
  octaves: {
    keys: [{ name: 'left' }, { name: 'right' }],
    label: 'Show fewer / more octaves',
  },
  mute: { keys: [{ char: 'm' }], label: 'Mute' },
  roll: { keys: [{ char: 'r' }, { char: '`' }], label: 'Piano roll layout' },
  take: { keys: [{ char: 'c' }], label: 'Record a take as MIDI' },
  sound: { keys: [{ char: 'v' }], label: 'Next sound' },
  samples: { keys: [{ char: 'i' }], label: 'Play a sample set' },
  // Shared from tSoundKit 0.16 as snapLoop; tPiano's own until it moves
  // to that release.
  snapLoop: {
    keys: [{ char: '8', shift: true }],
    label: 'Snap the loop to the grid',
  },
}

/**
Whether a press is * (Shift+8), which snaps the notes already in the loop
to the grid. 8 alone picks the grid.
*/
export const isSnapLoopKey = (input: string, key: Key): boolean =>
  APP_KEYS['snapLoop']!.keys.some((binding) =>
    matchesBinding(binding, normalizeKey(input, key))
  )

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
A titled group of rows on the help screen.
*/
export type HelpGroup = {
  title: string
  rows: readonly HelpRow[]
}

/**
The help's words for the grid key. With the loop's grid they become
"grid for new notes (now 1/16)".
*/
const SNAP_TEXT = 'grid for new notes (off to 1/32)'

/**
The help's words for the pedal, which the app swaps for words that say how
the pedal works in this terminal.
*/
export const PEDAL_TEXT = 'sustain pedal'

export const HELP_GROUPS: readonly HelpGroup[] = [
  {
    title: 'Play',
    rows: [
      { keys: "A S D F G H J K L ; '", text: 'play notes (Shift: louder)' },
      { keys: 'W E T Y U O P', text: 'play the sharps' },
      { keys: 'N', text: PEDAL_TEXT },
      { keys: 'Z X  [ ]  or  ↓ ↑', text: 'octave down / up' },
      { keys: '← →', text: 'show fewer / more octaves' },
    ],
  },
  {
    title: 'Loop',
    rows: [
      { keys: [['record']], text: 'record, close the loop, overdub' },
      {
        keys: [['playStop']],
        text: 'play / stop (stopping the first take keeps it)',
      },
      {
        keys: [['takeBackNote'], ['bringBack']],
        also: ['takeBackLayer'],
        text: 'take back the last note (Delete: layer), bring it back',
      },
      { keys: [['clear']], text: 'clear (press twice)' },
      {
        keys: [['tempoDown', 'tempoUp'], ['tapTempo']],
        text: 'tempo (Shift: ±5), or tap it on 0',
      },
      {
        keys: [['click'], ['exportMidi']],
        text: 'click on / off, save as MIDI and WAV',
      },
      {
        keys: '8  *',
        also: ['quantize'],
        text: `${SNAP_TEXT}, snap the loop to it`,
      },
    ],
  },
  {
    title: 'More',
    rows: [
      { keys: 'R  or  `', text: 'piano roll: auto, below, beside or off' },
      {
        keys: 'M  C  V',
        text: 'mute, record or save a take, next sound',
      },
      { keys: 'I', text: 'play a sample set from tSampler' },
      { keys: [['silence']], text: 'all notes off, or close this help' },
      { keys: [['help']], text: 'show or hide this help' },
      { keys: [['suspend']], text: 'suspend (type fg to come back)' },
      { keys: [['quit']], text: 'quit' },
    ],
  },
]

/**
The first key of a shared action, as the help writes it.
*/
const firstKey = (action: SharedAction): string => {
  const binding = KEYS[action]?.keys[0]
  return binding === undefined ? '' : formatBinding(binding)
}

/**
The help screen's groups as text: each title, with its keys and what they do.
With the loop's grid, the snap key's row says which grid it is on, and with
`pedal`, the pedal's row says how the pedal works.
*/
export const helpSections = ({
  quantize,
  pedal = PEDAL_TEXT,
}: { quantize?: Quantize; pedal?: string } = {}): Array<
  [string, Array<[string, string]>]
> =>
  HELP_GROUPS.map(({ title, rows }) => [
    title,
    rows.map(({ keys, text }): [string, string] => [
      typeof keys === 'string'
        ? keys
        : keys
            .map((group) => group.map((action) => firstKey(action)).join(' '))
            .join('  '),
      text === PEDAL_TEXT
        ? pedal
        : quantize === undefined
          ? text
          : text.replace(
              SNAP_TEXT,
              () => `grid for new notes (now ${quantize})`
            ),
    ]),
  ])

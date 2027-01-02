import { NOTE_EDIT_KEY } from '@gfargo/tsoundkit/note-edit'
import {
  actionKeyLabel,
  formatBinding,
  keyMap,
  type ActionKeys,
  type KeyBinding,
  type KeyMap,
  type SharedAction,
} from '@gfargo/tsoundkit/keymap'
import type { Quantize } from '@gfargo/tsoundkit/quantize'
import {
  currentLayout,
  keyAt,
  keyLabel,
  keyLabels,
  noteKeys,
  plainOnly,
  type Layout,
} from './layout.js'

/**
The key, with Ctrl, that edits notes on the piano roll, as in every app that
has one. 7 does as well.
*/
export const EDIT_KEY = 'e'

/**
The places of the white and the black note keys, by the QWERTY key there.
*/
const WHITE_PLACES = ['a', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l', ';', "'"]
const BLACK_PLACES = ['w', 'e', 't', 'y', 'u', 'o', 'p']

/**
The keys tPiano shares with tDrums and tBand, from tSoundKit's key map.
Space plays and stops the loop, as in the other apps; the sustain pedal is
on N (in its place on other layouts). `?` also opens the help unshifted, as `/`, the way it always has here.
` opens the sample sets and * snaps the loop to the grid, both shared
keys.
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
The keys for the loops, in order.
*/
export const LOOP_DIGITS: readonly string[] = ['1', '2', '3', '4']

/**
Makes what was just played part of the loop.
*/
export const CAPTURE_KEY = '6'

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
The keys of some places in a layout, for a binding: those the layout uses.
*/
const bindingsAt = (
  places: readonly string[],
  layout: Layout,
  shift?: boolean
): KeyBinding[] =>
  places
    .filter((place) => keyAt(place, layout) !== undefined)
    .map((place) => {
      const plain = shift ?? (plainOnly(place, layout) ? false : undefined)
      return {
        char: keyAt(place, layout)!,
        ...(plain !== undefined && { shift: plain }),
      }
    })

/**
The keys only tPiano has, in a keyboard layout, which must stay clear of
the shared ones. They sit in the same places on every layout.
*/
export const appKeys = (
  layout: Layout = currentLayout()
): Record<string, ActionKeys> => {
  const notes = Object.keys(noteKeys(layout))
  return {
    notes: {
      keys: notes.map((char) => ({ char, shift: false })),
      label: 'Play notes',
    },
    accent: {
      keys: notes.map((char) => ({ char, shift: true })),
      label: 'Play a note louder',
    },
    pedal: { keys: bindingsAt(['n'], layout, false), label: 'Sustain pedal' },
    octave: {
      keys: [
        ...bindingsAt(['z', 'x', '[', ']'], layout),
        { name: 'down' },
        { name: 'up' },
      ],
      label: 'Octave down / up',
    },
    octaves: {
      keys: [{ name: 'left' }, { name: 'right' }],
      label: 'Show fewer / more octaves',
    },
    mute: { keys: bindingsAt(['m'], layout), label: 'Mute' },
    roll: {
      keys: [...bindingsAt(['r'], layout), { name: 'tab' }],
      label: 'Piano roll layout (Shift+Tab: back)',
    },
    loops: {
      keys: LOOP_DIGITS.map((char) => ({ char })),
      label: 'Pick a loop (Shift: copy this one there)',
    },
    capture: {
      keys: [{ char: CAPTURE_KEY }],
      label: 'Keep what you just played',
    },
    editNotes: {
      keys: [
        { char: EDIT_KEY, ctrl: true },
        { char: NOTE_EDIT_KEY, shift: false },
      ],
      label: "Edit the loop's notes",
    },
    double: {
      keys: [{ char: NOTE_EDIT_KEY, shift: true }],
      label: 'Make the loop twice as long',
    },
    take: { keys: bindingsAt(['c'], layout), label: 'Record a take as MIDI' },
    sound: {
      keys: bindingsAt(['v'], layout),
      label: 'Next sound (Shift: previous)',
    },
  }
}

/**
TPiano's own keys on a QWERTY keyboard, as tSoundKit knows them.
*/
export const APP_KEYS: Record<string, ActionKeys> = appKeys('qwerty')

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

/**
The keys in a run of places, as the help writes them: the first and the
last, as "A–'", which fits the narrowest window's key column.
*/
const span = (places: readonly string[], layout: Layout): string => {
  const present = places.filter((place) => keyAt(place, layout) !== undefined)
  return `${keyLabel(present[0]!, layout)!}–${keyLabel(present.at(-1)!, layout)!}`
}

/**
The octave row's words, naming [ and ] where the layout has them.
*/
const octaveText = (brackets: string): string =>
  brackets === ''
    ? 'octave down / up (↓ ↑ too)'
    : `octave down / up (↓ ↑, ${brackets} too)`

/**
The keys in some places, as the help writes them in a layout.
*/
const named = (places: readonly string[], layout: Layout): string =>
  keyLabels(places, layout)

/**
The help screen's groups, with tPiano's own keys as a layout types them.
*/
export const helpGroups = (
  layout: Layout = currentLayout()
): readonly HelpGroup[] => [
  {
    title: 'Play',
    rows: [
      {
        keys: span(WHITE_PLACES, layout),
        text: 'play notes (Shift: louder)',
      },
      { keys: span(BLACK_PLACES, layout), text: 'play the sharps' },
      { keys: named(['n'], layout), text: PEDAL_TEXT },
      {
        keys: named(['z', 'x'], layout),
        text: octaveText(named(['[', ']'], layout)),
      },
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
      { keys: [['takeBackNote']], text: 'take back the last note, or a clear' },
      { keys: [['bringBack']], text: 'bring back what was taken back' },
      {
        keys: [['takeBackLayer']],
        text: 'take back the last layer (Shift+ or Alt+Backspace too)',
      },
      { keys: [['clear']], text: 'clear (press twice)' },
      {
        keys: `1–4  ${CAPTURE_KEY}`,
        text: 'pick a loop (Shift: copy to it), keep what you played',
      },
      {
        keys: 'Ctrl+E  &',
        text: "edit the loop's notes, make the loop twice as long",
      },
      {
        keys: [['tempoDown', 'tempoUp'], ['tapTempo']],
        text: 'tempo (Shift: ±5), or tap it on 0',
      },
      {
        keys: [['click'], ['exportMidi']],
        text: 'click on / off, save as MIDI and WAV',
      },
      {
        keys: [['quantize'], ['snapLoop']],
        text: `${SNAP_TEXT}, snap the loop to it`,
      },
    ],
  },
  {
    title: 'More',
    rows: [
      {
        keys: `${named(['r'], layout)}  Tab`,
        text: 'piano roll: auto, below, beside or off (Shift+Tab: back)',
      },
      { keys: named(['m'], layout), text: 'mute' },
      { keys: named(['c'], layout), text: 'record a take, again to save it' },
      { keys: named(['v'], layout), text: 'next sound (Shift: previous)' },
      { keys: [['sampleSets']], text: 'play a sample set from tSampler' },
      { keys: [['silence']], text: 'all notes off, or close this help' },
      { keys: [['help']], text: 'show or hide this help' },
      { keys: [['suspend']], text: 'suspend (type fg to come back)' },
      { keys: [['quit']], text: 'quit' },
    ],
  },
]

/**
The help screen's groups on a QWERTY keyboard.
*/
export const HELP_GROUPS: readonly HelpGroup[] = helpGroups('qwerty')

/**
The footer's words for the main keys, as a keyboard layout types them:
`A–' play  W–P sharps  N pedal  Z X octave  ? help` on QWERTY, and the
narrow window's few.
*/
export const footerText = (
  layout: Layout = currentLayout()
): { full: string; narrow: string } => {
  const label = (place: string) => keyLabel(place, layout)!
  const highest = Object.keys(noteKeys(layout)).at(-1)!.toUpperCase()
  const keys = `${label('n')} pedal  ${keyLabels(['z', 'x'], layout)} octave  ${actionKeyLabel(KEYS, 'help', { first: true })} help`
  return {
    full: `${label('a')}–${highest} play  ${label('w')}–${label('p')} sharps  ${keys}`,
    narrow: keys,
  }
}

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
  helpGroups().map(({ title, rows }) => [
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

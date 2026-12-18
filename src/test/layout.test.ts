import test from 'ava'
import type { Key } from 'ink'
import { keyClashes } from '@gfargo/tsoundkit/keymap'
import { normalizeKey } from '@gfargo/tsoundkit/keys'
import { appKeys, footerText, helpSections, KEYS } from '../keys.js'
import {
  KEY_OFFSETS,
  keyAt,
  LAYOUTS,
  noteKeys,
  OWN_PLACES,
  placeOf,
  setLayout,
} from '../layout.js'
import { keyForMidi, midiFor, midiForKey } from '../notes.js'

const noKey: Key = {
  upArrow: false,
  downArrow: false,
  leftArrow: false,
  rightArrow: false,
  pageDown: false,
  pageUp: false,
  home: false,
  end: false,
  return: false,
  escape: false,
  ctrl: false,
  shift: false,
  tab: false,
  backspace: false,
  delete: false,
  meta: false,
  super: false,
  hyper: false,
  capsLock: false,
  numLock: false,
}

test.afterEach.always(() => {
  setLayout('qwerty')
})

test.serial(
  'on every layout, no key does two things, shared or tPiano’s own',
  (t) => {
    for (const layout of LAYOUTS) {
      t.deepEqual(keyClashes({ ...KEYS, ...appKeys(layout) }), [], layout)
    }
  }
)

test.serial(
  'on every layout, each key of tPiano’s arrives as it is typed',
  (t) => {
    // A key the terminal's keys are read as another, such as + as Shift+=,
    // would never match its binding, and would land on that other key.
    for (const layout of LAYOUTS) {
      const chars = Object.values(appKeys(layout)).flatMap(({ keys }) =>
        keys.flatMap(({ char }) => char ?? [])
      )
      for (const char of chars) {
        t.is(normalizeKey(char, noKey).char, char, `${layout} ${char}`)
      }
    }
  }
)

test.serial(
  'every layout has the pedal, mute, a take, the next sound and the roll',
  (t) => {
    for (const layout of LAYOUTS) {
      for (const place of ['n', 'm', 'c', 'v', 'r', 'z', 'x']) {
        t.not(keyAt(place, layout), undefined, `${layout} ${place}`)
      }

      const keys = new Set(
        [...Object.keys(KEY_OFFSETS), ...OWN_PLACES].flatMap(
          (place) => keyAt(place, layout) ?? []
        )
      )
      // No two places type the same key.
      t.is(
        keys.size,
        [...Object.keys(KEY_OFFSETS), ...OWN_PLACES].filter(
          (place) => keyAt(place, layout) !== undefined
        ).length,
        layout
      )
    }
  }
)

test.serial('QWERTY keeps the keys tPiano always had', (t) => {
  t.deepEqual(Object.keys(noteKeys('qwerty')), [
    ...'awsedftgyhujkolp',
    ';',
    "'",
  ])
  t.is(
    footerText('qwerty').full,
    "A–' play  W–P sharps  N pedal  Z X octave  ? help"
  )
  t.deepEqual(helpSections()[0]![1].slice(0, 4), [
    ["A S D F G H J K L ; '", 'play notes (Shift: louder)'],
    ['W E T Y U O P', 'play the sharps'],
    ['N', 'sustain pedal'],
    ['Z X  [ ]  or  ↓ ↑', 'octave down / up'],
  ])
})

test.serial(
  'QWERTZ plays G# on Z, moves down an octave on Y, and has Ö Ä',
  (t) => {
    setLayout('qwertz')
    const c = midiFor('C', 4)
    t.is(midiForKey('z', 4), c + 8)
    t.is(midiForKey('ö', 4), c + 16)
    t.is(midiForKey('ä', 4), c + 17)
    t.is(midiForKey('y', 4), undefined)
    t.is(placeOf('y'), 'z')
    // Ü + are where [ ] are, and + is Shift+=, the tempo key: the arrows
    // move the octave instead.
    t.is(keyAt('['), undefined)
    t.is(keyAt(']'), undefined)
    t.is(keyForMidi(c + 8, 4), 'z')
    t.is(footerText().full, 'A–Ä play  W–P sharps  N pedal  Y X octave  ? help')
    t.deepEqual(helpSections()[0]![1].slice(0, 4), [
      ['A S D F G H J K L Ö Ä', 'play notes (Shift: louder)'],
      ['W E T Z U O P', 'play the sharps'],
      ['N', 'sustain pedal'],
      ['Y X  or  ↓ ↑', 'octave down / up'],
    ])
  }
)

test.serial('AZERTY plays C on Q and E on M, and mutes on the comma', (t) => {
  setLayout('azerty')
  const c = midiFor('C', 4)
  t.is(midiForKey('q', 4), c)
  t.is(midiForKey('z', 4), c + 1)
  t.is(midiForKey('m', 4), c + 16)
  t.is(midiForKey('ù', 4), c + 17)
  t.is(midiForKey('a', 4), undefined)
  t.is(placeOf('w'), 'z')
  t.is(placeOf(','), 'm')
  // Shift+, types ?, the help key, so only a plain comma mutes.
  t.deepEqual(appKeys()['mute']!.keys, [{ char: ',', shift: false }])
  t.is(footerText().full, 'Q–Ù play  Z–P sharps  N pedal  W X octave  ? help')
  t.deepEqual(helpSections()[2]![1][1], [
    ',  C  V',
    'mute, record or save a take, next sound (Shift: previous)',
  ])
})

test.serial(
  'Dvorak puts the pedal on B and leaves out the keys the loop uses',
  (t) => {
    setLayout('dvorak')
    const c = midiFor('C', 4)
    t.is(midiForKey('a', 4), c)
    t.is(midiForKey(',', 4), c + 1)
    t.is(midiForKey('o', 4), c + 2)
    t.is(midiForKey('n', 4), c + 14)
    t.is(midiForKey('s', 4), c + 16)
    // - is where ' is, and it's the tempo key, so the top F has no key.
    t.is(midiForKey('-', 4), undefined)
    t.is(keyForMidi(c + 17, 4), undefined)
    t.is(placeOf('b'), 'n')
    t.is(placeOf(';'), 'z')
    t.is(placeOf('q'), 'x')
    t.is(placeOf('p'), 'r')
    t.is(footerText().full, 'A–S play  ,–L sharps  B pedal  ; Q octave  ? help')
    t.deepEqual(
      helpSections()[0]![1].map(([keys]) => keys),
      ['A O E U I D H T N S', ', . Y F G R L', 'B', '; Q  or  ↓ ↑', '← →']
    )
    t.deepEqual(helpSections()[2]![1].slice(0, 2), [
      ['P', 'piano roll: auto, below, beside or off'],
      ['M  J  K', 'mute, record or save a take, next sound (Shift: previous)'],
    ])
  }
)

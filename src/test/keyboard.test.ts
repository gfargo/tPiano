import test from 'ava'
import {
  keyboardWidth,
  layoutKeyboard,
  notesPastEdge,
  octavesThatFit,
  stepOctaves,
} from '../components/keyboard.js'
import { setLayout } from '../layout.js'
import { midiFor } from '../notes.js'

const text = (row: Array<{ char: string }>) =>
  row.map((cell) => cell.char).join('')

test('draws two octaves plus a closing C', (t) => {
  const rows = layoutKeyboard({
    startOctave: 4,
    octaves: 2,
    playOctave: 4,
    stateOf: () => 'idle',
  })
  t.is(rows.length, 6)
  for (const row of rows) {
    t.is(row.length, keyboardWidth(2))
  }

  // White key labels on the bottom row of the keys.
  t.regex(text(rows[4]!), /^│ A {2}│ S {2}│ D {2}│ F {2}│/v)
  // Octave markers under each C.
  t.regex(text(rows[5]!), /^ C4 .* C5 .* C6/v)
})

test('puts black key labels between the white keys', (t) => {
  const rows = layoutKeyboard({
    startOctave: 4,
    octaves: 1,
    playOctave: 4,
    stateOf: () => 'idle',
  })
  const labels = text(rows[2]!)
  t.is(labels.indexOf('W'), 5)
  t.is(labels.indexOf('E'), 10)
  t.is(labels.indexOf('T'), 20)
})

test.serial('labels the keys as the keyboard layout types them', (t) => {
  setLayout('azerty')
  const rows = layoutKeyboard({
    startOctave: 4,
    octaves: 2,
    playOctave: 4,
    stateOf: () => 'idle',
  })
  setLayout('qwerty')
  t.regex(text(rows[4]!), /^│ Q {2}│ S {2}│ D {2}│ F {2}│/v)
  t.is(text(rows[2]!).indexOf('Z'), 5)
  // ; and ' are M and Ù on AZERTY.
  t.regex(text(rows[4]!), /│ L {2}│ M {2}│ Ù {2}│/v)
})

test('colors pressed keys', (t) => {
  const rows = layoutKeyboard({
    startOctave: 4,
    octaves: 1,
    playOctave: 4,
    stateOf: (midi) => (midi === midiFor('C', 4) ? 'down' : 'idle'),
  })
  t.is(rows[4]![2]!.backgroundColor, 'cyan')
  t.is(rows[4]![7]!.backgroundColor, 'white')
})

test('reads without colors: black keys inverse, pressed keys shaded', (t) => {
  const rows = layoutKeyboard({
    startOctave: 4,
    octaves: 1,
    playOctave: 4,
    monochrome: true,
    stateOf(midi) {
      if (midi === midiFor('C', 4)) {
        return 'down'
      }

      return midi === midiFor('D', 4) ? 'ringing' : 'idle'
    },
  })
  // C# is a black key at rest.
  t.true(rows[0]![5]!.inverse)
  // C is held, D rings on the pedal.
  t.is(rows[3]![2]!.char, '▒')
  t.is(rows[3]![7]!.char, '░')
  // The key letter stays readable on a held key.
  t.is(rows[4]![2]!.char, 'A')
})

test('shows only as many octaves as fit, closing C included', (t) => {
  // Two octaves need 76 columns, three 111 and four 146.
  t.is(octavesThatFit(75, 4), 1)
  t.is(octavesThatFit(76, 4), 2)
  t.is(octavesThatFit(110, 4), 2)
  t.is(octavesThatFit(111, 4), 3)
  t.is(octavesThatFit(145, 4), 3)
  t.is(octavesThatFit(146, 4), 4)
  t.is(octavesThatFit(300, 4), 4)
  t.is(octavesThatFit(20, 4), 1)
  for (let columns = 41; columns < 200; columns++) {
    t.true(keyboardWidth(octavesThatFit(columns, 4)) <= columns)
  }
})

test('lists the playable notes past the right edge', (t) => {
  // One octave from C4 draws C4 to C5; O L P ; ' play C#5 to F5.
  t.deepEqual(notesPastEdge(4, 1, 4), [
    midiFor('C#', 5),
    midiFor('D', 5),
    midiFor('D#', 5),
    midiFor('E', 5),
    midiFor('F', 5),
  ])
  // Two octaves draw them all.
  t.deepEqual(notesPastEdge(4, 2, 4), [])
  // Past C8 there are no notes to play.
  t.deepEqual(notesPastEdge(7, 1, 7), [])
})

test('marks the right edge when keys play past it, and lights it', (t) => {
  const idle = layoutKeyboard({
    startOctave: 4,
    octaves: 1,
    playOctave: 4,
    monochrome: true,
    stateOf: () => 'idle',
  })
  for (const row of idle.slice(0, 5)) {
    t.is(row.length, keyboardWidth(1) + 1)
    t.is(row.at(-1)!.char, '›')
  }

  const held = layoutKeyboard({
    startOctave: 4,
    octaves: 1,
    playOctave: 4,
    monochrome: true,
    stateOf: (midi) => (midi === midiFor('D', 5) ? 'down' : 'idle'),
  })
  t.is(held[0]!.at(-1)!.char, '▸')
  t.true(held[0]!.at(-1)!.bold)

  // Nothing past the edge: no strip.
  const wide = layoutKeyboard({
    startOctave: 4,
    octaves: 2,
    playOctave: 4,
    stateOf: () => 'idle',
  })
  t.is(wide[0]!.length, keyboardWidth(2))
})

test('without colors, keys past the piano’s 88 are dotted', (t) => {
  const rows = layoutKeyboard({
    startOctave: 7,
    octaves: 2,
    playOctave: 7,
    monochrome: true,
    stateOf: () => 'idle',
  })
  const label = rows[4]!
  // C8, the eighth white key, is the last: D8 on are out of reach.
  t.is(label[2]!.char, 'A')
  t.not(label[7 * 5 + 2]!.char, '·')
  t.is(label[8 * 5 + 2]!.char, '·')
  t.is(label[8 * 5 + 1]!.char, '·')
  // So are the black keys past it.
  t.true(rows[0]!.slice(8 * 5).some((cell) => cell.char === '·'))
  t.false(rows[0]!.slice(0, 7 * 5).some((cell) => cell.char === '·'))
  // With colors they are grey instead.
  const colored = layoutKeyboard({
    startOctave: 7,
    octaves: 2,
    playOctave: 7,
    monochrome: false,
    stateOf: () => 'idle',
  })
  t.false(colored.flat().some((cell) => cell.char === '·'))
})

test('← and → step from the octaves shown, and keep a choice the window cannot show', (t) => {
  t.is(stepOctaves(1, 4, 1), 2)
  t.is(stepOctaves(2, 4, -1), 1)
  t.is(stepOctaves(1, 4, -1), 1)
  t.is(stepOctaves(4, 4, 1), 4)
  // Four asked for, two fit: → can't show more, so four stays asked for.
  t.is(stepOctaves(4, 2, 1), 4)
  // ← steps down from the two shown.
  t.is(stepOctaves(4, 2, -1), 1)
})

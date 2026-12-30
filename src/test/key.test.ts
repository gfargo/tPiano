import test from 'ava'
import { parseScale, playKey } from '@gfargo/tsoundkit/scales'
import { layoutKeyboard } from '../components/keyboard.js'
import { noteInKey } from '../notes.js'

test('in a key, a key plays the nearest note in it', (t) => {
  t.is(noteInKey(70), 70)
  playKey.set('D celtic')
  t.is(noteInKey(70), 69)
  t.is(noteInKey(71), 72)
  t.is(noteInKey(21), 21)
  playKey.set('Bb minor pentatonic')
  t.true(noteInKey(21) >= 21, 'never below the piano')
  playKey.set('')
})

test('keys outside the scale show a dot in place of their letter', (t) => {
  const draw = (scale?: string) =>
    layoutKeyboard({
      startOctave: 4,
      octaves: 1,
      playOctave: 4,
      stateOf: () => 'idle',
      scale: scale === undefined ? undefined : parseScale(scale),
    }).map((row) => row.map(({ char }) => char).join(''))
  t.false(draw().join('').includes('•'))
  const rows = draw('D celtic')
  // C# D# F# G# A#, and B.
  t.is(rows[2]!.split('•').length - 1, 5)
  t.is(rows[4]!.split('•').length - 1, 1)
})

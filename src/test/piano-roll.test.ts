import test from 'ava'
import {
  layoutPianoRoll,
  pitchRows,
  rollHeight,
  type PianoRollProps,
  type RollNote,
} from '../components/piano-roll.js'
import { BAR_TICKS, PPQ } from '../looper.js'
import { midiFor } from '../notes.js'

const text = (row: Array<{ char: string }>) =>
  row.map((cell) => cell.char).join('')

const texts = (rows: Array<Array<{ char: string }>>) =>
  rows.map((row) => text(row))

const note = (
  midi: number,
  tick: number,
  length: number,
  newest = false
): RollNote => ({ midi, tick, length, newest })

const C4 = midiFor('C', 4)
const D4 = midiFor('D', 4)
const E4 = midiFor('E', 4)

const roll = (props: Partial<PianoRollProps>) =>
  layoutPianoRoll({
    notes: [],
    loopTicks: BAR_TICKS,
    position: undefined,
    width: 21,
    height: 8,
    ...props,
  })

test('draws a row a semitone, a little past the notes, with their names', (t) => {
  const rows = roll({
    notes: [note(C4, 0, PPQ), note(D4, 2 * PPQ, PPQ / 2, true)],
  })
  // 16 cells after the names: four to a beat.
  t.deepEqual(texts(rows), [
    '     1               ',
    'D#4  │   ┊   ┊   ┊   ',
    'D4   │   ┊   ●━  ┊   ',
    'C#4  │   ┊   ┊   ┊   ',
    'C4   •───┊   ┊   ┊   ',
    'B3   │   ┊   ┊   ┊   ',
  ])
})

test('marks the snap grid between the beats', (t) => {
  const rows = roll({ notes: [note(C4, 0, PPQ)], quantize: '1/8' })
  t.is(text(rows[1]!), 'C#4  │ · ┊ · ┊ · ┊ · ')
  // A grid as fine as the cells would fill every cell, so it isn't drawn.
  const fine = roll({ notes: [note(C4, 0, PPQ)], quantize: '1/16' })
  t.is(text(fine[1]!), 'C#4  │   ┊   ┊   ┊   ')
})

test('at 1/32, uses as many cells as line up with the grid', (t) => {
  // 48 cells a bar would fit, but 1/32 notes would land unevenly on them:
  // the roll uses 32, one to a 1/32 note.
  const thirtySeconds = Array.from({ length: 4 }, (_, index) =>
    note(C4, index * 12, 6)
  )
  const [, row] = roll({
    notes: thirtySeconds,
    quantize: '1/32',
    width: 5 + 48,
    height: 2,
  })
  t.is(text(row!), 'C4   ••••    ┊       ┊       ┊       ')
  // With room for 64 cells, the 1/32 lines show between them.
  const [, wide] = roll({
    notes: [note(C4, 0, 6)],
    quantize: '1/32',
    width: 5 + 64,
    height: 2,
  })
  t.is(text(wide!).slice(5, 5 + 17), '• · · · · · · · ┊')
  // Without a grid, 48 cells.
  t.is(
    text(roll({ notes: thirtySeconds, width: 5 + 48, height: 2 })[1]!).length,
    5 + 48
  )
})

test('tells the newest layer from older ones by colour and by mark', (t) => {
  const [, row] = roll({
    notes: [note(C4, 0, PPQ), note(C4, 2 * PPQ, PPQ, true)],
    height: 2,
  })
  t.is(text(row!), 'C4   •───┊   ●━━━┊   ')
  t.is(row![2]!.color, 'cyan')
  t.is(row![10]!.color, 'yellow')
})

test('marks the playhead, red while recording, and lights the notes it plays', (t) => {
  const rows = roll({
    notes: [note(C4, 0, 2 * PPQ), note(E4, 3 * PPQ, PPQ)],
    position: 0.25,
    recording: true,
  })
  // A quarter of the way through 16 cells: cell 4.
  t.is(rows[0]![5 + 4]!.char, '▼')
  t.is(rows[0]![5 + 4]!.color, 'red')
  const highE = rows.find((row) => row[0]!.char === 'E4')!
  t.is(highE[2 + 4]!.char, '┃')
  const c4 = rows.find((row) => row[0]!.char === 'C4')!
  t.true(c4[2 + 4]!.inverse)
  t.true(c4[2]!.inverse)
  t.false(highE[2 + 12]!.inverse)
  const playing = roll({
    notes: [note(C4, 0, PPQ)],
    position: 0.5,
  })
  t.is(playing[0]![5 + 8]!.color, 'green')
})

test('lights the names of notes being held', (t) => {
  const rows = roll({ notes: [note(C4, 0, PPQ)], held: new Set([C4]) })
  const c4 = rows.find((row) => row[0]!.char === 'C4')!
  t.true(c4[0]!.inverse)
  const b3 = rows.find((row) => row[0]!.char === 'B3')!
  t.falsy(b3[0]!.inverse)
})

test('a note held past the end of the loop wraps round to its start', (t) => {
  const [, row] = roll({
    notes: [note(C4, 3 * PPQ + PPQ / 2, PPQ)],
    height: 2,
  })
  t.is(text(row!), 'C4   ──  ┊   ┊   ┊ •─')
})

test('a short roll keeps the notes the loop uses, then shares rows', (t) => {
  const notes = [note(C4, 0, PPQ), note(E4, 0, PPQ), note(C4 + 12, 0, PPQ)]
  t.deepEqual(
    roll({ notes, height: 4 }).map((row) => row[0]!.char),
    [' ', 'C5', 'E4', 'C4']
  )
  t.deepEqual(
    roll({ notes, height: 3 }).map((row) => row[0]!.char),
    [' ', 'E4+', 'C4']
  )
})

test('picks the rows and the height for the notes', (t) => {
  t.deepEqual(pitchRows([], 5), [])
  t.deepEqual(pitchRows([{ midi: 60 }], 5), [
    { low: 61, high: 61 },
    { low: 60, high: 60 },
    { low: 59, high: 59 },
  ])
  t.deepEqual(pitchRows([{ midi: 60 }, { midi: 62 }], 3), [
    { low: 62, high: 62 },
    { low: 61, high: 61 },
    { low: 60, high: 60 },
  ])
  t.deepEqual(pitchRows([{ midi: 60 }, { midi: 72 }], 2), [
    { low: 72, high: 72 },
    { low: 60, high: 60 },
  ])
  t.is(rollHeight([], 10, 4), 4)
  t.is(rollHeight([], 3, 4), 3)
  t.is(rollHeight([{ midi: 60 }], 10, 4), 4)
  t.is(rollHeight([{ midi: 60 }, { midi: 79 }], 10, 4), 3)
  t.is(rollHeight([{ midi: 60 }, { midi: 64 }], 4, 4), 3)
})

test('with no loop, an empty grid and a hint', (t) => {
  const rows = roll({
    loopTicks: 0,
    position: 0.5,
    height: 4,
    hint: 'No loop yet',
  })
  t.deepEqual(texts(rows), [
    '     1               ',
    '     │   ┊   ┊   ┊   ',
    '      No loop yet    ',
    '     │   ┊   ┊   ┊   ',
  ])
})

test('fits whole bars into the width, and never draws past it', (t) => {
  const notes = [note(C4, 0, PPQ), note(E4, 7 * BAR_TICKS, 3 * PPQ, true)]
  for (const bars of [1, 2, 3, 8, 64]) {
    for (let width = 6; width <= 120; width++) {
      const rows = roll({
        notes,
        loopTicks: bars * BAR_TICKS,
        position: 0.99,
        width,
        height: 6,
      })
      for (const row of rows) {
        t.true(text(row).length <= width, `${bars} bars in ${width}`)
      }
    }
  }

  // Two bars in 40 columns: 16 cells a bar, with room for the names.
  const two = roll({ notes, loopTicks: 2 * BAR_TICKS, width: 40, height: 2 })
  t.is(text(two[0]!), '     1               2               ')
  t.deepEqual(roll({ width: 8 }), [])
})

test('a louder note starts with a diamond, in either layer', (t) => {
  const rows = roll({
    notes: [
      { ...note(C4, 0, PPQ), velocity: 120 },
      { ...note(D4, 2 * PPQ, PPQ / 2, true), velocity: 120 },
      { ...note(E4, PPQ, PPQ / 2, true), velocity: 80 },
    ],
  })
  t.deepEqual(texts(rows).slice(1), [
    'F4   │   ┊   ┊   ┊   ',
    'E4   │   ●━  ┊   ┊   ',
    'D#4  │   ┊   ┊   ┊   ',
    'D4   │   ┊   ◆━  ┊   ',
    'C#4  │   ┊   ┊   ┊   ',
    'C4   ♦───┊   ┊   ┊   ',
    'B3   │   ┊   ┊   ┊   ',
  ])
})

test('accents count from the plain strike the player set', (t) => {
  const rows = roll({
    notes: [
      { ...note(C4, 0, PPQ), velocity: 100 },
      { ...note(E4, PPQ, PPQ / 2, true), velocity: 64 },
    ],
    plainVelocity: 64,
  })
  t.deepEqual(texts(rows).slice(1), [
    'F4   │   ┊   ┊   ┊   ',
    'E4   │   ●━  ┊   ┊   ',
    'D#4  │   ┊   ┊   ┊   ',
    'D4   │   ┊   ┊   ┊   ',
    'C#4  │   ┊   ┊   ┊   ',
    'C4   ♦───┊   ┊   ┊   ',
    'B3   │   ┊   ┊   ┊   ',
  ])
})

test('in 3/4, a bar line every 3 beats', (t) => {
  const rows = roll({
    notes: [note(C4, 0, PPQ)],
    loopTicks: 2 * 3 * PPQ,
    beatsPerBar: 3,
    width: 31,
  })
  // 12 cells to a bar: four to a beat.
  t.is(text(rows[0]!), '     1           2           ')
  t.is(text(rows[1]!), 'C#4  │   ┊   ┊   │   ┊   ┊   ')
})

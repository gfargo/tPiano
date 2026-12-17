import test from 'ava'
import { layoutLoopLanes, type LaneNote } from '../components/loop-lanes.js'
import { BAR_TICKS, PPQ } from '../looper.js'
import { midiFor } from '../notes.js'

const text = (row: Array<{ char: string }>) =>
  row.map((cell) => cell.char).join('')

const note = (midi: number, tick: number, newest = false): LaneNote => ({
  midi,
  tick,
  newest,
})

test('draws one lane per octave, highest first, with bars and beats', (t) => {
  const rows = layoutLoopLanes({
    notes: [
      note(midiFor('C', 4), 0),
      note(midiFor('E', 4), PPQ),
      note(midiFor('G', 5), BAR_TICKS, true),
    ],
    loopTicks: 2 * BAR_TICKS,
    position: undefined,
    width: 40,
    lanes: 3,
  })
  t.is(rows.length, 2)
  // 40 columns fit 16 cells a bar: 3 for the label, 2 × 17 + 1 for the grid.
  t.is(text(rows[0]!), 'C5 │·   ·   ·   ·   │●   ·   ·   ·   │')
  t.is(text(rows[1]!), 'C4 │•   •   ·   ·   │·   ·   ·   ·   │')
})

test('marks the playhead in inverse video, red while recording', (t) => {
  const rows = layoutLoopLanes({
    notes: [note(midiFor('C', 4), 0)],
    loopTicks: BAR_TICKS,
    position: 0.5,
    recording: true,
    width: 40,
    lanes: 1,
  })
  const inverse = rows[0]!.filter((cell) => cell.inverse)
  t.is(inverse.length, 1)
  t.is(inverse[0]!.color, 'red')
  // Halfway through a bar of 32 cells: after the label, the bar line and 16
  // cells.
  t.true(rows[0]![1 + 1 + 16]!.inverse)
})

test('merges octaves into the lanes there is room for', (t) => {
  const rows = layoutLoopLanes({
    notes: [2, 3, 4, 5].map((octave) => note(midiFor('C', octave), 0)),
    loopTicks: BAR_TICKS,
    position: undefined,
    width: 40,
    lanes: 2,
  })
  t.is(rows.length, 2)
  t.true(text(rows[0]!).startsWith('C4'))
  t.true(text(rows[1]!).startsWith('C2'))
})

test('a loop too long for bar lines spreads across the width', (t) => {
  const rows = layoutLoopLanes({
    notes: [note(60, 0)],
    loopTicks: 64 * BAR_TICKS,
    position: undefined,
    width: 40,
    lanes: 1,
  })
  // The label, then a cell for each of the 37 columns left.
  t.is(rows[0]!.length, 1 + 37)
  t.false(text(rows[0]!).includes('│'))
  t.true(text(rows[0]!).includes('•'))
})

test('draws nothing without a loop or room', (t) => {
  const base = {
    notes: [note(60, 0)],
    position: undefined,
    width: 40,
    lanes: 1,
  }
  t.deepEqual(layoutLoopLanes({ ...base, loopTicks: 0 }), [])
  t.deepEqual(layoutLoopLanes({ ...base, loopTicks: BAR_TICKS, lanes: 0 }), [])
  // An empty loop still shows its grid.
  t.is(layoutLoopLanes({ ...base, notes: [], loopTicks: BAR_TICKS }).length, 1)
})

test('in 3/4, a bar line every 3 beats', (t) => {
  const rows = layoutLoopLanes({
    notes: [note(midiFor('C', 4), 0)],
    loopTicks: 2 * 3 * PPQ,
    beatsPerBar: 3,
    position: undefined,
    width: 40,
    lanes: 1,
  })
  t.is(text(rows[0]!), 'C4 │•   ·   ·   │·   ·   ·   │')
})

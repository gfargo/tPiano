import test from 'ava'
import { keyboardWidth } from '../components/keyboard.js'
import {
  nextRollSetting,
  placeRoll,
  ROLL_GAP,
  type RollPlacement,
  type RollSetting,
} from '../roll-layout.js'

/**
Where the roll goes in a window of `columns` by `rows`, inside the screen's
padding.
*/
const place = (
  setting: RollSetting,
  columns: number,
  rows: number,
  octaves = 2
) => placeRoll({ setting, width: columns - 2, height: rows, octaves })

test('auto puts the roll beside a wide keyboard, below in a tall window', (t) => {
  t.deepEqual(place('auto', 120, 40), {
    kind: 'beside',
    width: 39,
    height: 33,
    octaves: 2,
  })
  t.deepEqual(place('auto', 100, 30), { kind: 'below', width: 98, height: 14 })
  t.deepEqual(place('auto', 80, 24), { kind: 'below', width: 78, height: 8 })
  // One octave leaves room beside it.
  t.is(place('auto', 80, 24, 1).kind, 'beside')
})

test('auto falls back to the lanes when space is short', (t) => {
  t.deepEqual(place('auto', 60, 20, 1), { kind: 'lanes', rows: 3 })
  t.deepEqual(place('auto', 44, 12, 1), { kind: 'lanes', rows: 0 })
  t.deepEqual(place('auto', 50, 14, 1), { kind: 'lanes', rows: 2 })
})

test('beside makes room by showing fewer octaves, else goes below', (t) => {
  t.deepEqual(place('beside', 100, 30), {
    kind: 'beside',
    width: 54,
    height: 23,
    octaves: 1,
  })
  t.deepEqual(place('beside', 60, 20, 1), {
    kind: 'below',
    width: 58,
    height: 4,
  })
  t.deepEqual(place('beside', 44, 12, 1), { kind: 'lanes', rows: 0 })
})

test('below and off', (t) => {
  t.deepEqual(place('below', 120, 40), {
    kind: 'below',
    width: 118,
    height: 24,
  })
  t.deepEqual(place('below', 50, 15, 1), {
    kind: 'below',
    width: 48,
    height: 3,
  })
  t.deepEqual(place('below', 50, 14, 1), { kind: 'lanes', rows: 2 })
  t.deepEqual(place('off', 120, 40), { kind: 'lanes', rows: 3 })
})

const fits = (placed: RollPlacement, columns: number, rows: number) => {
  const width = columns - 2
  const roomy = rows >= 16
  // Padding, the header, a blank row, the status line and the footer.
  const free = rows - (roomy ? 2 : 0) - 1 - 1 - 2
  // The keyboard, what's playing and the loop line.
  const keys = 6 + (roomy ? 2 : 0) + 2
  switch (placed.kind) {
    case 'beside': {
      return (
        keyboardWidth(placed.octaves) + 1 + ROLL_GAP + placed.width <= width &&
        placed.height + (roomy ? 1 : 0) <= free &&
        placed.width >= 20
      )
    }

    case 'below': {
      return (
        placed.width <= width &&
        placed.height >= 3 &&
        keys + placed.height <= free
      )
    }

    case 'lanes': {
      return keys + placed.rows <= free
    }

    case 'alone': {
      return placed.width <= width && placed.height <= free
    }
  }
}

test('the roll fits the window at every size', (t) => {
  for (let columns = 44; columns <= 200; columns++) {
    for (let rows = 12; rows <= 60; rows++) {
      for (const setting of ['auto', 'below', 'beside'] as const) {
        const placed = place(setting, columns, rows, 4)
        t.not(placed.kind, 'alone')
        t.true(fits(placed, columns, rows), `${setting} ${columns}x${rows}`)
      }
    }
  }
})

test('while notes are edited a roll always shows', (t) => {
  const editing = (setting: RollSetting, columns: number, rows: number) =>
    placeRoll({
      setting,
      width: columns - 2,
      height: rows,
      octaves: 2,
      editing: true,
    })
  t.is(editing('off', 80, 40).kind, 'below')
  t.is(editing('auto', 120, 24).kind, place('auto', 120, 24).kind)
  // Too small for both: the roll takes the keyboard's place.
  t.deepEqual(editing('auto', 44, 14), { kind: 'alone', width: 42, height: 10 })
})

test('R goes auto, below, beside, off and back', (t) => {
  t.is(nextRollSetting('auto'), 'below')
  t.is(nextRollSetting('below'), 'beside')
  t.is(nextRollSetting('beside'), 'off')
  t.is(nextRollSetting('off'), 'auto')
})

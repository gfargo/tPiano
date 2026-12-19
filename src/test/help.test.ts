import test from 'ava'
import { helpFooter, helpFor, helpHeight, ROLL_LEGEND } from '../help.js'
import { MIN_COLUMNS, MIN_ROWS } from '../app.js'

test('the help gets the rows between the header and the status line', (t) => {
  t.is(helpHeight(30), 24)
  t.is(helpHeight(24), 18)
  // A short window loses the blank rows first.
  t.is(helpHeight(MIN_ROWS), 9)
})

test('the help takes more pages as the window gets smaller', (t) => {
  const pages = (width: number, height: number) =>
    helpFor({
      quantize: undefined,
      mode: 'estimated',
      synced: false,
      width: width - 2,
      height,
    }).pages
  t.is(pages(100, 30), 1)
  t.is(pages(80, 24), 2)
  t.is(pages(60, 20), 3)
  // The keys' long names are cut short, so the smallest window takes seven
  // pages, not eleven.
  t.is(pages(MIN_COLUMNS, MIN_ROWS), 7)
})

test('the help says how the pedal works, and notes --sync', (t) => {
  const { help } = helpFor({
    quantize: '1/16',
    mode: 'native',
    synced: true,
    width: 98,
    height: 30,
  })
  const rows = help.sections.flatMap(([, keyRows]) => keyRows)
  t.true(rows.some(([, label]) => label === 'sustain pedal (hold it down)'))
  t.true(
    rows.some(([, label]) => label.includes('grid for new notes (now 1/16)'))
  )
  // Releases work as they should here, so the help doesn't say so.
  t.is(help.notes.length, 2)
  t.is(help.notes[0], ROLL_LEGEND)
  t.true(help.notes[1]!.startsWith('In time with other apps (--sync)'))
})

test('the help notes estimated releases, and problems still standing', (t) => {
  const { help } = helpFor({
    quantize: undefined,
    mode: 'estimated',
    synced: false,
    problems: ['! No sound player: install SoX'],
    width: 98,
    height: 30,
  })
  t.deepEqual(help.notes.slice(1), [
    'Key releases: estimated in this terminal, so a held key may sound twice',
    '! No sound player: install SoX',
  ])
})

test('the footer says how to turn the pages only when there are some', (t) => {
  t.is(helpFooter(1, 80), '? or Esc closes help')
  t.is(helpFooter(3, 80), '↑↓ PgUp PgDn turn pages  ? or Esc closes help')
})

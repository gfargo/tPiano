import test from 'ava'
import type { Key } from 'ink'
import { helpFooter, helpFor, helpHeight, helpPageKey } from '../help.js'
import { MIN_COLUMNS, MIN_ROWS } from '../app.js'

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

test('the help gets the rows between the header and the status line', (t) => {
  t.is(helpHeight(30), 24)
  t.is(helpHeight(24), 18)
  // A short window loses the blank rows first.
  t.is(helpHeight(MIN_ROWS), 9)
})

test('Page Up and Page Down turn the help, and ↑ ↓ are left alone', (t) => {
  t.is(helpPageKey({ ...noKey, pageDown: true }), 1)
  t.is(helpPageKey({ ...noKey, pageUp: true }), -1)
  t.is(helpPageKey({ ...noKey, pageDown: true, eventType: 'release' }), 0)
  t.is(helpPageKey({ ...noKey, upArrow: true }), 0)
  t.is(helpPageKey({ ...noKey, downArrow: true }), 0)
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
  t.true(pages(MIN_COLUMNS, MIN_ROWS) > 3)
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
  t.is(help.notes.length, 1)
  t.true(help.notes[0]!.startsWith('In time with other apps (--sync)'))
})

test('the footer says how to turn the pages only when there are some', (t) => {
  t.is(helpFooter(1), '? or Esc closes help')
  t.is(helpFooter(3), 'PgDn PgUp turn pages  ? or Esc closes help')
})

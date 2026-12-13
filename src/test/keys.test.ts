import test from 'ava'
import type { Key } from 'ink'
import {
  actionFor,
  keyClashes,
  SHARED_KEYS,
  type SharedAction,
} from '@gfargo/tsoundkit/keymap'
import { APP_KEYS, HELP_ROWS, helpLines, KEYS } from '../keys.js'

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

const press = (input: string, key: Partial<Key> = {}) =>
  actionFor(KEYS, input, { ...noKey, ...key })

test('no two keys clash, shared or tPiano’s own', (t) => {
  t.deepEqual(keyClashes({ ...KEYS, ...APP_KEYS }), [])
})

test('every shared action is in the map, with the loop on Tab', (t) => {
  t.deepEqual(Object.keys(KEYS), Object.keys(SHARED_KEYS))
  t.is(press('', { tab: true }), 'playStop')
  // Space stays the sustain pedal.
  t.is(press(' '), undefined)
})

test('keys players already use keep doing what they did', (t) => {
  t.is(press('', { return: true }), 'record')
  t.is(press('', { backspace: true }), 'takeBackNote')
  t.is(press('', { delete: true }), 'takeBackLayer')
  t.is(press('', { backspace: true, meta: true }), 'takeBackLayer')
  t.is(press('', { backspace: true, shift: true }), 'takeBackLayer')
  t.is(press('\\'), 'clear')
  t.is(press('-'), 'tempoDown')
  t.is(press('_'), 'tempoDown')
  t.is(press('='), 'tempoUp')
  t.is(press('+'), 'tempoUp')
  t.is(press('0'), 'tapTempo')
  t.is(press('5'), 'click')
  t.is(press('8'), 'quantize')
  t.is(press('9'), 'exportMidi')
  t.is(press('?'), 'help')
  t.is(press('/'), 'help')
  t.is(press('', { escape: true }), 'silence')
  t.is(press('z', { ctrl: true }), 'suspend')
  // Plain Z still moves down an octave.
  t.is(press('z'), undefined)
})

test('the help names every shared action', (t) => {
  const named = new Set<SharedAction>(
    HELP_ROWS.flatMap(({ keys, also = [] }) =>
      typeof keys === 'string' ? also : [...keys.flat(), ...also]
    )
  )
  t.deepEqual([...named].toSorted(), Object.keys(KEYS).toSorted())
})

test('the help writes the shared keys as before', (t) => {
  const keys = helpLines().map(([written]) => written)
  t.deepEqual(keys.slice(5), [
    'Enter',
    'Tab',
    'Backspace',
    '\\',
    '- =  0',
    '5  8  9',
    'M  R  C  V',
    'Esc',
    '?',
    'Ctrl+Z',
    'Ctrl+C',
  ])
})

test('the help says which grid the snap key is on', (t) => {
  const row = (lines: Array<[string, string]>) =>
    lines.find(([keys]) => keys.includes('8'))![1]
  t.is(row(helpLines()), 'loop click on / off, snap to a grid, save as MIDI')
  t.is(
    row(helpLines('1/32')),
    'loop click on / off, snap (now 1/32), save as MIDI'
  )
  t.is(
    row(helpLines('off')),
    'loop click on / off, snap (now off), save as MIDI'
  )
})

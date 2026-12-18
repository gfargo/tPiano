import test from 'ava'
import type { Key } from 'ink'
import {
  actionFor,
  keyClashes,
  keyDifferences,
  SHARED_KEYS,
  unexpectedKeyDifferences,
  type SharedAction,
} from '@gfargo/tsoundkit/keymap'
import { APP_KEYS, HELP_GROUPS, helpSections, KEYS } from '../keys.js'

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

test('every shared action is in the map, with the loop on Space', (t) => {
  t.deepEqual(Object.keys(KEYS), Object.keys(SHARED_KEYS))
  t.deepEqual(KEYS.playStop, SHARED_KEYS.playStop)
  t.is(press(' '), 'playStop')
  // Tab is tPiano's own: it moves the roll on, as R does.
  t.is(press('', { tab: true }), undefined)
  t.true(APP_KEYS['roll']!.keys.some((binding) => binding.name === 'tab'))
})

test('the pedal is on plain N, clear of the notes and every other key', (t) => {
  t.deepEqual(APP_KEYS['pedal']!.keys, [{ char: 'n', shift: false }])
  t.is(press('n'), undefined)
  t.is(press('N', { shift: true }), undefined)
  const own = (char: string, shift: boolean) =>
    Object.entries(APP_KEYS)
      .filter(([, { keys }]) =>
        keys.some(
          (binding) =>
            binding.char === char &&
            (binding.shift === undefined || binding.shift === shift)
        )
      )
      .map(([name]) => name)
  t.deepEqual(own('n', false), ['pedal'])
  // Shift+N is left unbound.
  t.deepEqual(own('n', true), [])
  t.false(
    Object.values(APP_KEYS).some(({ keys }) =>
      keys.some((binding) => binding.name === 'space')
    )
  )
})

test('tPiano’s keys are what tSoundKit expects of it', (t) => {
  t.deepEqual(unexpectedKeyDifferences('tpiano', KEYS, APP_KEYS), [])
})

test('no key differs from the shared keys', (t) => {
  t.deepEqual(keyDifferences(KEYS, APP_KEYS), [])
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
  t.is(press('y', { ctrl: true }), 'bringBack')
  // Plain Y still plays a note.
  t.is(press('y'), undefined)
  // Plain Z still moves down an octave.
  t.is(press('z'), undefined)
})

const helpLines = (options?: Parameters<typeof helpSections>[0]) =>
  helpSections(options).flatMap(([, rows]) => rows)

test('[ ] are tPiano’s own, as in tBand, with Shift too', (t) => {
  for (const input of ['[', ']', '{', '}']) {
    t.is(press(input), undefined, `${input} is no shared key`)
  }

  const has = (action: string, char: string) =>
    APP_KEYS[action]!.keys.some((binding) => binding.char === char)
  t.true(has('octave', '['))
  t.true(has('octave', ']'))
})

test('` opens the sample sets, I is free, and the roll is on R and Tab', (t) => {
  t.is(press('`'), 'sampleSets')
  t.deepEqual(KEYS.sampleSets, SHARED_KEYS.sampleSets)
  t.deepEqual(APP_KEYS['roll']!.keys, [{ char: 'r' }, { name: 'tab' }])
  t.false('samples' in APP_KEYS)
  t.is(press('i'), undefined)
  t.false(
    Object.values(APP_KEYS).some(({ keys }) =>
      keys.some((binding) => binding.char === 'i' || binding.char === '`')
    )
  )
})

test('the help names the octave, roll and sample set keys', (t) => {
  const keys = new Set(helpLines().map(([written]) => written))
  t.true(keys.has('Z X'))
  t.true(
    helpLines().some(
      ([written, text]) => written === 'Z X' && text.includes('↓ ↑, [ ] too')
    )
  )
  t.true(keys.has('R  Tab'))
  const sets = helpLines().find(([, text]) => text.includes('sample set'))
  t.deepEqual(sets, ['`', 'play a sample set from tSampler'])
})

test('the help names every shared action', (t) => {
  const named = new Set<SharedAction>(
    HELP_GROUPS.flatMap(({ rows }) => rows).flatMap(({ keys, also = [] }) =>
      typeof keys === 'string' ? also : [...keys.flat(), ...also]
    )
  )
  t.deepEqual([...named].toSorted(), Object.keys(KEYS).toSorted())
})

test('the help groups its keys to play, loop and more', (t) => {
  t.deepEqual(
    helpSections().map(([title, rows]) => [title, rows.length]),
    [
      ['Play', 5],
      ['Loop', 9],
      ['More', 9],
    ]
  )
})

test('the help writes the shared keys as before', (t) => {
  const keys = helpLines().map(([written]) => written)
  t.deepEqual(keys.slice(5), [
    'Enter',
    'Space',
    'Backspace',
    'Ctrl+Y',
    'Delete',
    '\\',
    '- =  0',
    '5  9',
    '8  *',
    'R  Tab',
    'M',
    'C',
    'V',
    '`',
    'Esc',
    '?',
    'Ctrl+Z',
    'Ctrl+C',
  ])
})

test('the help says which grid 8 is on, and that * snaps the loop to it', (t) => {
  const row = (lines: Array<[string, string]>) =>
    lines.find(([keys]) => keys === '8  *')![1]
  t.is(
    row(helpLines()),
    'grid for new notes (off to 1/32), snap the loop to it'
  )
  t.is(
    row(helpLines({ quantize: '1/32' })),
    'grid for new notes (now 1/32), snap the loop to it'
  )
  t.is(
    row(helpLines({ quantize: 'off' })),
    'grid for new notes (now off), snap the loop to it'
  )
})

test('* snaps the loop, and 8 alone picks the grid', (t) => {
  t.is(press('*'), 'snapLoop')
  t.is(press('8', { shift: true }), 'snapLoop')
  t.is(press('8'), 'quantize')
  t.false('snapLoop' in APP_KEYS)
})

test('the help says how the pedal works', (t) => {
  const row = (lines: Array<[string, string]>) =>
    lines.find(([keys]) => keys === 'N')![1]
  t.is(row(helpLines()), 'sustain pedal')
  t.is(
    row(helpLines({ pedal: 'sustain pedal (hold it down)' })),
    'sustain pedal (hold it down)'
  )
})

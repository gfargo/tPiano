import test from 'ava'
import type { Key } from 'ink'
import {
  actionFor,
  actionKeyLabel,
  applyKeysSetting,
} from '@gfargo/tsoundkit/keymap'
import { appKeys, footerText, helpSections, KEYS } from '../keys.js'
import { setLayout } from '../layout.js'
import { offerText } from '../app.js'

// `applyKeysSetting` changes KEYS in place, so this file keeps all its checks
// in one test (each test file runs in its own process).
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

test.serial(
  'on a non-default layout, a bound key shows in the footer and help and works, and a clash is refused',
  (t) => {
    // The layout is set first, as the app does, and tPiano's own keys for it
    // are what a bound key must stay clear of.
    setLayout('azerty')
    t.regex(footerText().full, /N pedal {2}W X octave {2}\? help/v)

    const problems = applyKeysSetting(
      KEYS,
      // Q and H are notes on AZERTY, though Q is free on QWERTY.
      {
        record: 'Ctrl+R',
        playStop: 'Ctrl+P',
        help: 'Ctrl+G',
        silence: 'h',
        click: 'q',
      },
      { own: appKeys(), app: 'tPiano', source: 'settings.json' }
    )

    // The notes keep their keys, and each problem names both actions.
    t.is(problems.length, 2)
    t.true(problems.some((problem) => problem.includes("click can't be on Q")))
    t.true(
      problems.some((problem) => problem.includes("silence can't be on H"))
    )
    t.is(actionKeyLabel(KEYS, 'help', { first: true }), 'Ctrl+G')
    t.is(actionFor(KEYS, 'g', { ...noKey, ctrl: true }), 'help')
    t.regex(footerText().full, /Ctrl\+G help/v)
    t.regex(footerText().narrow, /Ctrl\+G help/v)
    t.false(footerText().full.includes('? help'))

    // The bound keys match, and the old ones no longer do.
    t.is(actionFor(KEYS, 'r', { ...noKey, ctrl: true }), 'record')
    t.is(actionFor(KEYS, 'p', { ...noKey, ctrl: true }), 'playStop')
    t.is(actionFor(KEYS, '', { ...noKey, return: true }), undefined)
    t.is(actionFor(KEYS, ' ', noKey), undefined)

    const rows = helpSections().flatMap(([, keys]) => keys)
    t.is(
      rows.find(([, what]) => what.startsWith('record, close'))?.[0],
      'Ctrl+R'
    )
    t.is(rows.find(([, what]) => what.startsWith('play / stop'))?.[0], 'Ctrl+P')

    t.regex(
      offerText(
        {
          tempo: 110,
          quantize: 'off',
          click: false,
          beatsPerBar: 4,
          loopTicks: 1536,
          layers: [[{ midi: 60, tick: 0, length: 96, velocity: 80 }]],
        },
        200
      ),
      /Ctrl\+P plays it/v
    )
  }
)

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'ava'
import { render } from 'ink-testing-library'
import React from 'react'
import Keyboard, { cellColors, layoutKeyboard } from '../components/keyboard.js'
import LoopLine from '../components/loop-line.js'
import PianoRoll from '../components/piano-roll.js'
import { PPQ } from '../looper.js'
import { midiFor } from '../notes.js'
import { resolveOptions } from '../options.js'
import { currentTheme, ink, paper, setTheme } from '../theme.js'

const read = (theme: unknown) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'tpiano-theme-'))
  const file = path.join(folder, 'settings.json')
  fs.writeFileSync(file, JSON.stringify({ theme }))
  const result = resolveOptions({ flags: {}, file })
  fs.rmSync(folder, { recursive: true, force: true })
  return { result, file }
}

test('the theme setting takes auto, dark or light and turns down anything else', (t) => {
  t.is(read('light').result.options.theme, 'light')
  t.is(read('dark').result.options.theme, 'dark')
  t.is(read('auto').result.options.theme, 'auto')
  const { result, file } = read('white')
  t.is(result.options.theme, 'auto')
  t.deepEqual(result.fileProblems, [
    `"theme" in ${file} must be one of: auto, dark, light, so it was skipped`,
  ])
})

test.serial('the dark theme keeps the usual terminal colours', (t) => {
  t.is(currentTheme(), 'dark')
  t.is(ink('yellow'), 'yellow')
  t.is(ink(undefined), undefined)
  t.is(paper('gray'), 'gray')
  t.deepEqual(cellColors({ color: 'yellow' }), { color: 'yellow' })
})

test.serial('the light theme darkens colours for a white background', (t) => {
  setTheme('light')
  try {
    // Yellow and cyan text vanish on white, so they become deeper tones.
    t.is(ink('yellow'), '#7d4e00')
    t.is(ink('cyan'), '#0a6b7c')
    t.is(ink('red'), '#a40e26')
    t.is(ink('whiteBright'), 'black')
    t.is(ink(undefined), undefined)
    // A key out of reach turns pale rather than grey.
    t.is(paper('gray'), '#d0d7de')
  } finally {
    setTheme('dark')
  }
})

test.serial(
  'in the light theme the keys keep their own white and black',
  (t) => {
    setTheme('light')
    try {
      const rows = layoutKeyboard({
        startOctave: 4,
        octaves: 1,
        playOctave: 4,
        stateOf: (midi) => (midi === midiFor('C', 4) ? 'down' : 'idle'),
        monochrome: false,
      })
      const cells = rows.flat()
      const colorsOf = (find: (cell: (typeof cells)[number]) => boolean) =>
        cellColors(cells.find((cell) => find(cell))!)
      // A white key's label, black on white.
      t.deepEqual(
        colorsOf((cell) => cell.char === 'S'),
        { color: 'black', backgroundColor: 'white' }
      )
      // A black key's label, white on black.
      t.deepEqual(
        colorsOf((cell) => cell.char === 'W'),
        { color: 'whiteBright', backgroundColor: 'black' }
      )
      // A held key stays lit as in the dark theme.
      t.deepEqual(
        colorsOf((cell) => cell.char === 'A'),
        { color: 'black', backgroundColor: 'cyan' }
      )
      // The octave marker under the keys sits on the terminal's background.
      t.deepEqual(
        colorsOf(
          (cell) => cell.char === 'C' && cell.backgroundColor === undefined
        ),
        { color: '#7d4e00' }
      )
    } finally {
      setTheme('dark')
    }
  }
)

test.serial(
  'the keyboard, the loop line and the roll draw in the light theme',
  (t) => {
    setTheme('light')
    try {
      const keyboard = render(
        <Keyboard
          startOctave={4}
          octaves={1}
          playOctave={4}
          stateOf={() => 'idle'}
        />
      )
      t.regex(keyboard.lastFrame() ?? '', /C4/v)
      keyboard.unmount()
      const roll = render(
        <PianoRoll
          notes={[
            { midi: midiFor('C', 4), tick: 0, length: PPQ, newest: true },
          ]}
          loopTicks={4 * PPQ}
          position={0.25}
          width={30}
          height={6}
        />
      )
      t.regex(roll.lastFrame() ?? '', /C4/v)
      roll.unmount()
      const line = render(
        <LoopLine
          view={{
            state: 'playing',
            tempo: 96,
            bars: 2,
            recordedBars: 0,
            closingBars: 1,
            layers: 2,
            position: 0.3,
            bar: 1,
            beat: 3,
            metronome: true,
            quantize: 'off',
          }}
          width={60}
        />
      )
      t.regex(line.lastFrame() ?? '', /2 bars/v)
      line.unmount()
    } finally {
      setTheme('dark')
    }
  }
)

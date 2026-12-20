import { Buffer } from 'node:buffer'
import test from 'ava'
import { render } from 'ink'
import React from 'react'
import { APP_RENDER_OPTIONS as RENDER_OPTIONS } from '@gfargo/tsoundkit/start'
import {
  delay,
  eventually,
  FakeKeys,
  FakeScreen,
  plain,
} from '@gfargo/tsoundkit/testing'
import App from '../app.js'

/**
Wait until the screen has been written to and then left alone for a while,
counting the waits asked for rather than the clock: on a busy machine the
frame is late, and a fixed wait would measure it half drawn.
*/
const settled = async (writes: string[], quiet = 10, limit = 1000) => {
  let last = -1
  let still = 0
  for (let waited = 0; waited < limit && still < quiet; waited++) {
    // eslint-disable-next-line no-await-in-loop
    await delay(10)
    if (writes.length > 0 && writes.length === last) {
      still++
    } else {
      last = writes.length
      still = 0
    }
  }
}

/**
Bytes written when Z moves the octave down a step after the first frame,
with or without Ink rewriting only the lines that changed.
*/
const octaveStep = async (incrementalRendering: boolean) => {
  const stdout = new FakeScreen(100, 30)
  const writes = stdout.frames
  const stdin = new FakeKeys()
  const bytesFrom = (from: number) =>
    writes
      .slice(from)
      .reduce((total, data) => total + Buffer.byteLength(data), 0)
  const instance = render(<App />, {
    // The terminal's own options, but with no alternate screen to open or
    // kitty query to answer: those are written once, at the start.
    ...RENDER_OPTIONS,
    alternateScreen: false,
    kittyKeyboard: undefined,
    incrementalRendering,
    // Ink would otherwise take a CI runner for no terminal at all.
    interactive: true,
    stdout: stdout as unknown as NodeJS.WriteStream,
    stdin: stdin as unknown as NodeJS.ReadStream,
    exitOnCtrlC: false,
    patchConsole: false,
  })
  await settled(writes)
  const first = bytesFrom(0)
  const after = writes.length
  stdin.write('z')
  await eventually(() => writes.length > after)
  await settled(writes)
  const step = bytesFrom(after)
  const text = writes.slice(after).join('')
  instance.unmount()
  return { first, step, text }
}

test('tPiano rewrites only the lines that change', (t) => {
  t.true(RENDER_OPTIONS.incrementalRendering)
})

test('a small change writes a fraction of the screen', async (t) => {
  const whole = await octaveStep(false)
  const lines = await octaveStep(true)
  // Only the octave in the header and the labels under the keys change, and
  // each line only from where it differs: "octave 4" becomes "octave 3".
  t.true(lines.text.includes('\u{1B}[17G\u{1B}[K'))
  t.true(lines.text.includes('\u{1B}[4G\u{1B}[K'))
  const shown = plain(lines.text)
  t.true(shown.startsWith('3'))
  t.false(shown.includes('octave'))
  t.false(shown.includes('│'))
  // Drawing the whole screen again writes more than the first frame did.
  t.true(whole.step > whole.first)
  t.true(lines.step * 3 < whole.step)
})

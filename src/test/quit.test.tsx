import test from 'ava'
import {
  delay,
  eventually,
  kittyKey,
  temporaryFolder,
} from '@gfargo/tsoundkit/testing'
import {
  fakeLoopEngine,
  LAST_LOOP,
  reading,
  recordingOutput,
  renderSized,
} from './app-helpers.js'
import { saveTestSet } from './helpers.js'

/*
Ctrl+C is tPiano's own, not Ink's: it quits from every screen, once, on its
press.
*/

const CTRL_C = '\u{3}'
const CTRL_C_DOWN = kittyKey('c', 'press', { ctrl: true })
const CTRL_C_REPEAT = kittyKey('c', 'repeat', { ctrl: true })
const CTRL_C_UP = kittyKey('c', 'release', { ctrl: true })

/**
Whether the app ends within `ms`: Ink unmounts it and lets go of the keys.
(The test screen never confirms a write, so \`waitUntilExit\` would wait for
good.)
*/
const exits = async (
  app: { stdin: { listenerCount(event: string): number } },
  ms = 1000
): Promise<boolean> => {
  const until = Date.now() + ms
  while (Date.now() < until) {
    if (app.stdin.listenerCount('readable') === 0) {
      return true
    }

    // eslint-disable-next-line no-await-in-loop -- polling
    await delay(10)
  }

  return false
}

const props = { noticeMs: 60_000 }

test('Ctrl+C quits from the piano', async (t) => {
  const app = renderSized(props, 80, 24)
  t.true(await reading(app.stdin))
  app.stdin.write(CTRL_C)
  t.true(await exits(app))
  app.unmount()
})

test('Ctrl+C quits on its press in a kitty terminal', async (t) => {
  const app = renderSized(props, 80, 24)
  t.true(await reading(app.stdin))
  app.stdin.write(CTRL_C_DOWN)
  t.true(await exits(app))
  app.unmount()
})

test("Ctrl+C's repeat and release don't quit", async (t) => {
  const app = renderSized(props, 80, 24)
  t.true(await reading(app.stdin))
  app.stdin.write(CTRL_C_REPEAT)
  app.stdin.write(CTRL_C_UP)
  t.false(await exits(app, 300))
  t.true(app.frame().includes('octave'))
  app.unmount()
})

test('Ctrl+C quits from the help', async (t) => {
  const app = renderSized(props, 80, 24)
  t.true(await reading(app.stdin))
  app.stdin.write('?')
  t.true(await eventually(() => app.frame().includes('closes help')))
  app.stdin.write(CTRL_C)
  t.true(await exits(app))
  app.unmount()
})

test('Ctrl+C quits from the sample picker', async (t) => {
  const directory = temporaryFolder('tpiano-quit-', t)
  saveTestSet(directory, 'kit', { frequencies: [200, 400, 800] })
  const app = renderSized(
    { ...props, output: recordingOutput().output, sampleDirectory: directory },
    80,
    24
  )
  t.true(await reading(app.stdin))
  app.stdin.write('`')
  t.true(await eventually(() => app.frame().includes('Play a sample set')))
  app.stdin.write(CTRL_C_DOWN)
  t.true(await exits(app))
  app.unmount()
})

test('Ctrl+C quits from the too-small screen', async (t) => {
  const app = renderSized(props, 30, 8)
  t.true(await reading(app.stdin))
  t.true(await eventually(() => app.frame().includes('bigger window')))
  app.stdin.write(CTRL_C)
  t.true(await exits(app))
  app.unmount()
})

test('Ctrl+C quits while the start offers the last loop', async (t) => {
  const app = renderSized(
    {
      ...props,
      output: recordingOutput('stream', fakeLoopEngine()).output,
      lastLoop: LAST_LOOP,
    },
    80,
    24
  )
  t.true(await reading(app.stdin))
  t.true(await eventually(() => app.frame().includes('starts fresh')))
  app.stdin.write(CTRL_C)
  t.true(await exits(app))
  app.unmount()
})

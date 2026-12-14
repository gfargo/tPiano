import { EventEmitter } from 'node:events'
import test from 'ava'
import { render as renderInk } from 'ink'
import React from 'react'
import App, { headerLayout, type AppProps } from '../app.js'
import type { NoteOutput } from '../audio/output.js'

const delay = async (ms: number) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms)
  })

const POLL_MS = 10

/**
Whether `check` comes true within `ms` of the test's own timers, as in the
app's tests.
*/
const eventually = async (check: () => boolean | undefined, ms = 2000) => {
  for (let waited = 0; !check() && waited < ms; waited += POLL_MS) {
    // eslint-disable-next-line no-await-in-loop
    await delay(POLL_MS)
  }

  return check() === true
}

/**
A streaming player that plays nothing, with every sound.
*/
const quietOutput = (): NoteOutput => ({
  kind: 'stream',
  name: 'sox',
  canDamp: true,
  setSound() {
    // Not heard in these tests.
  },
  listen: () => () => undefined,
  noteOn() {
    // Not heard.
  },
  noteOff() {
    // Not heard.
  },
  stopAll() {
    // Not heard.
  },
  close() {
    // Nothing to close.
  },
})

test('a narrow header keeps the octave, pedal, take and sound', (t) => {
  const state = { octave: 4, sustain: false, taking: 'off' as const }
  // Wide: everything, with the title.
  t.deepEqual(headerLayout({ ...state, width: 98, sound: 'electric-piano' }), {
    title: true,
    label: 'electric piano',
  })
  // The whole header, with a take and the electric piano, is 53 columns.
  t.deepEqual(
    headerLayout({
      ...state,
      taking: 'recording',
      width: 53,
      sound: 'electric-piano',
    }),
    { title: true, label: 'electric piano' }
  )
  t.deepEqual(
    headerLayout({
      ...state,
      taking: 'recording',
      width: 52,
      sound: 'electric-piano',
    }),
    { title: true, label: 'e-piano' }
  )
  // At the smallest window the title goes before the sound.
  t.deepEqual(
    headerLayout({
      ...state,
      taking: 'recording',
      width: 42,
      sound: 'electric-piano',
    }),
    { title: false, label: 'e-piano' }
  )
  t.deepEqual(headerLayout({ ...state, width: 42, sound: 'organ' }), {
    title: true,
    label: 'organ',
  })
  // The piano needs no label.
  t.deepEqual(headerLayout({ ...state, width: 42, sound: 'piano' }), {
    title: true,
  })
  // A sample set goes by its name, with "sampled" where it fits.
  const sampled = {
    ...state,
    sound: 'sampled' as const,
    sampled: { name: 'hum' },
  }
  t.deepEqual(headerLayout({ ...sampled, width: 44 }), {
    title: true,
    label: 'hum (sampled)',
  })
  t.deepEqual(headerLayout({ ...sampled, width: 43 }), {
    title: true,
    label: 'hum',
  })
})

/**
The app drawn in a window of a given size.
*/
const renderSized = (props: AppProps, columns: number, rows: number) => {
  const frames: string[] = []
  const stdout = Object.assign(new EventEmitter(), {
    columns,
    rows,
    write(frame: string) {
      frames.push(frame)
    },
  })
  const stdin = Object.assign(new EventEmitter(), {
    // eslint-disable-next-line @typescript-eslint/naming-convention
    isTTY: true,
    // Ink reads until it gets null.
    // eslint-disable-next-line @typescript-eslint/no-restricted-types
    data: null as string | null,
    setEncoding() {
      // Nothing to set.
    },
    setRawMode() {
      // Nothing to set.
    },
    resume() {
      // Nothing to resume.
    },
    pause() {
      // Nothing to pause.
    },
    ref() {
      // Nothing to hold.
    },
    unref() {
      // Nothing to let go.
    },
    read() {
      const { data } = stdin
      stdin.data = null
      return data
    },
    write(data: string) {
      stdin.data = data
      stdin.emit('readable')
      stdin.emit('data', data)
    },
  })
  const instance = renderInk(<App {...props} />, {
    stdout: stdout as unknown as NodeJS.WriteStream,
    stderr: stdout as unknown as NodeJS.WriteStream,
    stdin: stdin as unknown as NodeJS.ReadStream,
    debug: true,
    exitOnCtrlC: false,
    patchConsole: false,
  })
  return {
    lastFrame: () => frames.at(-1),
    stdin,
    unmount() {
      instance.unmount()
    },
  }
}

test('at the smallest window the header shows the octave, pedal, take and sound', async (t) => {
  const { lastFrame, stdin, unmount } = renderSized(
    { output: quietOutput(), sound: 'electric-piano' },
    44,
    12
  )
  t.true(await eventually(() => stdin.listenerCount('readable') > 0))
  stdin.write('\u{1B}[99u') // C down: a take
  t.true(
    await eventually(() =>
      lastFrame()
        ?.split('\n', 1)[0]
        ?.includes('octave 4  sustain off  ○ take  e-piano')
    )
  )
  unmount()
})

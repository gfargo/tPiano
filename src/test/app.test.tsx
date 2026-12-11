import test from 'ava'
import { render } from 'ink-testing-library'
import React from 'react'
import App, { type AppProps } from '../app.js'
import type { NoteOutput, OutputEvents } from '../audio/output.js'

const delay = async (ms: number) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms)
  })

const renderApp = (props: AppProps = {}) => render(<App {...props} />)

test('renders the piano and controls', (t) => {
  const { lastFrame, unmount } = renderApp()
  const frame = lastFrame() ?? ''
  t.true(frame.includes('tPiano'))
  t.true(frame.includes('octave 4'))
  t.true(frame.includes('no player found'))
  t.true(frame.includes('? help'))
  unmount()
})

test('opens and closes the help', async (t) => {
  const { lastFrame, stdin, unmount } = renderApp()
  await delay(20)
  stdin.write('?')
  await delay(20)
  t.true(lastFrame()?.includes('Key release: estimated'))
  t.true(lastFrame()?.includes('Ctrl+Z'))
  stdin.write('\u{1B}')
  await delay(60)
  t.false(lastFrame()?.includes('Key release'))
  unmount()
})

test('holds and releases notes with real key events', async (t) => {
  const { lastFrame, stdin, unmount } = renderApp()
  await delay(20)
  stdin.write('\u{1B}[97u') // A down
  stdin.write('\u{1B}[100u') // D down
  await delay(20)
  t.true(lastFrame()?.includes('C4 E4'))
  t.false(lastFrame()?.includes('releases estimated'))
  stdin.write('\u{1B}[97;1:3u') // A up
  await delay(20)
  t.false(lastFrame()?.includes('C4 E4'))
  t.true(lastFrame()?.includes('E4'))
  unmount()
})

test('changes octave once per key press', async (t) => {
  const { lastFrame, stdin, unmount } = renderApp()
  await delay(20)
  stdin.write('\u{1B}[120u') // X down
  stdin.write('\u{1B}[120;1:3u') // X up
  await delay(20)
  t.true(lastFrame()?.includes('octave 5'))
  unmount()
})

test('estimates releases in terminals without them', async (t) => {
  const { lastFrame, stdin, unmount } = renderApp()
  await delay(20)
  stdin.write('g')
  await delay(20)
  t.true(lastFrame()?.includes('G4'))
  t.true(lastFrame()?.includes('releases estimated'))
  await delay(700)
  t.false(lastFrame()?.includes('G4'))
  unmount()
})

const recordingOutput = (kind: NoteOutput['kind'] = 'stream') => {
  const events: string[] = []
  let listener: OutputEvents = {}
  const output: NoteOutput = {
    kind,
    name: kind === 'file' ? 'afplay' : 'sox',
    canDamp: kind !== 'file',
    listen(next) {
      listener = next
      return () => undefined
    },
    noteOn(midi) {
      events.push(`on ${midi}`)
    },
    noteOff(midi) {
      events.push(`off ${midi}`)
    },
    stopAll() {
      events.push('all off')
    },
    close() {
      // Nothing to close.
    },
  }
  return {
    events,
    output,
    end(midi: number) {
      listener.noteEnd?.(midi)
    },
  }
}

test('plays a note on key down and releases it on key up', async (t) => {
  const { events, output } = recordingOutput()
  const { lastFrame, stdin, unmount } = renderApp({ output })
  await delay(20)
  t.true(lastFrame()?.includes('sound: sox'))
  stdin.write('\u{1B}[97u') // A down
  await delay(20)
  t.deepEqual(events, ['on 60'])
  stdin.write('\u{1B}[97;1:3u') // A up
  await delay(20)
  t.deepEqual(events, ['on 60', 'off 60'])
  unmount()
})

test('clears a ringing note from the screen when the output says it ended', async (t) => {
  const { output, end } = recordingOutput()
  const { lastFrame, stdin, unmount } = renderApp({ output })
  await delay(20)
  stdin.write('\u{1B}[32u') // Space down: pedal
  stdin.write('\u{1B}[97u') // A down
  stdin.write('\u{1B}[97;1:3u') // A up, still ringing on the pedal
  await delay(20)
  const playingLine = () =>
    (lastFrame() ?? '').split('\n').some((line) => line.trim() === 'C4')
  t.true(playingLine())
  end(60)
  await delay(20)
  t.false(playingLine())
  unmount()
})

test('shows the notice about faster sound', (t) => {
  const { output } = recordingOutput('file')
  const { lastFrame, unmount } = renderApp({
    output,
    notice:
      'Notes start late through afplay. For instant notes: brew install sox',
  })
  t.true(lastFrame()?.includes('brew install sox'))
  unmount()
})

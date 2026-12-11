import test from 'ava'
import { render } from 'ink-testing-library'
import React from 'react'
import App from '../app.js'

const delay = async (ms: number) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms)
  })

const renderApp = () => render(<App soundsDirectory="/nonexistent" />)

test('renders the piano and controls', (t) => {
  const { lastFrame, unmount } = renderApp()
  const frame = lastFrame() ?? ''
  t.true(frame.includes('tPiano'))
  t.true(frame.includes('octave 4'))
  t.true(frame.includes('no player found'))
  t.true(frame.includes('Key release: waiting for the first key'))
  unmount()
})

test('holds and releases notes with real key events', async (t) => {
  const { lastFrame, stdin, unmount } = renderApp()
  await delay(20)
  stdin.write('\u{1B}[97u') // A down
  stdin.write('\u{1B}[100u') // D down
  await delay(20)
  t.true(lastFrame()?.includes('C4 E4'))
  t.true(lastFrame()?.includes('reported by your terminal'))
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
  t.true(lastFrame()?.includes('estimated'))
  await delay(700)
  t.false(lastFrame()?.includes('G4'))
  unmount()
})

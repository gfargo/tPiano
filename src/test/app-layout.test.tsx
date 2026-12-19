import test from 'ava'
import { delay, eventually } from '@gfargo/tsoundkit/testing'
import { setLayout } from '../layout.js'
import { midiFor } from '../notes.js'
import { reading, recordingOutput, renderApp } from './app-helpers.js'

test.afterEach.always(() => {
  setLayout('qwerty')
})

test.serial(
  'on AZERTY, Q plays C, W moves down an octave and , mutes',
  async (t) => {
    setLayout('azerty')
    const { output, events } = recordingOutput()
    const { lastFrame, stdin, unmount } = renderApp({ output })
    t.true(await reading(stdin))
    t.true(
      await eventually(() =>
        lastFrame()?.includes('Q–Ù play  Z–P sharps  N pedal  W X octave')
      )
    )
    stdin.write('q')
    t.true(await eventually(() => events.includes(`on ${midiFor('C', 4)}`)))
    stdin.write('w')
    await delay(20)
    stdin.write('s')
    t.true(await eventually(() => events.includes(`on ${midiFor('D', 3)}`)))
    // A is in Q's place, where tPiano has no key.
    stdin.write('a')
    await delay(20)
    t.false(events.includes(`on ${midiFor('A', 3)}`))
    stdin.write(',')
    t.true(await eventually(() => lastFrame()?.includes('octave 3  muted')))
    unmount()
  }
)

test.serial('on Dvorak, B is the pedal and N plays a note', async (t) => {
  setLayout('dvorak')
  const { output, events } = recordingOutput()
  const { lastFrame, stdin, unmount } = renderApp({ output })
  t.true(await reading(stdin))
  t.true(await eventually(() => lastFrame()?.includes('B pedal')))
  stdin.write('n')
  t.true(await eventually(() => events.includes(`on ${midiFor('D', 5)}`)))
  // - is still the tempo key, not a note.
  stdin.write('-')
  await delay(20)
  t.false(events.includes(`on ${midiFor('F', 5)}`))
  unmount()
})

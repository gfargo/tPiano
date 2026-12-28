import test from 'ava'
import { eventually, kittyKey } from '@gfargo/tsoundkit/testing'
import type {
  MidiInputEvent,
  MidiInputListener,
} from '@gfargo/tsoundkit/midi-input'
import type { AppProps } from '../app.js'
import type { Looper } from '../looper.js'
import {
  fakeLoopEngine,
  LAST_LOOP,
  pedalDown,
  recordingOutput,
  renderApp,
  reportReleases,
} from './app-helpers.js'

/**
A MIDI keyboard the test plays, plugged in from the start or later.
*/
const fakeMidi = (...plugged: string[]) => {
  const devices = [...plugged]
  let listener: MidiInputListener | undefined
  const send = (event: MidiInputEvent) => {
    listener?.event?.(event)
  }

  const from = (note: number) => ({
    device: 'Keys',
    channel: 0,
    key: `midi 0 0 ${note}`,
    note,
  })
  return {
    midi: {
      devices,
      listen(next: MidiInputListener) {
        listener = next
        return () => {
          listener = undefined
        }
      },
    },
    listening: () => listener !== undefined,
    strike(note: number, velocity = 80) {
      send({ type: 'noteOn', ...from(note), velocity })
    },
    letGo(note: number) {
      send({ type: 'noteOff', ...from(note) })
    },
    pedal(down: boolean) {
      send({ type: 'pedal', down })
    },
    plugIn(name: string) {
      devices.push(name)
      listener?.devices?.({ connected: [name], gone: [] })
    },
    pullOut(name: string) {
      devices.splice(devices.indexOf(name), 1)
      listener?.devices?.({ connected: [], gone: [name] })
    },
  }
}

const start = async (props: AppProps = {}, ...plugged: string[]) => {
  const keyboard = fakeMidi(...plugged)
  const recording = recordingOutput('stream', props.output?.loopEngine)
  const app = renderApp({
    output: recording.output,
    midi: keyboard.midi,
    ...props,
  })
  await eventually(() => keyboard.listening() && recording.listening())
  return { ...keyboard, ...recording, ...app }
}

test('a MIDI keyboard plays notes as hard as they are struck', async (t) => {
  const { strike, letGo, events, velocities, lastFrame, unmount } =
    await start()
  strike(60, 33)
  strike(64, 127)
  t.true(await eventually(() => lastFrame()?.includes('C4 E4')))
  letGo(60)
  t.true(await eventually(() => !lastFrame()?.includes('C4 E4')))
  t.deepEqual(events, ['on 60', 'on 64', 'off 60'])
  t.deepEqual(velocities, [33, 127])
  unmount()
})

test('it plays all 88 keys, whatever the octave, and nothing past them', async (t) => {
  const { strike, events, unmount } = await start({ initialOctave: 7 })
  for (const note of [20, 21, 108, 109]) {
    strike(note)
  }

  t.deepEqual(events, ['on 21', 'on 108'])
  unmount()
})

test("the keyboard's pedal holds notes let go, until it comes up", async (t) => {
  const { strike, letGo, pedal, events, lastFrame, unmount } = await start()
  pedal(true)
  t.true(await eventually(() => pedalDown(lastFrame())))
  strike(60)
  strike(64)
  letGo(60)
  t.deepEqual(events, ['on 60', 'on 64'])
  // The key still down goes on sounding.
  pedal(false)
  t.deepEqual(events, ['on 60', 'on 64', 'off 60'])
  t.true(await eventually(() => !pedalDown(lastFrame())))
  unmount()
})

test('a note held on both keyboards ends when both let go', async (t) => {
  const { strike, letGo, events, stdin, unmount } = await start()
  t.true(await reportReleases(stdin))
  strike(60)
  stdin.write(kittyKey('a'))
  t.true(await eventually(() => events.length === 2))
  letGo(60)
  t.false(events.includes('off 60'))
  stdin.write(kittyKey('a', 'release'))
  t.true(await eventually(() => events.includes('off 60')))
  unmount()
})

test('Esc lets go of its keys too', async (t) => {
  const { strike, letGo, events, stdin, lastFrame, unmount } = await start()
  strike(60)
  strike(64)
  t.true(await eventually(() => lastFrame()?.includes('C4 E4')))
  stdin.write('\u{1B}')
  t.true(await eventually(() => events.includes('all off')))
  t.true(await eventually(() => !lastFrame()?.includes('C4 E4')))
  const before = events.length
  letGo(60)
  t.is(events.length, before)
  unmount()
})

test('its notes are recorded into the loop with their velocity', async (t) => {
  const engine = fakeLoopEngine()
  const { output } = recordingOutput('stream', engine)
  let looper: Looper | undefined
  const { strike, letGo, stdin, unmount } = await start({
    output,
    keepLoop(made) {
      looper = made
      return () => undefined
    },
  })
  stdin.write('\r')
  t.true(await eventually(() => looper?.running))
  // Past the bar counted in, at 96 bpm and 9600 frames a second.
  engine.advance(9600 * 3)
  strike(62, 45)
  engine.advance(2400)
  letGo(62)
  engine.advance(9600)
  stdin.write('\r')
  t.true(await eventually(() => looper?.hasLoop))
  const [note, ...more] = looper!.notes()
  t.is(more.length, 0)
  t.is(note?.midi, 62)
  t.is(note?.velocity, 45)
  unmount()
})

test('a note lets the loop from last time go, as a letter does', async (t) => {
  const { output } = recordingOutput('stream', fakeLoopEngine())
  const { strike, lastFrame, unmount } = await start({
    output,
    lastLoop: LAST_LOOP,
  })
  t.true(lastFrame()?.includes('any other key starts fresh'))
  strike(60)
  t.true(await eventually(() => lastFrame()?.includes('Starting fresh')))
  unmount()
})

test('the header names it, plugged in or out while playing', async (t) => {
  const { plugIn, pullOut, preparedNotes, lastFrame, unmount } = await start()
  t.false(lastFrame()?.includes('midi'))
  t.false(preparedNotes.at(-1)!.includes(36))
  plugIn('KeyStep 37')
  t.true(await eventually(() => lastFrame()?.includes('midi: KeyStep 37')))
  t.true(lastFrame()?.includes('KeyStep 37 connected'))
  // The keys the letters don't reach are made ready.
  t.true(await eventually(() => preparedNotes.at(-1)!.includes(36)))
  t.is(new Set(preparedNotes.at(-1)).size, preparedNotes.at(-1)!.length)
  pullOut('KeyStep 37')
  t.true(await eventually(() => !lastFrame()?.includes('midi: KeyStep')))
  t.true(lastFrame()?.includes('KeyStep 37 unplugged'))
  unmount()
})

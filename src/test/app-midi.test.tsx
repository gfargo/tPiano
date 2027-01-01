import { setTimeout as delay } from 'node:timers/promises'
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

const buttonEvent = (name: string, value: number): MidiInputEvent => ({
  type: 'control',
  // The track buttons pick loops only beside device buttons.
  device: name.startsWith('track') ? 'Launchkey MK3 49' : 'Keys',
  channel: 0,
  controller: 1,
  value,
  control: { kind: 'button', name },
})

/**
A MIDI keyboard the test plays, plugged in from the start or later.
*/
const fakeMidi = (...plugged: string[]) => {
  const devices = [...plugged]
  const listeners = new Set<MidiInputListener>()
  const send = (event: MidiInputEvent) => {
    for (const listener of listeners) {
      listener.event?.(event)
    }
  }

  const change = (connected: string[], gone: string[]) => {
    for (const listener of listeners) {
      listener.devices?.({ connected, gone })
    }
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
        listeners.add(next)
        return () => {
          listeners.delete(next)
        }
      },
    },
    listening: () => listeners.size > 0,
    strike(note: number, velocity = 80) {
      send({ type: 'noteOn', ...from(note), velocity })
    },
    letGo(note: number) {
      send({ type: 'noteOff', ...from(note) })
    },
    bend(value: number) {
      send({ type: 'pitchBend', device: 'Keys', channel: 0, value })
    },
    press(name: string) {
      send(buttonEvent(name, 127))
      send(buttonEvent(name, 0))
    },
    async hold(name: string, ms: number) {
      send(buttonEvent(name, 127))
      await delay(ms)
      send(buttonEvent(name, 0))
    },
    pedal(down: boolean) {
      send({ type: 'pedal', down })
    },
    plugIn(name: string) {
      devices.push(name)
      change([name], [])
    },
    pullOut(name: string) {
      devices.splice(devices.indexOf(name), 1)
      change([], [name])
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

test("the controller's buttons work the loop and pick the sound", async (t) => {
  const engine = fakeLoopEngine()
  const { output, sounds } = recordingOutput('stream', engine)
  let looper: Looper | undefined
  const { strike, letGo, press, lastFrame, unmount } = await start({
    output,
    keepLoop(made) {
      looper = made
      return () => undefined
    },
  })
  press('loop')
  t.true(await eventually(() => lastFrame()?.includes('No loop yet')))
  press('record')
  t.is(looper?.state, 'armed')
  press('loop')
  t.true(await eventually(() => lastFrame()?.includes('Play a note to start')))
  t.is(looper?.state, 'armed')
  engine.advance(9600 * 3)
  strike(62)
  engine.advance(2400)
  letGo(62)
  engine.advance(9600)
  press('loop')
  t.is(looper?.state, 'playing')
  press('play')
  t.is(looper?.state, 'playing')
  press('record')
  t.is(looper?.state, 'overdub')
  press('stop')
  t.is(looper?.state, 'stopped')
  press('stop')
  t.is(looper?.state, 'stopped')
  press('scene launch')
  t.is(looper?.state, 'playing')
  const { metronome, quantize } = looper!
  const played = looper!.notes().map(({ tick }) => tick)
  press('metronome')
  t.is(looper?.metronome, !metronome)
  // It snaps what is recorded and leaves the grid, and Undo puts it back
  // before it takes back a layer.
  press('quantise')
  t.is(looper?.quantize, quantize)
  t.true(looper!.notes().every(({ tick }) => tick % 120 === 0))
  t.notDeepEqual(
    looper!.notes().map(({ tick }) => tick),
    played
  )
  press('undo')
  t.deepEqual(
    looper!.notes().map(({ tick }) => tick),
    played
  )
  press('stop solo mute')
  t.true(await eventually(() => lastFrame()?.includes('muted')))
  press('stop solo mute')
  const before = sounds.length
  press('down')
  t.true(await eventually(() => sounds.length > before))
  t.not(sounds.at(-1), 'piano')
  press('up')
  t.true(await eventually(() => sounds.at(-1) === 'piano'))
  press('undo')
  t.is(looper?.notes().length, 0)
  unmount()
})

test('Record ends the first take, and holding Undo clears the loop', async (t) => {
  const engine = fakeLoopEngine()
  const { output } = recordingOutput('stream', engine)
  let looper: Looper | undefined
  const { strike, letGo, press, hold, lastFrame, unmount } = await start({
    output,
    keepLoop(made) {
      looper = made
      return () => undefined
    },
  })
  const playNote = (note: number) => {
    strike(note)
    engine.advance(2400)
    letGo(note)
    engine.advance(9600)
  }

  press('record')
  engine.advance(9600)
  playNote(60)
  press('record')
  t.is(looper?.state, 'playing')
  // Another sound, and a solo, leave the loop as it is.
  press('down')
  playNote(64)
  t.is(looper?.state, 'playing')
  t.is(looper?.notes().length, 1)
  press('record')
  playNote(67)
  press('record')
  t.is(looper?.notes().length, 2)

  await hold('undo', 1000)
  t.false(looper?.hasLoop)
  t.true(await eventually(() => lastFrame()?.includes('Cleared the loop')))
  press('undo')
  t.is(looper?.notes().length, 2, 'the whole loop is back')
  press('undo')
  press('undo')
  t.true(await eventually(() => lastFrame()?.includes('The loop is empty')))
  unmount()
})

test('Capture keeps what was played, and the track buttons pick loops', async (t) => {
  const engine = fakeLoopEngine()
  const { output } = recordingOutput('stream', engine)
  let looper: Looper | undefined
  const { strike, letGo, press, hold, lastFrame, unmount } = await start({
    output,
    keepLoop(made) {
      looper = made
      return () => undefined
    },
  })
  const shows = async (text: string) =>
    eventually(() => lastFrame()?.includes(text))
  const playNote = (note: number) => {
    strike(note)
    engine.advance(2400)
    letGo(note)
    engine.advance(9600)
  }

  press('capture')
  t.true(await shows('Nothing to capture yet'))
  playNote(60)
  playNote(64)
  press('capture')
  t.is(looper?.state, 'playing')
  t.is(looper?.notes().length, 2)
  t.true(await shows('Captured 2 notes as a loop'))
  playNote(67)
  press('capture')
  t.is(looper?.layerCount, 2)
  t.true(await shows('Captured 1 note as a new layer'))
  press('undo')
  t.is(looper?.layerCount, 1)

  await hold('track right', 1000)
  t.is(looper?.loopIndex, 1)
  t.is(looper?.notes().length, 2, 'a copy')
  t.true(await shows('Copied loop 1 to loop 2'))
  t.true(await shows('loop 2/4'))
  press('stop')
  press('track right')
  t.is(looper?.loopIndex, 2)
  t.true(await shows('Loop 3 of 4 is empty'))
  press('track left')
  press('track left')
  t.is(looper?.loopIndex, 0)
  press('track left')
  t.is(looper?.loopIndex, 3)
  unmount()
})

test('starting fresh takes an empty loop, and the last one stays', async (t) => {
  const engine = fakeLoopEngine()
  const { output } = recordingOutput('stream', engine)
  let looper: Looper | undefined
  const { strike, lastFrame, stdin, unmount } = await start({
    output,
    lastLoop: LAST_LOOP,
    keepLoop(made) {
      looper = made
      return () => undefined
    },
  })
  strike(60)
  t.true(
    await eventually(() => lastFrame()?.includes('Starting fresh on loop 2'))
  )
  t.is(looper?.loopIndex, 1)
  t.false(looper?.hasLoop)
  stdin.write('1')
  t.true(await eventually(() => looper?.loopIndex === 0))
  t.true(looper?.hasLoop)
  stdin.write('#') // Shift+3 on this keyboard is a 3 with Shift.
  t.true(await eventually(() => looper?.loopIndex === 2))
  t.deepEqual(looper?.notes().length, LAST_LOOP.layers.flat().length)
  unmount()
})

test('with every loop full, the last one opens rather than go', async (t) => {
  const { output } = recordingOutput('stream', fakeLoopEngine())
  const { strike, lastFrame, unmount } = await start({
    output,
    lastLoop: {
      ...LAST_LOOP,
      others: [1, 2, 3].map((slot) => ({ ...LAST_LOOP, slot })),
    },
  })
  strike(60)
  t.true(
    await eventually(() => lastFrame()?.includes('All 4 loops have notes'))
  )
  unmount()
})

test('Play opens the loop from last time', async (t) => {
  const { output } = recordingOutput('stream', fakeLoopEngine())
  const { press, lastFrame, unmount } = await start({
    output,
    lastLoop: LAST_LOOP,
  })
  press('play')
  t.true(await eventually(() => lastFrame()?.includes('Opened your last loop')))
  unmount()
})

test('the pitch wheel bends, and is let go of with the keyboard', async (t) => {
  const bends: number[] = []
  const { output } = recordingOutput()
  const { bend, pullOut, stdin, unmount } = await start(
    {
      output: {
        ...output,
        bend(semitones) {
          bends.push(semitones)
        },
      },
    },
    'Keys'
  )
  bend(1)
  bend(-0.5)
  t.deepEqual(bends, [2, -1])
  pullOut('Keys')
  t.is(bends.at(-1), 0)
  bend(1)
  stdin.write('\u{1B}')
  t.true(await eventually(() => bends.at(-1) === 0))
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

test('holding Loop makes the loop twice as long, and a take ends at once', async (t) => {
  const engine = fakeLoopEngine()
  const { output } = recordingOutput('stream', engine)
  let looper: Looper | undefined
  const { strike, letGo, press, hold, lastFrame, unmount } = await start({
    output,
    keepLoop(made) {
      looper = made
      return () => undefined
    },
  })
  press('record')
  engine.advance(9600)
  strike(60)
  engine.advance(2400)
  letGo(60)
  engine.advance(9600)
  await hold('loop', 1000)
  t.is(looper?.state, 'playing', 'the first take ended as Loop went down')
  const { bars } = looper!
  t.is(looper?.notes().length, 1)
  await hold('loop', 1000)
  t.is(looper?.bars, bars * 2)
  t.is(looper?.notes().length, 2)
  t.true(
    await eventually(() => lastFrame()?.includes('the second half a copy'))
  )
  press('undo')
  t.is(looper?.bars, bars)
  t.is(looper?.notes().length, 1)
  t.true(await eventually(() => lastFrame()?.includes('again')))
  unmount()
})

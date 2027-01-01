import test from 'ava'
import { delay, eventually, kittyKey } from '@gfargo/tsoundkit/testing'
import {
  LAST_LOOP,
  fakeLoopEngine,
  reading,
  recordingOutput,
  renderApp,
  reportReleases,
} from './app-helpers.js'

const BACKSLASH = kittyKey('\\')

test('Enter counts in, the first note records and Enter closes the loop', async (t) => {
  const engine = fakeLoopEngine()
  const { output } = recordingOutput('stream', engine)
  const { lastFrame, stdin, unmount } = renderApp({ output })
  await delay(20)
  t.true(await eventually(() => lastFrame()?.includes('Enter records')))
  stdin.write(kittyKey('Enter')) // Enter down
  stdin.write(kittyKey('Enter', 'release')) // Enter up
  await delay(20)
  t.true(await eventually(() => lastFrame()?.includes('counting in')))
  engine.advance(9600)
  stdin.write(kittyKey('a')) // A down
  await delay(20)
  t.true(await eventually(() => lastFrame()?.includes('recording bar 1')))
  engine.advance(4800)
  stdin.write(kittyKey('a', 'release')) // A up
  engine.advance(9600 * 3)
  stdin.write(kittyKey('Enter')) // Enter: close the loop
  t.true(
    await eventually(
      () =>
        lastFrame()?.includes('1 bar  1 layer') === true &&
        lastFrame()?.includes('Enter stops recording') === true
    )
  )
  stdin.write(kittyKey('Space')) // Space: stop
  t.true(await eventually(() => lastFrame()?.includes('loop stopped')))
  unmount()
})

test('with the roll off, a loop draws its notes in lanes under the loop line', async (t) => {
  const engine = fakeLoopEngine()
  const { output } = recordingOutput('stream', engine)
  const { lastFrame, stdin, unmount } = renderApp({ output, roll: 'off' })
  // With key events, so a second press is a press and not told from
  // auto-repeat by the time between the two, which a busy machine stretches.
  t.true(await reportReleases(stdin))
  stdin.write(kittyKey('Enter')) // Enter: count in
  t.true(await eventually(() => lastFrame()?.includes('counting in')))
  t.false(lastFrame()?.includes('C4 │'))
  engine.advance(9600)
  stdin.write(kittyKey('a')) // A down
  engine.advance(4800)
  stdin.write(kittyKey('a', 'release')) // A up
  engine.advance(9600 * 3)
  stdin.write(kittyKey('Enter')) // Enter: close the loop
  const lane = () =>
    (lastFrame() ?? '')
      .split('\n')
      .find((line) => line.trimStart().startsWith('C4 │'))
  t.true(await eventually(() => lane()?.includes('●')))
  stdin.write(BACKSLASH)
  t.true(await eventually(() => lastFrame()?.includes('Press \\ again')))
  stdin.write(BACKSLASH) // Clear the loop: the lanes go
  t.true(await eventually(() => !lastFrame()?.includes('C4 │')))
  unmount()
})

test('a loop shows on a piano roll under the keyboard', async (t) => {
  const engine = fakeLoopEngine()
  const { output } = recordingOutput('stream', engine)
  const { lastFrame, stdin, unmount } = renderApp({ output })
  await delay(20)
  // An empty grid, with no hint: the loop line says what Enter does.
  t.true(await eventually(() => lastFrame()?.includes('┊')))
  t.true(lastFrame()?.includes('Enter records'))
  stdin.write(kittyKey('Enter')) // Enter: count in
  await delay(20)
  engine.advance(9600)
  stdin.write(kittyKey('a')) // A down
  engine.advance(4800)
  stdin.write(kittyKey('a', 'release')) // A up
  engine.advance(9600 * 3)
  stdin.write(kittyKey('Enter')) // Enter: close the loop
  const row = () =>
    (lastFrame() ?? '')
      .split('\n')
      .find((line) => line.trimStart().startsWith('C4   ●'))
  t.true(await eventually(() => row()?.includes('●━')))
  // A row a semitone either side.
  t.true(lastFrame()?.includes('C#4  '))
  t.true(lastFrame()?.includes('B3   '))
  unmount()
})

test('R moves the piano roll on, and keeps the choice', async (t) => {
  const kept: string[] = []
  const { output } = recordingOutput('stream', fakeLoopEngine())
  const { lastFrame, stdin, unmount } = renderApp({
    output,
    onRollChange(roll) {
      kept.push(roll)
      return roll === 'off' ? "Couldn't save it to settings.json" : undefined
    },
  })
  await delay(20)
  // Two octaves, with the empty roll under them.
  t.true(await eventually(() => lastFrame()?.includes('C6')))
  stdin.write(kittyKey('r')) // R
  t.true(
    await eventually(() =>
      lastFrame()?.includes('Piano roll: below the keyboard')
    )
  )
  stdin.write(kittyKey('r')) // R
  t.true(
    await eventually(() =>
      lastFrame()?.includes('Piano roll: beside the keyboard')
    )
  )
  // One octave makes room for the roll beside it.
  t.false(lastFrame()?.includes('C6'))
  t.true(
    lastFrame()
      ?.split('\n')
      .some((line) => line.startsWith(' │') && line.includes('┊'))
  )
  stdin.write(kittyKey('r')) // R
  t.true(
    await eventually(() =>
      lastFrame()?.includes(
        "Piano roll: off. Couldn't save it to settings.json"
      )
    )
  )
  t.false(lastFrame()?.includes('┊'))
  t.true(lastFrame()?.includes('C6'))
  stdin.write(kittyKey('r')) // R
  t.true(await eventually(() => lastFrame()?.includes('Piano roll: auto')))
  t.deepEqual(kept, ['below', 'beside', 'off', 'auto'])
  unmount()
})

test('8 moves the snap grid on through 1/32, shows it and keeps the choice', async (t) => {
  const kept: string[] = []
  const { output } = recordingOutput('stream', fakeLoopEngine())
  const { lastFrame, stdin, unmount } = renderApp({
    output,
    loop: { quantize: '1/16' },
    onQuantizeChange(quantize) {
      kept.push(quantize)
      return quantize === 'off'
        ? "Couldn't save it to settings.json"
        : undefined
    },
  })
  await reading(stdin)
  t.true(await eventually(() => lastFrame()?.includes('snap 1/16')))
  stdin.write('8')
  t.true(await eventually(() => lastFrame()?.includes('Snap to 1/32 notes')))
  t.true(lastFrame()?.includes('snap 1/32'))
  stdin.write('?')
  t.true(await eventually(() => lastFrame()?.includes('octave down / up')))
  stdin.write('\u{1B}[6~') // Page Down
  t.true(
    await eventually(() =>
      lastFrame()?.includes('grid for new notes (now 1/32)')
    )
  )
  stdin.write('?')
  await delay(20)
  stdin.write('8')
  t.true(
    await eventually(() =>
      lastFrame()?.includes("Snap off. Couldn't save it to settings.json")
    )
  )
  t.false(lastFrame()?.includes('snap 1/'))
  stdin.write('8')
  t.true(await eventually(() => lastFrame()?.includes('snap 1/4')))
  t.deepEqual(kept, ['1/32', 'off', '1/4'])
  unmount()
})

test('the tempo keys change the loop tempo', async (t) => {
  const { output } = recordingOutput('stream', fakeLoopEngine())
  const { lastFrame, stdin, unmount } = renderApp({ output })
  await delay(20)
  t.true(await eventually(() => lastFrame()?.includes('96 bpm')))
  stdin.write('=')
  await delay(20)
  stdin.write('+')
  await delay(20)
  t.true(await eventually(() => lastFrame()?.includes('102 bpm')))
  stdin.write('-')
  await delay(20)
  t.true(await eventually(() => lastFrame()?.includes('101 bpm')))
  unmount()
})

test('the 0 key taps the loop tempo', async (t) => {
  const { output } = recordingOutput('stream', fakeLoopEngine())
  const { lastFrame, stdin, unmount } = renderApp({ output })
  await delay(20)
  stdin.write('0')
  await delay(20)
  t.true(
    await eventually(() =>
      lastFrame()?.includes('Tap 0 again to set the tempo')
    )
  )
  unmount()
})

// Serial: the second press is told from auto-repeat by time, which other
// tests running beside it on a slow machine can upset.
test.serial('clearing the loop asks for a second press', async (t) => {
  const engine = fakeLoopEngine()
  const { output } = recordingOutput('stream', engine)
  const { lastFrame, stdin, unmount } = renderApp({ output })
  await delay(20)
  stdin.write('\r')
  await delay(20)
  stdin.write('\\')
  t.true(await eventually(() => lastFrame()?.includes('Press \\ again')))
  // Without key events a second press is told from auto-repeat by the gap.
  await delay(200)
  stdin.write('\\')
  t.true(await eventually(() => lastFrame()?.includes('Enter records')))
  t.true(lastFrame()?.includes('Cleared the loop'))
  unmount()
})

/**
Record a one-bar loop with one note on the fake engine, with key events.
*/
const recordLoop = async (
  engine: ReturnType<typeof fakeLoopEngine>,
  stdin: ReturnType<typeof renderApp>['stdin'],
  lastFrame: () => string | undefined
) => {
  stdin.write(kittyKey('Enter')) // Enter: count in
  await delay(20)
  engine.advance(9600)
  stdin.write(kittyKey('a')) // A down
  engine.advance(4800)
  stdin.write(kittyKey('a', 'release')) // A up
  engine.advance(9600 * 3)
  stdin.write(kittyKey('Enter')) // Enter: close the loop, and record on over it
  return eventually(() => lastFrame()?.includes('1 bar  1 layer'))
}

test('a clear comes back with Backspace and goes again with Ctrl+Y', async (t) => {
  const engine = fakeLoopEngine()
  const { output } = recordingOutput('stream', engine)
  const { lastFrame, stdin, unmount } = renderApp({ output })
  t.true(await reportReleases(stdin))
  t.true(await recordLoop(engine, stdin, lastFrame))
  stdin.write(BACKSLASH)
  t.true(await eventually(() => lastFrame()?.includes('Press \\ again')))
  stdin.write(BACKSLASH)
  t.true(
    await eventually(() =>
      lastFrame()?.includes('Cleared the loop · Backspace brings it back')
    )
  )
  t.true(lastFrame()?.includes('Enter records'))
  stdin.write(kittyKey('Backspace')) // Backspace
  t.true(
    await eventually(() =>
      lastFrame()?.includes('Brought back the loop · Ctrl+Y clears it again')
    )
  )
  t.true(lastFrame()?.includes('loop stopped  1 bar'))
  stdin.write(kittyKey('y', 'press', { ctrl: true })) // Ctrl+Y
  t.true(
    await eventually(() =>
      lastFrame()?.includes('Cleared the loop · Backspace brings it back')
    )
  )
  unmount()
})

test('a \\ question lapses on any other key, even a note', async (t) => {
  const engine = fakeLoopEngine()
  const { output } = recordingOutput('stream', engine)
  const { lastFrame, stdin, unmount } = renderApp({ output })
  t.true(await reportReleases(stdin))
  t.true(await recordLoop(engine, stdin, lastFrame))
  stdin.write(BACKSLASH)
  t.true(await eventually(() => lastFrame()?.includes('Press \\ again')))
  stdin.write(kittyKey('d')) // D down: a note
  stdin.write(kittyKey('d', 'release')) // D up
  t.true(await eventually(() => !lastFrame()?.includes('Press \\ again')))
  // A \\ much later asks again; it doesn't clear.
  stdin.write(BACKSLASH)
  t.true(await eventually(() => lastFrame()?.includes('Press \\ again')))
  t.true(lastFrame()?.includes('1 bar'))
  t.false(lastFrame()?.includes('Enter records'))
  unmount()
})

test('the note on estimated releases waits while \\ asks', async (t) => {
  const engine = fakeLoopEngine()
  const { output } = recordingOutput('stream', engine)
  const { lastFrame, stdin, unmount } = renderApp({
    output,
    lastLoop: LAST_LOOP,
    openLastLoop: true,
  })
  t.true(await reading(stdin))
  // The first key without key events: releases are estimated from now on.
  stdin.write('\\')
  t.true(await eventually(() => lastFrame()?.includes('Press \\ again')))
  await delay(60)
  t.false(lastFrame()?.includes('Key releases'))
  unmount()
})

test('a held \\ never clears the loop', async (t) => {
  const engine = fakeLoopEngine()
  const { output } = recordingOutput('stream', engine)
  const { lastFrame, stdin, unmount } = renderApp({ output })
  t.true(await reportReleases(stdin))
  t.true(await recordLoop(engine, stdin, lastFrame))
  stdin.write(BACKSLASH)
  for (let index = 0; index < 5; index++) {
    stdin.write(kittyKey('\\', 'repeat')) // \\ repeating, held down
  }

  await delay(200)
  t.true(lastFrame()?.includes('1 bar  1 layer'))
  unmount()
})

test('Backspace takes back the last note and Delete the last layer', async (t) => {
  const engine = fakeLoopEngine()
  const { output } = recordingOutput('stream', engine)
  const { lastFrame, stdin, unmount } = renderApp({ output })
  await delay(20)
  stdin.write(kittyKey('Enter')) // Enter: count in
  await delay(20)
  engine.advance(9600)
  stdin.write(kittyKey('a')) // A down
  engine.advance(4800)
  stdin.write(kittyKey('a', 'release')) // A up
  stdin.write(kittyKey('s')) // S down
  engine.advance(4800)
  stdin.write(kittyKey('s', 'release')) // S up
  engine.advance(9600 * 2)
  stdin.write(kittyKey('Enter')) // Enter: close the loop
  await delay(20)
  t.true(await eventually(() => lastFrame()?.includes('1 layer')))
  stdin.write('\u{7F}') // Backspace
  await delay(20)
  t.true(await eventually(() => lastFrame()?.includes('Took back D4')))
  t.true(await eventually(() => lastFrame()?.includes('1 layer')))
  stdin.write('\u{1B}[3~') // Delete
  await delay(20)
  t.true(await eventually(() => lastFrame()?.includes('0 layers')))
  stdin.write('\u{7F}') // Backspace
  await delay(20)
  t.true(await eventually(() => lastFrame()?.includes('Nothing to undo')))
  unmount()
})

test('Ctrl+Y brings back what Backspace and Delete took back', async (t) => {
  const engine = fakeLoopEngine()
  const { events, output } = recordingOutput('stream', engine)
  const { lastFrame, stdin, unmount } = renderApp({ output })
  await delay(20)
  stdin.write(kittyKey('Enter')) // Enter: count in
  await delay(20)
  engine.advance(9600)
  stdin.write(kittyKey('a')) // A down
  engine.advance(4800)
  stdin.write(kittyKey('a', 'release')) // A up
  stdin.write(kittyKey('s')) // S down
  engine.advance(4800)
  stdin.write(kittyKey('s', 'release')) // S up
  engine.advance(9600 * 2)
  stdin.write(kittyKey('Enter')) // Enter: close the loop
  await delay(20)
  t.true(await eventually(() => lastFrame()?.includes('1 layer')))
  stdin.write('\u{7F}') // Backspace
  t.true(await eventually(() => lastFrame()?.includes('Took back D4')))
  const played = events.length
  stdin.write(kittyKey('y', 'press', { ctrl: true })) // Ctrl+Y
  t.true(await eventually(() => lastFrame()?.includes('Brought back D4')))
  // Y plays a note, but not with Ctrl.
  t.is(events.length, played)
  stdin.write('\u{19}') // Ctrl+Y, without key releases
  t.true(await eventually(() => lastFrame()?.includes('Nothing to bring back')))
  t.is(events.length, played)
  stdin.write('\u{1B}[3~') // Delete
  t.true(await eventually(() => lastFrame()?.includes('0 layers')))
  stdin.write('\u{19}') // Ctrl+Y
  t.true(await eventually(() => lastFrame()?.includes('Brought back a layer')))
  t.true(await eventually(() => lastFrame()?.includes('1 layer')))
  unmount()
})

test('* snaps the loop to the grid, and Backspace and Ctrl+Y undo and redo it', async (t) => {
  const engine = fakeLoopEngine()
  const { output } = recordingOutput('stream', engine)
  const { lastFrame, stdin, unmount } = renderApp({
    output,
    loop: { quantize: 'off' },
  })
  await delay(20)
  stdin.write('*')
  t.true(await eventually(() => lastFrame()?.includes('Nothing to snap yet')))
  stdin.write(kittyKey('Enter')) // Enter: count in
  await delay(20)
  engine.advance(9600)
  stdin.write(kittyKey('a')) // A down, on the beat
  engine.advance(2400)
  stdin.write(kittyKey('a', 'release')) // A up
  stdin.write(kittyKey('s')) // S down, a sixteenth late
  engine.advance(2400)
  stdin.write(kittyKey('s', 'release')) // S up
  engine.advance(9600 * 3)
  stdin.write(kittyKey('Enter')) // Enter: close the loop
  t.true(await eventually(() => lastFrame()?.includes('1 layer')))
  stdin.write('*')
  t.true(
    await eventually(() =>
      lastFrame()?.includes('Pick a grid with 8 first, then * snaps the loop')
    )
  )
  stdin.write('8')
  t.true(await eventually(() => lastFrame()?.includes('Snap to 1/4 notes')))
  stdin.write('*')
  t.true(
    await eventually(() =>
      lastFrame()?.includes('Snapped 1 note to 1/4; Backspace puts them back')
    )
  )
  stdin.write('*')
  t.true(
    await eventually(() =>
      lastFrame()?.includes('Every note is on the 1/4 grid already')
    )
  )
  stdin.write('\u{7F}') // Backspace
  t.true(
    await eventually(() =>
      lastFrame()?.includes('Put 1 note back where you played them')
    )
  )
  stdin.write(kittyKey('y', 'press', { ctrl: true })) // Ctrl+Y
  t.true(await eventually(() => lastFrame()?.includes('Snapped 1 note again')))
  unmount()
})

test('a note recorded after Backspace leaves nothing to bring back', async (t) => {
  const engine = fakeLoopEngine()
  const { output } = recordingOutput('stream', engine)
  const { lastFrame, stdin, unmount } = renderApp({ output })
  await delay(20)
  stdin.write(kittyKey('Enter')) // Enter: count in
  await delay(20)
  engine.advance(9600)
  stdin.write(kittyKey('a')) // A down
  engine.advance(4800)
  stdin.write(kittyKey('a', 'release')) // A up
  engine.advance(9600 * 3)
  stdin.write(kittyKey('Enter')) // Enter: close the loop, and overdub
  t.true(await eventually(() => lastFrame()?.includes('1 layer')))
  stdin.write('\u{7F}') // Backspace
  t.true(await eventually(() => lastFrame()?.includes('Took back C4')))
  engine.advance(4800)
  stdin.write(kittyKey('d')) // D down: recorded on top
  engine.advance(4800)
  stdin.write(kittyKey('d', 'release')) // D up
  await delay(20)
  stdin.write(kittyKey('y', 'press', { ctrl: true })) // Ctrl+Y
  t.true(await eventually(() => lastFrame()?.includes('Nothing to bring back')))
  unmount()
})

test('Shift+Backspace takes back the last layer, as Delete does', async (t) => {
  const engine = fakeLoopEngine()
  const { output } = recordingOutput('stream', engine)
  const { lastFrame, stdin, unmount } = renderApp({ output })
  await delay(20)
  stdin.write(kittyKey('Enter')) // Enter: count in
  await delay(20)
  engine.advance(9600)
  stdin.write(kittyKey('a')) // A down
  engine.advance(4800)
  stdin.write(kittyKey('a', 'release')) // A up
  engine.advance(9600 * 3)
  stdin.write(kittyKey('Enter')) // Enter: close the loop
  await delay(20)
  t.true(await eventually(() => lastFrame()?.includes('1 layer')))
  stdin.write(kittyKey('Backspace', 'press', { shift: true })) // Shift+Backspace
  t.true(await eventually(() => lastFrame()?.includes('0 layers')))
  unmount()
})

test("7 edits the loop's notes on the roll, and Esc goes back to playing", async (t) => {
  const engine = fakeLoopEngine()
  const { output } = recordingOutput('stream', engine)
  const { lastFrame, stdin, unmount } = renderApp({ output })
  t.true(await reportReleases(stdin))
  const shows = async (text: string) =>
    eventually(() => lastFrame()?.includes(text) === true)
  stdin.write(kittyKey('7'))
  t.true(await shows('There are no notes to edit yet'))
  stdin.write(kittyKey('Enter'))
  t.true(await shows('counting in'))
  engine.advance(9600)
  const play = async (key: string) => {
    stdin.write(kittyKey(key))
    await delay(20)
    engine.advance(4800)
    stdin.write(kittyKey(key, 'release'))
    await delay(20)
  }

  await play('a')
  await play('d')
  engine.advance(9600 * 2)
  stdin.write(kittyKey('Enter'))
  t.true(await shows('1 bar  1 layer'))
  stdin.write(kittyKey('Space'))
  t.true(await shows('loop stopped'))
  stdin.write(kittyKey('e', 'press', { ctrl: true }))
  t.true(await shows('Note 1 of 2: C4'))
  t.log(lastFrame())
  t.true(await shows('↑↓ pitch'))
  // Up changes the note, not the octave the keys play.
  stdin.write('\u{1B}[A')
  t.true(await shows('Note 1 of 2: C#4'))
  t.true(await shows('octave 4'))
  stdin.write(kittyKey('u'))
  t.true(await shows('Put it back: Note 1 of 2: C4'))
  // Ctrl+Y works on the edits too.
  stdin.write(kittyKey('y', 'press', { ctrl: true }))
  t.true(await shows('Note 1 of 2: C#4'))
  stdin.write(kittyKey('u'))
  t.true(await shows('Put it back: Note 1 of 2: C4'))
  stdin.write('\u{1B}[C')
  t.true(await shows('Note 2 of 2: E4'))
  // Tab picks both, which move as one and go back as one.
  stdin.write(kittyKey('Tab'))
  t.true(await shows('All 2 notes: C4 to E4'))
  stdin.write('\u{1B}[A')
  t.true(await shows('All 2 notes: C#4 to F4'))
  stdin.write(kittyKey('u'))
  t.true(await shows('Put back 2 notes'))
  stdin.write(kittyKey('Tab'))
  t.true(await shows('Note 2 of 2: E4'))
  stdin.write('\u{7F}')
  t.true(await shows('Removed E4, 1 note left'))
  stdin.write(kittyKey('7'))
  t.true(await shows('Done editing'))
  t.true(await shows('A–'))
  unmount()
})

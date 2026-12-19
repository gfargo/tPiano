import { Buffer } from 'node:buffer'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'ava'
import { decodeWav, readWavInfo } from '@gfargo/tsoundkit/wav'
import { MIN_COLUMNS, MIN_ROWS, offerText, type AppProps } from '../app.js'
import { helpSections } from '../keys.js'
import { SAMPLE_RATE, SilentOutput } from '../audio/output.js'
import { loadSampleSource } from '../audio/sample-sets.js'
import type { SoundName } from '../audio/sounds.js'
import type { KeptLoop } from '../loop-file.js'
import { BAR_TICKS, type Looper, type LoopEngine } from '../looper.js'
import {
  delay,
  eventually,
  reading,
  recordingOutput,
  renderApp,
  reportReleases,
} from './app-helpers.js'
import {
  FakeLink,
  LINK_START,
  pitchOf,
  readMidi,
  saveTestSet,
} from './helpers.js'

const PAGE_DOWN = '\u{1B}[6~'

/**
Whether the header shows the pedal down: it names the pedal only then.
*/
const pedalDown = (frame = ''): boolean =>
  frame
    .split('\n')
    .some((line) => line.includes('octave') && line.includes('sustain'))
const PAGE_UP = '\u{1B}[5~'

/**
Make the test terminal `columns` by `rows`, as a resize does.
*/
const resizeTo = (
  stdout: ReturnType<typeof renderApp>['stdout'],
  columns: number,
  rows: number
) => {
  Object.defineProperties(stdout, {
    columns: { get: () => columns, configurable: true },
    rows: { get: () => rows, configurable: true },
  })
  stdout.emit('resize')
}

test('renders the piano and controls', (t) => {
  const { lastFrame, unmount } = renderApp()
  const frame = lastFrame() ?? ''
  t.true(frame.includes('tPiano'))
  t.true(frame.includes('octave 4'))
  t.true(frame.includes('sound: no player'))
  t.true(frame.includes('? help'))
  unmount()
})

test('says sound is off, not missing, when it was turned off', (t) => {
  const { lastFrame, unmount } = renderApp({
    output: new SilentOutput({ off: true }),
  })
  const frame = lastFrame() ?? ''
  t.true(frame.includes('sound: off'))
  t.false(frame.includes('sound: no player'))
  unmount()
})

test('opens and closes the help', async (t) => {
  const { lastFrame, stdin, unmount } = renderApp()
  await delay(20)
  stdin.write('?')
  t.true(
    await eventually(() =>
      lastFrame()?.includes('tap it on, tap again to let go')
    )
  )
  t.true(lastFrame()?.includes('play notes (Shift: louder)'))
  stdin.write(PAGE_DOWN)
  t.true(await eventually(() => lastFrame()?.includes('Ctrl+Z')))
  // The notes are on the last page: releases are estimated here.
  t.true(lastFrame()?.includes('Key releases: estimated'))
  stdin.write('\u{1B}')
  await delay(60)
  t.false(lastFrame()?.includes('Ctrl+Z'))
  unmount()
})

test('/ opens and closes the help as well as ?', async (t) => {
  const { lastFrame, stdin, unmount } = renderApp()
  await delay(20)
  stdin.write('/')
  t.true(await eventually(() => lastFrame()?.includes('play notes')))
  stdin.write('/')
  await delay(60)
  t.false(lastFrame()?.includes('play notes'))
  unmount()
})

test('the help says to hold the pedal where releases are reported', async (t) => {
  const { lastFrame, stdin, unmount } = renderApp()
  await delay(20)
  stdin.write('\u{1B}[97u') // A down, with key events
  stdin.write('\u{1B}[97;1:3u') // A up
  await delay(20)
  stdin.write('\u{1B}[47;2u') // ? (Shift+/) down
  await delay(20)
  t.true(await eventually(() => lastFrame()?.includes('(hold it')))
  // Releases work as they should, so the help says nothing of them.
  stdin.write(PAGE_DOWN)
  t.true(await eventually(() => lastFrame()?.includes('Ctrl+Z')))
  t.false(lastFrame()?.includes('Key releases'))
  unmount()
})

test('holds and releases notes with real key events', async (t) => {
  const { lastFrame, stdin, unmount } = renderApp()
  t.true(await reportReleases(stdin))
  stdin.write('\u{1B}[97u') // A down
  stdin.write('\u{1B}[100u') // D down
  t.true(await eventually(() => lastFrame()?.includes('C4 E4')))
  t.false(lastFrame()?.includes('Key releases'))
  stdin.write('\u{1B}[97;1:3u') // A up
  t.true(await eventually(() => !lastFrame()?.includes('C4 E4')))
  t.true(lastFrame()?.includes('E4'))
  unmount()
})

test('a key stays held past the estimate once releases are reported', async (t) => {
  const { lastFrame, stdin, unmount } = renderApp()
  t.true(await reportReleases(stdin))
  stdin.write('\u{1B}[97u') // A down
  stdin.write('\u{1B}[100u') // D down
  t.true(await eventually(() => lastFrame()?.includes('C4 E4')))
  // Longer than an estimated key is held for.
  await delay(800)
  t.true(lastFrame()?.includes('C4 E4'))
  stdin.write('\u{1B}[97;1:3u') // A up
  stdin.write('\u{1B}[100;1:3u') // D up
  t.true(await eventually(() => !lastFrame()?.includes('E4')))
  unmount()
})

test('names the chord being held on the header, and nothing for one note', async (t) => {
  const { lastFrame, stdin, unmount } = renderApp()
  t.true(await reportReleases(stdin))
  const header = () => (lastFrame() ?? '').split('\n', 2)[1] ?? ''
  stdin.write('\u{1B}[97u') // A down
  t.true(await eventually(() => lastFrame()?.includes('C4')))
  t.false(header().includes('major'))
  stdin.write('\u{1B}[100u') // D down
  t.true(await eventually(() => header().includes('major 3rd')))
  stdin.write('\u{1B}[103u') // G down
  t.true(await eventually(() => header().includes('C major')))
  // The chord sits at the right, after everything else on the line.
  t.regex(header(), /octave 4.+C major\s*$/v)
  stdin.write('\u{1B}[97;1:3u') // A up
  stdin.write('\u{1B}[100;1:3u') // D up
  stdin.write('\u{1B}[103;1:3u') // G up
  t.true(await eventually(() => !header().includes('major')))
  unmount()
})

test('names the chord the pedal keeps sounding', async (t) => {
  const { lastFrame, stdin, unmount } = renderApp()
  await delay(20)
  stdin.write('\u{1B}[110u') // N down: pedal
  for (const code of [104, 107, 100, 103]) {
    stdin.write(`\u{1B}[${code}u`) // H K D G down: A C E G
    stdin.write(`\u{1B}[${code};1:3u`) // And up, ringing on the pedal
  }

  t.true(await eventually(() => lastFrame()?.includes('Am7/E')))
  stdin.write('\u{1B}[110;1:3u') // Pedal up
  t.true(await eventually(() => !lastFrame()?.includes('Am7')))
  unmount()
})

test('N holds the pedal down while it is held, as Space used to', async (t) => {
  const { events, output } = recordingOutput()
  const { lastFrame, stdin, unmount } = renderApp({ output })
  t.true(await reportReleases(stdin))
  stdin.write('\u{1B}[110u') // N down: pedal
  t.true(await eventually(() => pedalDown(lastFrame())))
  stdin.write('\u{1B}[97u') // A down
  stdin.write('\u{1B}[97;1:3u') // A up, ringing on the pedal
  await delay(20)
  t.true(pedalDown(lastFrame()))
  t.false(events.includes('off 60'))
  stdin.write('\u{1B}[110;1:3u') // N up
  t.true(await eventually(() => !pedalDown(lastFrame())))
  t.true(await eventually(() => events.includes('off 60')))
  // N plays no note of its own.
  t.deepEqual(
    events.filter((event) => event.startsWith('on')),
    ['on 60']
  )
  unmount()
})

test('Shift+N leaves the pedal alone, and N comes up with Shift held', async (t) => {
  const { lastFrame, stdin, unmount } = renderApp()
  t.true(await reportReleases(stdin))
  stdin.write('\u{1B}[110;2u') // Shift+N down
  stdin.write('\u{1B}[110;2:3u') // And up
  await delay(40)
  t.false(pedalDown(lastFrame()))
  stdin.write('\u{1B}[110u') // N down: pedal
  t.true(await eventually(() => pedalDown(lastFrame())))
  stdin.write('\u{1B}[110;2:3u') // N up, with Shift pressed since
  t.true(await eventually(() => !pedalDown(lastFrame())))
  unmount()
})

test('Space plays and stops the loop, and leaves the pedal alone', async (t) => {
  const engine = fakeLoopEngine()
  const { output } = recordingOutput('stream', engine)
  const { lastFrame, stdin, unmount } = renderApp({ output })
  t.true(await reportReleases(stdin))
  t.true(await eventually(() => lastFrame()?.includes('Enter records')))
  stdin.write('\u{1B}[32u') // Space down: with no loop, it counts in
  t.true(await eventually(() => lastFrame()?.includes('counting in')))
  t.false(pedalDown(lastFrame()))
  stdin.write('\u{1B}[32;1:3u') // Space up does nothing
  await delay(20)
  t.true(lastFrame()?.includes('counting in'))
  t.false(pedalDown(lastFrame()))
  unmount()
})

test('Tab moves the piano roll on, as R does, and Shift+Tab back', async (t) => {
  const engine = fakeLoopEngine()
  const { output } = recordingOutput('stream', engine)
  const kept: string[] = []
  const { lastFrame, stdin, unmount } = renderApp({
    output,
    onRollChange(roll) {
      kept.push(roll)
      return undefined
    },
  })
  t.true(await reportReleases(stdin))
  t.true(await eventually(() => lastFrame()?.includes('Enter records')))
  stdin.write('\u{1B}[9u') // Tab down
  stdin.write('\u{1B}[9;1:3u') // Tab up
  t.true(
    await eventually(() =>
      lastFrame()?.includes('Piano roll: below the keyboard')
    )
  )
  stdin.write('\u{1B}[9;2u') // Shift+Tab down
  stdin.write('\u{1B}[9;2:3u') // Shift+Tab up
  t.true(await eventually(() => kept.length === 2))
  stdin.write('\u{1B}[9;2u') // Shift+Tab again: back past auto to off
  t.true(await eventually(() => lastFrame()?.includes('Piano roll: off')))
  t.deepEqual(kept, ['below', 'auto', 'off'])
  unmount()
})

test('names a note played past the right edge of one octave', async (t) => {
  const { lastFrame, stdin, unmount } = renderApp({ initialOctaves: 1 })
  t.true(await reportReleases(stdin))
  t.true(await eventually(() => lastFrame()?.includes('›')))
  stdin.write('\u{1B}[108u') // L down: D5, past C5 on screen
  t.true(await eventually(() => lastFrame()?.includes('D5›')))
  const frame = lastFrame() ?? ''
  t.true(frame.includes('D5›'))
  t.true(frame.includes('off screen to the right'))
  t.true(frame.includes('▸'))
  stdin.write('\u{1B}[108;1:3u') // L up
  t.true(await eventually(() => !lastFrame()?.includes('off screen')))
  unmount()
})

test('changes octave once per key press', async (t) => {
  const { lastFrame, stdin, unmount } = renderApp()
  await delay(20)
  stdin.write('\u{1B}[120u') // X down
  stdin.write('\u{1B}[120;1:3u') // X up
  await delay(20)
  t.true(await eventually(() => lastFrame()?.includes('octave 5')))
  unmount()
})

test('[ and ] move the octave as Z and X do, with Shift too', async (t) => {
  const { lastFrame, stdin, unmount } = renderApp()
  t.true(await reading(stdin))
  stdin.write('\u{1B}[93u') // ] down
  stdin.write('\u{1B}[93;1:3u') // ] up
  t.true(await eventually(() => lastFrame()?.includes('octave 5')))
  stdin.write('\u{1B}[91u') // [ down
  stdin.write('\u{1B}[91;1:3u') // [ up
  t.true(await eventually(() => lastFrame()?.includes('octave 4')))
  stdin.write('\u{1B}[91;2u') // Shift+[ down
  stdin.write('\u{1B}[91;2:3u') // Shift+[ up
  t.true(await eventually(() => lastFrame()?.includes('octave 3')))
  stdin.write('}') // Shift+] in a terminal without key events
  t.true(await eventually(() => lastFrame()?.includes('octave 4')))
  unmount()
})

test.serial('estimates releases in terminals without them', async (t) => {
  const { lastFrame, stdin, unmount } = renderApp()
  t.true(await reading(stdin))
  stdin.write('g')
  // Said once, as the first key shows it.
  t.true(
    await eventually(() => lastFrame()?.includes('Key releases: estimated')),
    lastFrame()
  )
  t.true(lastFrame()?.includes('G4'))
  // The estimate lets go about half a second after the last character.
  t.true(await eventually(() => !lastFrame()?.includes('G4'), 3000))
  unmount()
})

/**
A loop engine whose clock moves only when a test says so.
*/
const fakeLoopEngine = (): LoopEngine & {
  advance(frames: number): void
  clicks: number
} => {
  const engine = {
    sampleRate: 9600,
    frame: 0,
    clicks: 0,
    onBlock: undefined as LoopEngine['onBlock'],
    scheduleNote() {
      // Not heard in these tests.
    },
    scheduleClick() {
      engine.clicks++
    },
    silenceLoop() {
      // Nothing to silence.
    },
    silenceLoopNote() {
      // Nothing to silence.
    },
    advance(frames: number) {
      engine.onBlock?.(engine.frame, engine.frame + frames)
      engine.frame += frames
    },
  }
  return engine
}

test('keys that arrive in one read all play', async (t) => {
  const { events, output } = recordingOutput()
  const { lastFrame, stdin, unmount } = renderApp({ output })
  t.true(await reading(stdin))
  stdin.write('adg') // A chord typed in a terminal without key events
  t.true(await eventually(() => events.length >= 3))
  t.deepEqual(events.slice(0, 3), ['on 60', 'on 64', 'on 67'])
  t.true(await eventually(() => lastFrame()?.includes('C major')))
  unmount()
})

test('a key and Enter in one read both act', async (t) => {
  const { events, output } = recordingOutput('stream', fakeLoopEngine())
  const { lastFrame, stdin, unmount } = renderApp({ output })
  t.true(await reading(stdin))
  stdin.write('a\r') // A, then Enter before the next frame
  t.true(await eventually(() => events.includes('on 60')))
  t.true(await eventually(() => lastFrame()?.includes('counting in')))
  unmount()
})

test('a key and N in one read both act', async (t) => {
  const { events, output } = recordingOutput()
  const { lastFrame, stdin, unmount } = renderApp({ output })
  t.true(await reading(stdin))
  stdin.write('an') // A, then the sustain pedal
  t.true(await eventually(() => events.includes('on 60')))
  t.true(await eventually(() => pedalDown(lastFrame())))
  unmount()
})

test('plays a note on key down and releases it on key up', async (t) => {
  const { events, output } = recordingOutput()
  const { lastFrame, stdin, unmount } = renderApp({ output })
  t.true(await reportReleases(stdin))
  t.true(await eventually(() => lastFrame()?.includes('octave 4')))
  stdin.write('\u{1B}[97u') // A down
  t.true(await eventually(() => events.length > 0))
  t.deepEqual(events, ['on 60'])
  stdin.write('\u{1B}[97;1:3u') // A up
  t.true(await eventually(() => events.length > 1))
  t.deepEqual(events, ['on 60', 'off 60'])
  unmount()
})

test('Shift plays a note louder, and a plain key a little softer', async (t) => {
  const { events, velocities, output } = recordingOutput()
  const { lastFrame, stdin, unmount } = renderApp({ output })
  await delay(20)
  t.true(await eventually(() => lastFrame()?.includes('octave 4')))
  stdin.write('\u{1B}[97u') // A down
  stdin.write('\u{1B}[100;2u') // Shift+D down
  stdin.write('\u{1B}[102;65u') // F down with Caps Lock on: no Shift
  t.true(await eventually(() => events.length === 3))
  t.deepEqual(events, ['on 60', 'on 64', 'on 65'])
  t.deepEqual(velocities, [80, 120, 80])
  unmount()
})

test("without key releases, capitals and shifted ; and ' play louder", async (t) => {
  const { events, velocities, output } = recordingOutput()
  const { stdin, unmount } = renderApp({ output })
  await delay(20)
  stdin.write('g')
  stdin.write('H')
  stdin.write(':')
  stdin.write('"')
  t.true(await eventually(() => events.length === 4))
  t.deepEqual(events, ['on 67', 'on 69', 'on 76', 'on 77'])
  t.deepEqual(velocities, [80, 120, 120, 120])
  unmount()
})

test('clears a ringing note from the screen when the output says it ended', async (t) => {
  const { output, end } = recordingOutput()
  const { lastFrame, stdin, unmount } = renderApp({ output })
  await delay(20)
  stdin.write('\u{1B}[110u') // N down: pedal
  stdin.write('\u{1B}[97u') // A down
  stdin.write('\u{1B}[97;1:3u') // A up, still ringing on the pedal
  await delay(20)
  const playingLine = () =>
    (lastFrame() ?? '').split('\n').some((line) => line.trim() === 'C4')
  t.true(await eventually(playingLine))
  end(60)
  t.true(await eventually(() => !playingLine()))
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

test('without a stream player, the loop keys say what to install', async (t) => {
  const { lastFrame, stdin, unmount } = renderApp()
  await delay(20)
  stdin.write('\r')
  await delay(20)
  t.true(
    await eventually(() =>
      lastFrame()?.includes('Looping needs a player that streams audio')
    )
  )
  unmount()
})

test('with sound turned off, the loop keys say so instead of what to install', async (t) => {
  const { lastFrame, stdin, unmount } = renderApp({
    output: new SilentOutput({ off: true }),
  })
  await delay(20)
  stdin.write('\r')
  await delay(20)
  const frame = lastFrame() ?? ''
  t.true(frame.includes("Sound is off (--output none), so the loop can't play"))
  t.false(frame.includes('install'))
  unmount()
})

test('with only a file player, the loop keys say what to install', async (t) => {
  const { output } = recordingOutput('file')
  const { lastFrame, stdin, unmount } = renderApp({ output })
  await delay(20)
  stdin.write('\r')
  await delay(20)
  t.true(
    await eventually(() =>
      lastFrame()?.includes('Looping needs a player that streams audio')
    )
  )
  unmount()
})

test('Enter counts in, the first note records and Enter closes the loop', async (t) => {
  const engine = fakeLoopEngine()
  const { output } = recordingOutput('stream', engine)
  const { lastFrame, stdin, unmount } = renderApp({ output })
  await delay(20)
  t.true(await eventually(() => lastFrame()?.includes('Enter records')))
  stdin.write('\u{1B}[13u') // Enter down
  stdin.write('\u{1B}[13;1:3u') // Enter up
  await delay(20)
  t.true(await eventually(() => lastFrame()?.includes('counting in')))
  engine.advance(9600)
  stdin.write('\u{1B}[97u') // A down
  await delay(20)
  t.true(await eventually(() => lastFrame()?.includes('recording bar 1')))
  engine.advance(4800)
  stdin.write('\u{1B}[97;1:3u') // A up
  engine.advance(9600 * 3)
  stdin.write('\u{1B}[13u') // Enter: close the loop
  await delay(20)
  const frame = lastFrame() ?? ''
  t.true(frame.includes('1 bar  1 layer'))
  t.true(frame.includes('Enter stops recording'))
  stdin.write('\u{1B}[32u') // Space: stop
  await delay(20)
  t.true(await eventually(() => lastFrame()?.includes('loop stopped')))
  unmount()
})

test('with the roll off, a loop draws its notes in lanes under the loop line', async (t) => {
  const engine = fakeLoopEngine()
  const { output } = recordingOutput('stream', engine)
  const { lastFrame, stdin, unmount } = renderApp({ output, roll: 'off' })
  await delay(20)
  stdin.write('\u{1B}[13u') // Enter: count in
  await delay(20)
  t.false(lastFrame()?.includes('C4 │'))
  engine.advance(9600)
  stdin.write('\u{1B}[97u') // A down
  engine.advance(4800)
  stdin.write('\u{1B}[97;1:3u') // A up
  engine.advance(9600 * 3)
  stdin.write('\u{1B}[13u') // Enter: close the loop
  await delay(20)
  const lane = (lastFrame() ?? '')
    .split('\n')
    .find((line) => line.trimStart().startsWith('C4 │'))
  t.truthy(lane)
  t.true(lane?.includes('●'))
  stdin.write('\\')
  await delay(200)
  stdin.write('\\') // Clear the loop: the lanes go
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
  stdin.write('\u{1B}[13u') // Enter: count in
  await delay(20)
  engine.advance(9600)
  stdin.write('\u{1B}[97u') // A down
  engine.advance(4800)
  stdin.write('\u{1B}[97;1:3u') // A up
  engine.advance(9600 * 3)
  stdin.write('\u{1B}[13u') // Enter: close the loop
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
  stdin.write('\u{1B}[114u') // R
  t.true(
    await eventually(() =>
      lastFrame()?.includes('Piano roll: below the keyboard')
    )
  )
  stdin.write('\u{1B}[114u') // R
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
  stdin.write('\u{1B}[114u') // R
  t.true(
    await eventually(() =>
      lastFrame()?.includes(
        "Piano roll: off. Couldn't save it to settings.json"
      )
    )
  )
  t.false(lastFrame()?.includes('┊'))
  t.true(lastFrame()?.includes('C6'))
  stdin.write('\u{1B}[114u') // R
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

test('9 saves the loop as MIDI and WAV files, and asks for a loop first', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'tpiano-app-'))
  const engine = fakeLoopEngine()
  const { output } = recordingOutput('stream', engine)
  const { lastFrame, stdin, unmount } = renderApp({
    output,
    exportDirectory: directory,
  })
  try {
    await delay(20)
    stdin.write('9')
    await delay(20)
    t.true(
      await eventually(() =>
        lastFrame()?.includes(
          'Record a loop first, then 9 saves it as MIDI and WAV'
        )
      )
    )
    stdin.write('\u{1B}[13u') // Enter: count in
    await delay(20)
    engine.advance(9600)
    stdin.write('\u{1B}[97u') // A down
    engine.advance(4800)
    stdin.write('\u{1B}[97;1:3u') // A up
    engine.advance(9600 * 3)
    stdin.write('\u{1B}[13u') // Enter: close the loop
    await delay(20)
    // Pressed twice: the WAV is still being written the second time.
    stdin.write('9')
    await delay(5)
    stdin.write('9')
    t.true(
      await eventually(() =>
        lastFrame()?.includes('Still writing the last WAV of the loop')
      )
    )
    t.true(
      await eventually(() =>
        lastFrame()?.includes('Saved tpiano-loop.mid and .wav in')
      )
    )
    t.deepEqual(fs.readdirSync(directory).toSorted(), [
      'tpiano-loop.mid',
      'tpiano-loop.wav',
    ])
    const wav = readWavInfo(
      fs.readFileSync(path.join(directory, 'tpiano-loop.wav'))
    )
    t.is(wav.channels, 2)
    // The loop is one bar at 96 bpm: 2.5 seconds, and the note's release.
    t.true(wav.seconds >= 2.5 && wav.seconds < 3)
    stdin.write('9')
    t.true(
      await eventually(() =>
        lastFrame()?.includes('Saved tpiano-loop-2.mid and .wav')
      )
    )
    t.deepEqual(fs.readdirSync(directory).toSorted(), [
      'tpiano-loop-2.mid',
      'tpiano-loop-2.wav',
      'tpiano-loop.mid',
      'tpiano-loop.wav',
    ])
  } finally {
    unmount()
    fs.rmSync(directory, { recursive: true, force: true })
  }
})

test('9 saves a loop played on a sample set as a WAV of the set', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'tpiano-app-'))
  const sets = path.join(directory, 'sets')
  saveTestSet(sets, 'hum', {
    frequencies: [220],
    kind: 'instrument',
    notes: [57],
  })
  const { output } = recordingOutput('stream', fakeLoopEngine())
  const { lastFrame, stdin, unmount } = renderApp({
    output,
    exportDirectory: directory,
    sound: 'sampled',
    sampled: loadSampleSource('hum', 'pitched', {
      sampleRate: SAMPLE_RATE,
      directory: sets,
    }),
    lastLoop: {
      tempo: 120,
      quantize: 'off',
      click: false,
      beatsPerBar: 4,
      loopTicks: BAR_TICKS,
      layers: [[{ midi: 69, tick: 0, length: 96, velocity: 120 }]],
    },
    openLastLoop: true,
  })
  try {
    t.true(await reading(stdin))
    stdin.write('9')
    t.true(
      await eventually(() =>
        lastFrame()?.includes('Saved tpiano-loop.mid and .wav')
      )
    )
    const { data, sampleRate } = decodeWav(
      fs.readFileSync(path.join(directory, 'tpiano-loop.wav'))
    )
    // The set's A3 played an octave up, on A4.
    const pitch = pitchOf(data.slice(200, 2200), sampleRate)
    t.true(Math.abs(pitch - 440) < 15)
  } finally {
    unmount()
    fs.rmSync(directory, { recursive: true, force: true })
  }
})

test('9 says when the loop is too long for a WAV, and still saves the MIDI', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'tpiano-app-'))
  const engine = fakeLoopEngine()
  const { output } = recordingOutput('stream', engine)
  const { lastFrame, stdin, unmount } = renderApp({
    output,
    exportDirectory: directory,
    lastLoop: {
      tempo: 40,
      quantize: 'off',
      click: false,
      beatsPerBar: 4,
      loopTicks: BAR_TICKS * 201,
      layers: [[{ midi: 60, tick: 0, length: 96, velocity: 96 }]],
    },
    openLastLoop: true,
  })
  try {
    t.true(await reading(stdin))
    stdin.write('9')
    t.true(
      await eventually(() =>
        lastFrame()?.includes(
          'Saved tpiano-loop.mid but no WAV (the loop is over 20 minutes) in'
        )
      )
    )
    t.deepEqual(fs.readdirSync(directory), ['tpiano-loop.mid'])
  } finally {
    unmount()
    fs.rmSync(directory, { recursive: true, force: true })
  }
})

test('V moves on through the sounds, shows which and keeps the choice', async (t) => {
  const { sounds, output } = recordingOutput()
  const kept: SoundName[] = []
  const { lastFrame, stdin, unmount } = renderApp({
    output,
    onSoundChange(sound) {
      kept.push(sound)
      return sound === 'pad' ? "Couldn't save it" : undefined
    },
  })
  t.true(await reading(stdin))
  t.true(await eventually(() => sounds.includes('piano')))
  const header = () => lastFrame()?.split('\n', 2)[1] ?? ''
  t.false(header().includes('organ'))
  stdin.write('\u{1B}[118u') // V down
  t.true(await eventually(() => header().includes('octave 4  electric piano')))
  t.true(lastFrame()?.includes('Sound: electric piano'))
  stdin.write('\u{1B}[118;1:3u') // V up
  stdin.write('\u{1B}[118u') // V down
  t.true(await eventually(() => header().includes('octave 4  organ')))
  stdin.write('\u{1B}[118;1:3u') // V up
  stdin.write('\u{1B}[118u') // V down
  t.true(await eventually(() => header().includes('octave 4  pad')))
  t.true(lastFrame()?.includes("Sound: pad. Couldn't save it"))
  stdin.write('\u{1B}[118;1:3u') // V up
  stdin.write('\u{1B}[118u') // V down: round to the piano
  t.true(await eventually(() => lastFrame()?.includes('Sound: piano')))
  t.false(header().includes('pad'))
  t.deepEqual(kept, ['electric-piano', 'organ', 'pad', 'piano'])
  t.deepEqual(sounds, ['piano', 'electric-piano', 'organ', 'pad', 'piano'])
  unmount()
})

test('Shift+V goes back through the sounds the way V goes on', async (t) => {
  const { sounds, output } = recordingOutput()
  const kept: SoundName[] = []
  const { lastFrame, stdin, unmount } = renderApp({
    output,
    onSoundChange(sound) {
      kept.push(sound)
      return undefined
    },
  })
  t.true(await reading(stdin))
  t.true(await eventually(() => sounds.includes('piano')))
  const header = () => lastFrame()?.split('\n', 2)[1] ?? ''
  stdin.write('\u{1B}[118;2u') // Shift+V down: round to the pad
  t.true(await eventually(() => header().includes('octave 4  pad')))
  t.true(lastFrame()?.includes('Sound: pad'))
  stdin.write('\u{1B}[118;2:3u') // Shift+V up
  stdin.write('\u{1B}[118;2u')
  t.true(await eventually(() => header().includes('octave 4  organ')))
  stdin.write('\u{1B}[118;2:3u')
  stdin.write('\u{1B}[118u') // V down: on again
  t.true(await eventually(() => header().includes('octave 4  pad')))
  t.deepEqual(kept, ['pad', 'organ', 'pad'])
  unmount()
})

test('Shift+V without key releases goes back too', async (t) => {
  const { sounds, output } = recordingOutput()
  const { lastFrame, stdin, unmount } = renderApp({ output })
  t.true(await eventually(() => sounds.includes('piano')))
  stdin.write('V')
  t.true(await eventually(() => lastFrame()?.includes('Sound: pad') ?? false))
  unmount()
})

test('a silent output that feeds tFx still gets the notes', async (t) => {
  const { events, output } = recordingOutput('silent')
  const { stdin, unmount } = renderApp({ output })
  t.true(await reading(stdin))
  stdin.write('\u{1B}[97u') // A down
  t.true(await eventually(() => events.includes('on 60')))
  unmount()
})

test('starts with the sound it was given', async (t) => {
  const { sounds, output } = recordingOutput()
  const { lastFrame, unmount } = renderApp({ output, sound: 'organ' })
  t.true(await eventually(() => sounds.includes('organ')))
  t.true(lastFrame()?.includes('octave 4  organ'))
  unmount()
})

test('a file player has only the piano, and says what to install', async (t) => {
  const { output } = recordingOutput('file')
  const kept: SoundName[] = []
  const { lastFrame, stdin, unmount } = renderApp({
    output,
    sound: 'pad',
    onSoundChange(sound) {
      kept.push(sound)
      return undefined
    },
  })
  t.true(
    await eventually(() =>
      lastFrame()?.includes('afplay plays only the piano. Install ')
    )
  )
  t.false(lastFrame()?.includes('octave 4  pad'))
  t.true(await reading(stdin))
  stdin.write('\u{1B}[13u') // Enter: a loop key, to clear the message
  await delay(20)
  stdin.write('v')
  t.true(
    await eventually(() =>
      lastFrame()?.includes('afplay plays only the piano. Install ')
    )
  )
  t.deepEqual(kept, [])
  unmount()
})

test('without a player, the start says why and V says there is no sound to change', async (t) => {
  const reason =
    "nosuch isn't a player tPiano knows. Try pacat, aplay, sox, ffplay, none."
  const { lastFrame, stdin, unmount } = renderApp({
    output: new SilentOutput({ reason }),
    sound: 'pad',
    notice: `Sound: ${reason}`,
  })
  t.true(await eventually(() => lastFrame()?.includes(`Sound: ${reason}`)))
  t.false(lastFrame()?.includes('plays only the piano') ?? true)
  t.true(await reading(stdin))
  stdin.write('\u{1B}') // Esc puts the problem away
  await delay(60)
  stdin.write('v')
  t.true(
    await eventually(() =>
      lastFrame()?.includes(
        "No sound player, so there's no sound to change. nosuch isn't a player"
      )
    )
  )
  unmount()
})

test('with no player found, V says what to install', async (t) => {
  const { lastFrame, stdin, unmount } = renderApp({ sound: 'organ' })
  t.true(await reading(stdin))
  t.false(lastFrame()?.includes('plays only the piano') ?? true)
  stdin.write('v')
  t.true(
    await eventually(() =>
      lastFrame()?.includes(
        "No sound player, so there's no sound to change. Install "
      )
    )
  )
  unmount()
})

test('with sound turned off, V says so', async (t) => {
  const { lastFrame, stdin, unmount } = renderApp({
    output: new SilentOutput({ off: true }),
    sound: 'pad',
  })
  t.true(await reading(stdin))
  t.false(lastFrame()?.includes('plays only the piano') ?? true)
  stdin.write('v')
  t.true(
    await eventually(() =>
      lastFrame()?.includes(
        "Sound is off (--output none), so there's no sound to change"
      )
    )
  )
  unmount()
})

test('without key releases, an organ note stops when the key is let go', async (t) => {
  const { events, output } = recordingOutput()
  const { stdin, unmount } = renderApp({ output, sound: 'organ' })
  t.true(await reading(stdin))
  stdin.write('g')
  t.true(await eventually(() => events.includes('on 67')))
  // The estimate lets go about half a second after the last character.
  t.true(await eventually(() => events.includes('off 67'), 3000))
  unmount()
})

test('9 saves a loop played on the organ with the organ program', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'tpiano-app-'))
  const engine = fakeLoopEngine()
  const { output } = recordingOutput('stream', engine)
  const { lastFrame, stdin, unmount } = renderApp({
    output,
    sound: 'organ',
    exportDirectory: directory,
  })
  try {
    t.true(await reading(stdin))
    stdin.write('\u{1B}[13u') // Enter: count in
    await delay(20)
    engine.advance(9600)
    stdin.write('\u{1B}[97u') // A down
    engine.advance(4800)
    stdin.write('\u{1B}[97;1:3u') // A up
    engine.advance(9600 * 3)
    stdin.write('\u{1B}[13u') // Enter: close the loop
    await delay(20)
    stdin.write('9')
    t.true(
      await eventually(() =>
        lastFrame()?.includes('Saved tpiano-loop.mid and .wav')
      )
    )
    const file = fs.readFileSync(path.join(directory, 'tpiano-loop.mid'))
    // The program change: Drawbar Organ, on channel 1.
    t.true(file.includes(Buffer.from([0xc0, 16])))
  } finally {
    unmount()
    fs.rmSync(directory, { recursive: true, force: true })
  }
})

test('a loop recorded on two sounds saves each on its own channel', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'tpiano-app-'))
  const engine = fakeLoopEngine()
  const { output } = recordingOutput('stream', engine)
  const { lastFrame, stdin, unmount } = renderApp({
    output,
    sound: 'organ',
    exportDirectory: directory,
  })
  try {
    t.true(await reading(stdin))
    stdin.write('\u{1B}[13u') // Enter: count in
    await delay(20)
    engine.advance(9600)
    stdin.write('\u{1B}[97u') // A down, on the organ
    engine.advance(4800)
    stdin.write('\u{1B}[97;1:3u') // A up
    stdin.write('\u{1B}[118u') // V down: the pad
    t.true(await eventually(() => lastFrame()?.includes('pad')))
    stdin.write('\u{1B}[118;1:3u') // V up
    stdin.write('\u{1B}[100u') // D down, on the pad
    await delay(20)
    engine.advance(4800)
    stdin.write('\u{1B}[100;1:3u') // D up
    engine.advance(9600 * 2)
    stdin.write('\u{1B}[13u') // Enter: close the loop
    await delay(20)
    stdin.write('9')
    t.true(
      await eventually(() =>
        lastFrame()?.includes('Saved tpiano-loop.mid and .wav')
      )
    )
    const file = fs.readFileSync(path.join(directory, 'tpiano-loop.mid'))
    // Drawbar Organ on channel 1, then Pad 2 on channel 2.
    t.true(file.includes(Buffer.from([0xc0, 16])))
    t.true(file.includes(Buffer.from([0xc1, 89])))
    t.true(file.includes(Buffer.from([0x90, 60])))
    t.true(file.includes(Buffer.from([0x91, 64])))
  } finally {
    unmount()
    fs.rmSync(directory, { recursive: true, force: true })
  }
})

/**
A take's notes as `[tick, note on or off, note, velocity]`.
*/
const takeNotes = (file: string) =>
  readMidi(fs.readFileSync(file))
    .events.filter((event) => event.bytes[0]! < 0xa0)
    .map(({ tick, bytes }) => [tick, ...bytes])

test('C records a take from the first note and C again saves it as MIDI', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'tpiano-app-'))
  const time = { now: 0 }
  const { output } = recordingOutput()
  const { lastFrame, stdin, unmount } = renderApp({
    output,
    exportDirectory: directory,
    takeClock: () => time.now,
  })
  try {
    t.true(await reportReleases(stdin))
    t.false(lastFrame()?.includes('take') ?? true)
    stdin.write('\u{1B}[99u') // C down
    t.true(await eventually(() => lastFrame()?.includes('○ take')))
    t.true(lastFrame()?.includes('Your next note starts a take. C saves it'))
    time.now = 3000
    stdin.write('\u{1B}[97u') // A down
    t.true(await eventually(() => lastFrame()?.includes('● take')))
    time.now = 3500
    stdin.write('\u{1B}[100;2u') // Shift+D down
    time.now = 4000
    stdin.write('\u{1B}[97;1:3u') // A up
    stdin.write('\u{1B}[99;1:3u') // C up
    await delay(20)
    time.now = 4250
    stdin.write('\u{1B}[99u') // C down: save, with D still held
    t.true(await eventually(() => lastFrame()?.includes('Saved the take')))
    t.false(lastFrame()?.includes('● take') ?? true)
    t.deepEqual(fs.readdirSync(directory), ['tpiano-take.mid'])
    // At 120 bpm a millisecond is 0.96 ticks.
    t.deepEqual(takeNotes(path.join(directory, 'tpiano-take.mid')), [
      [0, 0x90, 60, 80],
      [480, 0x90, 64, 120],
      [960, 0x80, 60, 0],
      [1200, 0x80, 64, 0],
    ])
    stdin.write('\u{1B}[99;1:3u') // C up
    stdin.write('\u{1B}[99u') // C down: a second take
    stdin.write('\u{1B}[97u') // A down
    stdin.write('\u{1B}[99;1:3u') // C up
    stdin.write('\u{1B}[99u') // C down: save it
    t.true(await eventually(() => fs.readdirSync(directory).length === 2, 2000))
    t.deepEqual(fs.readdirSync(directory).toSorted(), [
      'tpiano-take-2.mid',
      'tpiano-take.mid',
    ])
  } finally {
    unmount()
    fs.rmSync(directory, { recursive: true, force: true })
  }
})

test('C saves a take played on the pad with the pad program', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'tpiano-app-'))
  const time = { now: 0 }
  const { output } = recordingOutput()
  const { lastFrame, stdin, unmount } = renderApp({
    output,
    sound: 'pad',
    exportDirectory: directory,
    takeClock: () => time.now,
  })
  try {
    t.true(await reading(stdin))
    stdin.write('\u{1B}[99u') // C down
    t.true(await eventually(() => lastFrame()?.includes('○ take')))
    stdin.write('\u{1B}[99;1:3u') // C up
    stdin.write('\u{1B}[97u') // A down
    t.true(await eventually(() => lastFrame()?.includes('● take')))
    time.now = 500
    stdin.write('\u{1B}[97;1:3u') // A up
    stdin.write('\u{1B}[99u') // C down: save
    t.true(await eventually(() => lastFrame()?.includes('Saved the take')))
    const file = fs.readFileSync(path.join(directory, 'tpiano-take.mid'))
    // The program change: Pad 2 (warm), on channel 1.
    t.deepEqual(
      readMidi(file).events.find((event) => event.bytes[0] === 0xc0)?.bytes,
      [0xc0, 89]
    )
  } finally {
    unmount()
    fs.rmSync(directory, { recursive: true, force: true })
  }
})

test('a take keeps the sound each note was played on', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'tpiano-app-'))
  const time = { now: 0 }
  const { output } = recordingOutput()
  const { lastFrame, stdin, unmount } = renderApp({
    output,
    exportDirectory: directory,
    takeClock: () => time.now,
  })
  try {
    t.true(await reading(stdin))
    stdin.write('\u{1B}[99u') // C down
    stdin.write('\u{1B}[99;1:3u') // C up
    stdin.write('\u{1B}[97u') // A down, on the piano
    t.true(await eventually(() => lastFrame()?.includes('● take')))
    time.now = 500
    stdin.write('\u{1B}[97;1:3u') // A up
    stdin.write('\u{1B}[118u') // V down: the electric piano
    t.true(await eventually(() => lastFrame()?.includes('electric piano')))
    stdin.write('\u{1B}[118;1:3u') // V up
    stdin.write('\u{1B}[100u') // D down
    await delay(20)
    time.now = 1000
    stdin.write('\u{1B}[100;1:3u') // D up
    stdin.write('\u{1B}[99u') // C down: save
    t.true(await eventually(() => lastFrame()?.includes('Saved the take')))
    const { events } = readMidi(
      fs.readFileSync(path.join(directory, 'tpiano-take.mid'))
    )
    t.deepEqual(
      events
        .filter((event) => event.bytes[0]! >= 0xc0 && event.bytes[0]! < 0xd0)
        .map(({ bytes }) => bytes),
      [
        [0xc0, 0],
        [0xc1, 4],
      ]
    )
    t.deepEqual(
      takeNotes(path.join(directory, 'tpiano-take.mid')).map(
        ([, status, note]) => [status, note]
      ),
      [
        [0x90, 60],
        [0x80, 60],
        [0x91, 64],
        [0x81, 64],
      ]
    )
  } finally {
    unmount()
    fs.rmSync(directory, { recursive: true, force: true })
  }
})

test('quitting saves a take still being recorded, and says where', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'tpiano-app-'))
  const time = { now: 0 }
  const said: string[] = []
  const { output } = recordingOutput()
  const { lastFrame, stdin, unmount } = renderApp({
    output,
    exportDirectory: directory,
    takeClock: () => time.now,
    onClosed(text) {
      said.push(text)
    },
  })
  try {
    t.true(await reading(stdin))
    stdin.write('\u{1B}[99u') // C down
    stdin.write('\u{1B}[99;1:3u') // C up
    stdin.write('\u{1B}[97u') // A down
    t.true(await eventually(() => lastFrame()?.includes('● take')))
    time.now = 750
    // Ctrl+C, or a closed terminal, with A still held.
    unmount()
    const file = path.join(directory, 'tpiano-take.mid')
    t.deepEqual(said, [`Saved the take to ${file}`])
    t.deepEqual(takeNotes(file), [
      [0, 0x90, 60, 80],
      [720, 0x80, 60, 0],
    ])
  } finally {
    fs.rmSync(directory, { recursive: true, force: true })
  }
})

test('C saves a take into an export folder that is not there yet', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'tpiano-app-'))
  const folder = path.join(directory, 'takes', 'new')
  const time = { now: 0 }
  const { output } = recordingOutput()
  const { lastFrame, stdin, unmount } = renderApp({
    output,
    exportDirectory: folder,
    takeClock: () => time.now,
  })
  try {
    t.true(await reading(stdin))
    stdin.write('\u{1B}[99u') // C down
    stdin.write('\u{1B}[99;1:3u') // C up
    stdin.write('\u{1B}[97u') // A down
    t.true(await eventually(() => lastFrame()?.includes('● take')))
    time.now = 500
    stdin.write('\u{1B}[97;1:3u') // A up
    stdin.write('\u{1B}[99u') // C down: save
    t.true(await eventually(() => lastFrame()?.includes('Saved the take')))
    t.deepEqual(fs.readdirSync(folder), ['tpiano-take.mid'])
  } finally {
    unmount()
    fs.rmSync(directory, { recursive: true, force: true })
  }
})

test('a take that could not be saved goes on, and C saves it once it can', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'tpiano-app-'))
  // A file where the export folder's parent should be: no folder can be made.
  const blocker = path.join(directory, 'exports')
  fs.writeFileSync(blocker, '')
  const folder = path.join(blocker, 'takes')
  const time = { now: 0 }
  const { output } = recordingOutput()
  const { lastFrame, stdin, unmount } = renderApp({
    output,
    exportDirectory: folder,
    takeClock: () => time.now,
  })
  try {
    t.true(await reportReleases(stdin))
    stdin.write('\u{1B}[99u') // C down
    stdin.write('\u{1B}[99;1:3u') // C up
    stdin.write('\u{1B}[97u') // A down
    t.true(await eventually(() => lastFrame()?.includes('● take')))
    time.now = 500
    stdin.write('\u{1B}[97;1:3u') // A up
    stdin.write('\u{1B}[99u') // C down: can't save
    t.true(
      await eventually(() =>
        lastFrame()?.includes(
          "Couldn't save the take, so it goes on and C tries again"
        )
      )
    )
    t.true(lastFrame()?.includes('● take'))
    stdin.write('\u{1B}[99;1:3u') // C up
    fs.rmSync(blocker)
    stdin.write('\u{1B}[99u') // C down: try again
    t.true(await eventually(() => lastFrame()?.includes('Saved the take')))
    t.false(lastFrame()?.includes('● take') ?? true)
    t.deepEqual(takeNotes(path.join(folder, 'tpiano-take.mid')), [
      [0, 0x90, 60, 80],
      [480, 0x80, 60, 0],
    ])
  } finally {
    unmount()
    fs.rmSync(directory, { recursive: true, force: true })
  }
})

test('quitting with a take that cannot be saved there saves it to the temporary folder', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'tpiano-app-'))
  const blocker = path.join(directory, 'exports')
  fs.writeFileSync(blocker, '')
  const time = { now: 0 }
  const said: string[] = []
  const { output } = recordingOutput()
  const { lastFrame, stdin, unmount } = renderApp({
    output,
    exportDirectory: path.join(blocker, 'takes'),
    takeClock: () => time.now,
    onClosed(text) {
      said.push(text)
    },
  })
  let saved: string | undefined
  try {
    t.true(await reading(stdin))
    stdin.write('\u{1B}[99u') // C down
    stdin.write('\u{1B}[99;1:3u') // C up
    stdin.write('\u{1B}[97u') // A down
    t.true(await eventually(() => lastFrame()?.includes('● take')))
    time.now = 750
    unmount()
    t.is(said.length, 1)
    t.true(said[0]!.startsWith("Couldn't save the take: "))
    const where = /Saved the take to (?<file>.+) instead$/v.exec(said[0]!)
    saved = where?.groups?.['file']
    t.is(path.dirname(saved ?? ''), os.tmpdir())
    t.deepEqual(takeNotes(saved!), [
      [0, 0x90, 60, 80],
      [720, 0x80, 60, 0],
    ])
  } finally {
    fs.rmSync(directory, { recursive: true, force: true })
    if (saved !== undefined) {
      fs.rmSync(saved, { force: true })
    }
  }
})

test('quitting before a take has a note saves nothing and says nothing', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'tpiano-app-'))
  const said: string[] = []
  const { lastFrame, stdin, unmount } = renderApp({
    exportDirectory: directory,
    onClosed(text) {
      said.push(text)
    },
  })
  try {
    t.true(await reading(stdin))
    stdin.write('\u{1B}[99u') // C down
    t.true(await eventually(() => lastFrame()?.includes('○ take')))
    unmount()
    t.deepEqual(said, [])
    t.deepEqual(fs.readdirSync(directory), [])
  } finally {
    fs.rmSync(directory, { recursive: true, force: true })
  }
})

test('a take keeps a note the pedal holds until the pedal comes up', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'tpiano-app-'))
  const time = { now: 0 }
  const { output } = recordingOutput()
  const { lastFrame, stdin, unmount } = renderApp({
    output,
    exportDirectory: directory,
    takeClock: () => time.now,
  })
  try {
    t.true(await reading(stdin))
    stdin.write('\u{1B}[99u') // C down
    stdin.write('\u{1B}[99;1:3u') // C up
    stdin.write('\u{1B}[110u') // Pedal down before the first note
    t.true(await eventually(() => pedalDown(lastFrame())))
    stdin.write('\u{1B}[97u') // A down
    time.now = 250
    stdin.write('\u{1B}[97;1:3u') // A up: the pedal keeps it ringing
    await delay(20)
    time.now = 1000
    stdin.write('\u{1B}[110;1:3u') // Pedal up
    t.true(await eventually(() => !pedalDown(lastFrame())))
    time.now = 1500
    stdin.write('\u{1B}[99u') // C down: save
    t.true(await eventually(() => lastFrame()?.includes('Saved the take')))
    t.deepEqual(takeNotes(path.join(directory, 'tpiano-take.mid')), [
      [0, 0x90, 60, 80],
      [960, 0x80, 60, 0],
    ])
  } finally {
    unmount()
    fs.rmSync(directory, { recursive: true, force: true })
  }
})

test('a take with nothing played saves nothing, and needs no player', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'tpiano-app-'))
  const { lastFrame, stdin, unmount } = renderApp({
    exportDirectory: directory,
  })
  try {
    t.true(await reading(stdin))
    stdin.write('\u{1B}[99u') // C down
    stdin.write('\u{1B}[99;1:3u') // C up
    t.true(await eventually(() => lastFrame()?.includes('○ take')))
    stdin.write('\u{1B}[99u') // C down
    t.true(
      await eventually(() =>
        lastFrame()?.includes('Nothing was played, so there was no take')
      )
    )
    t.deepEqual(fs.readdirSync(directory), [])
    // With no player, notes are still taken down.
    stdin.write('\u{1B}[99;1:3u') // C up
    stdin.write('\u{1B}[99u') // C down
    stdin.write('\u{1B}[100u') // D down
    t.true(await eventually(() => lastFrame()?.includes('● take')))
    stdin.write('\u{1B}[100;1:3u') // D up
    stdin.write('\u{1B}[99;1:3u') // C up
    stdin.write('\u{1B}[99u') // C down
    t.true(await eventually(() => lastFrame()?.includes('Saved the take')))
    t.deepEqual(
      takeNotes(path.join(directory, 'tpiano-take.mid')).map(
        ([, status, note]) => [status, note]
      ),
      [
        [0x90, 64],
        [0x80, 64],
      ]
    )
  } finally {
    unmount()
    fs.rmSync(directory, { recursive: true, force: true })
  }
})

test('without key releases, holding C starts a take only once', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'tpiano-app-'))
  const { lastFrame, stdin, unmount } = renderApp({
    exportDirectory: directory,
  })
  try {
    t.true(await reading(stdin))
    // A held key without release reports arrives as the letter, over and over.
    stdin.write('c')
    stdin.write('c')
    stdin.write('c')
    t.true(await eventually(() => lastFrame()?.includes('○ take')))
    await delay(100)
    t.true(lastFrame()?.includes('○ take'))
    t.deepEqual(fs.readdirSync(directory), [])
  } finally {
    unmount()
    fs.rmSync(directory, { recursive: true, force: true })
  }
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
  stdin.write('\u{1B}[13u') // Enter: count in
  await delay(20)
  engine.advance(9600)
  stdin.write('\u{1B}[97u') // A down
  engine.advance(4800)
  stdin.write('\u{1B}[97;1:3u') // A up
  engine.advance(9600 * 3)
  stdin.write('\u{1B}[13u') // Enter: close the loop, and record on over it
  return eventually(() => lastFrame()?.includes('1 bar  1 layer'))
}

const BACKSLASH = '\u{1B}[92u'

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
  stdin.write('\u{1B}[127u') // Backspace
  t.true(
    await eventually(() =>
      lastFrame()?.includes('Brought back the loop · Ctrl+Y clears it again')
    )
  )
  t.true(lastFrame()?.includes('loop stopped  1 bar'))
  stdin.write('\u{1B}[121;5u') // Ctrl+Y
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
  stdin.write('\u{1B}[100u') // D down: a note
  stdin.write('\u{1B}[100;1:3u') // D up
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
    stdin.write('\u{1B}[92;1:2u') // \\ repeating, held down
  }

  await delay(200)
  t.true(lastFrame()?.includes('1 bar  1 layer'))
  unmount()
})

test('started muted, the count-in click is muted too', async (t) => {
  const engine = fakeLoopEngine()
  const { output } = recordingOutput('stream', engine)
  const { lastFrame, stdin, unmount } = renderApp({ output, muted: true })
  await delay(20)
  t.true(await eventually(() => lastFrame()?.includes('octave 4  muted')))
  stdin.write('\r')
  await delay(20)
  engine.advance(9600 * 4)
  t.is(engine.clicks, 0)
  unmount()
})

test('a problem stays until Esc, and the help recalls it', async (t) => {
  const { output, problem } = recordingOutput('stream', fakeLoopEngine())
  const { lastFrame, stdin, unmount } = renderApp({ output })
  await delay(20)
  problem('sox stopped')
  t.true(await eventually(() => lastFrame()?.includes('! sox stopped')))
  stdin.write('\u{7F}') // Backspace with nothing recorded
  await delay(40)
  // A newer notice shows over the problem for its time.
  t.true(lastFrame()?.includes('Nothing to undo'))
  t.false(lastFrame()?.includes('sox stopped'))
  stdin.write('\u{1B}') // Esc puts the problem away, and keeps the notice
  await delay(40)
  t.true(lastFrame()?.includes('Nothing to undo'))
  // The help still lists it, on its last page.
  stdin.write('?')
  t.true(await eventually(() => lastFrame()?.includes('1/')))
  stdin.write('\u{1B}[F') // End: no page key, so it stays
  for (let page = 0; page < 3; page++) {
    stdin.write(PAGE_DOWN)
    // eslint-disable-next-line no-await-in-loop
    await delay(30)
  }

  t.true(await eventually(() => lastFrame()?.includes('! sox stopped')))
  unmount()
})

test('with no sound, estimated releases do not leave notes ringing', async (t) => {
  const { lastFrame, stdin, unmount } = renderApp()
  await delay(20)
  stdin.write('a')
  stdin.write('s')
  await delay(700)
  stdin.write('n') // Pedal on
  await delay(20)
  const frame = lastFrame() ?? ''
  t.true(pedalDown(frame))
  // The line under the keyboard lists what's playing: nothing.
  t.false(frame.includes('C4 D4'))
  unmount()
})

test.serial(
  'a move to another player is a message, and a later failure shows over it',
  async (t) => {
    const { output, notice, problem, listening } = recordingOutput(
      'stream',
      fakeLoopEngine()
    )
    const { lastFrame, unmount } = renderApp({ output })
    t.true(await eventually(listening))
    notice('sox stopped, so sound moved to ffplay')
    t.true(
      await eventually(() => lastFrame()?.includes('sound moved to ffplay'))
    )
    problem(
      'Sound players keep stopping, so sound is off. Restart tPiano to try again.'
    )
    t.true(
      await eventually(() =>
        lastFrame()?.includes('Sound players keep stopping')
      )
    )
    t.false(lastFrame()?.includes('sound moved to ffplay'))
    unmount()
  }
)

test.serial(
  'without key releases, quick taps on N turn the pedal on and off',
  async (t) => {
    const { lastFrame, stdin, unmount } = renderApp()
    await delay(20)
    stdin.write('n')
    await delay(20)
    t.true(await eventually(() => pedalDown(lastFrame())))
    await delay(280)
    stdin.write('n')
    await delay(200)
    t.true(await eventually(() => !pedalDown(lastFrame())))
    await delay(100)
    stdin.write('n')
    await delay(200)
    t.true(await eventually(() => pedalDown(lastFrame())))
    unmount()
  }
)

test.serial(
  'without key releases, holding N down keeps the pedal on',
  async (t) => {
    const { lastFrame, stdin, unmount } = renderApp()
    await delay(20)
    stdin.write('n')
    await delay(450)
    // Auto-repeat: a first repeat after a delay, then a quick steady stream.
    for (let index = 0; index < 8; index++) {
      stdin.write('n')
      // eslint-disable-next-line no-await-in-loop -- repeats come one by one
      await delay(35)
    }

    await delay(250)
    t.true(await eventually(() => pedalDown(lastFrame())))
    unmount()
  }
)

test.serial(
  'without key releases, Space and a capital N leave the pedal off',
  async (t) => {
    const { lastFrame, stdin, unmount } = renderApp()
    await delay(20)
    stdin.write('N') // Shift+N
    await delay(200)
    t.false(pedalDown(lastFrame()))
    stdin.write(' ')
    await delay(200)
    t.false(pedalDown(lastFrame()))
    unmount()
  }
)

test.serial(
  'without key releases, holding X moves up one octave',
  async (t) => {
    const { lastFrame, stdin, unmount } = renderApp()
    await delay(20)
    stdin.write('x')
    await delay(450)
    for (let index = 0; index < 8; index++) {
      stdin.write('x')
      // eslint-disable-next-line no-await-in-loop -- repeats come one by one
      await delay(35)
    }

    await delay(250)
    t.true(await eventually(() => lastFrame()?.includes('octave 5')))
    unmount()
  }
)

test('Backspace takes back the last note and Delete the last layer', async (t) => {
  const engine = fakeLoopEngine()
  const { output } = recordingOutput('stream', engine)
  const { lastFrame, stdin, unmount } = renderApp({ output })
  await delay(20)
  stdin.write('\u{1B}[13u') // Enter: count in
  await delay(20)
  engine.advance(9600)
  stdin.write('\u{1B}[97u') // A down
  engine.advance(4800)
  stdin.write('\u{1B}[97;1:3u') // A up
  stdin.write('\u{1B}[115u') // S down
  engine.advance(4800)
  stdin.write('\u{1B}[115;1:3u') // S up
  engine.advance(9600 * 2)
  stdin.write('\u{1B}[13u') // Enter: close the loop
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
  stdin.write('\u{1B}[13u') // Enter: count in
  await delay(20)
  engine.advance(9600)
  stdin.write('\u{1B}[97u') // A down
  engine.advance(4800)
  stdin.write('\u{1B}[97;1:3u') // A up
  stdin.write('\u{1B}[115u') // S down
  engine.advance(4800)
  stdin.write('\u{1B}[115;1:3u') // S up
  engine.advance(9600 * 2)
  stdin.write('\u{1B}[13u') // Enter: close the loop
  await delay(20)
  t.true(await eventually(() => lastFrame()?.includes('1 layer')))
  stdin.write('\u{7F}') // Backspace
  t.true(await eventually(() => lastFrame()?.includes('Took back D4')))
  const played = events.length
  stdin.write('\u{1B}[121;5u') // Ctrl+Y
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
  stdin.write('\u{1B}[13u') // Enter: count in
  await delay(20)
  engine.advance(9600)
  stdin.write('\u{1B}[97u') // A down, on the beat
  engine.advance(2400)
  stdin.write('\u{1B}[97;1:3u') // A up
  stdin.write('\u{1B}[115u') // S down, a sixteenth late
  engine.advance(2400)
  stdin.write('\u{1B}[115;1:3u') // S up
  engine.advance(9600 * 3)
  stdin.write('\u{1B}[13u') // Enter: close the loop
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
  stdin.write('\u{1B}[121;5u') // Ctrl+Y
  t.true(await eventually(() => lastFrame()?.includes('Snapped 1 note again')))
  unmount()
})

test('a note recorded after Backspace leaves nothing to bring back', async (t) => {
  const engine = fakeLoopEngine()
  const { output } = recordingOutput('stream', engine)
  const { lastFrame, stdin, unmount } = renderApp({ output })
  await delay(20)
  stdin.write('\u{1B}[13u') // Enter: count in
  await delay(20)
  engine.advance(9600)
  stdin.write('\u{1B}[97u') // A down
  engine.advance(4800)
  stdin.write('\u{1B}[97;1:3u') // A up
  engine.advance(9600 * 3)
  stdin.write('\u{1B}[13u') // Enter: close the loop, and overdub
  t.true(await eventually(() => lastFrame()?.includes('1 layer')))
  stdin.write('\u{7F}') // Backspace
  t.true(await eventually(() => lastFrame()?.includes('Took back C4')))
  engine.advance(4800)
  stdin.write('\u{1B}[100u') // D down: recorded on top
  engine.advance(4800)
  stdin.write('\u{1B}[100;1:3u') // D up
  await delay(20)
  stdin.write('\u{1B}[121;5u') // Ctrl+Y
  t.true(await eventually(() => lastFrame()?.includes('Nothing to bring back')))
  unmount()
})

test('Shift+Backspace takes back the last layer, as Delete does', async (t) => {
  const engine = fakeLoopEngine()
  const { output } = recordingOutput('stream', engine)
  const { lastFrame, stdin, unmount } = renderApp({ output })
  await delay(20)
  stdin.write('\u{1B}[13u') // Enter: count in
  await delay(20)
  engine.advance(9600)
  stdin.write('\u{1B}[97u') // A down
  engine.advance(4800)
  stdin.write('\u{1B}[97;1:3u') // A up
  engine.advance(9600 * 3)
  stdin.write('\u{1B}[13u') // Enter: close the loop
  await delay(20)
  t.true(await eventually(() => lastFrame()?.includes('1 layer')))
  stdin.write('\u{1B}[127;2u') // Shift+Backspace
  t.true(await eventually(() => lastFrame()?.includes('0 layers')))
  unmount()
})

/**
Waits up to a second for the screen to show `text`: a busy test run can
take longer than a fixed delay to redraw.
*/
const shows = async (
  lastFrame: () => string | undefined,
  text: string
): Promise<boolean> => {
  for (let tries = 0; tries < 50; tries++) {
    if (lastFrame()?.includes(text)) {
      return true
    }

    // eslint-disable-next-line no-await-in-loop
    await delay(20)
  }

  return false
}

test.serial(
  'with --sync, the status line says who leads and who plays',
  async (t) => {
    const link = new FakeLink('follower', {}, ['tdrums', 'tpiano'])
    const { lastFrame, unmount } = renderApp({ sync: link })
    t.true(await shows(lastFrame, 'sync: following tdrums'))
    // The leader quit and tPiano took over.
    link.announce(['tpiano'], 'leader')
    t.true(await shows(lastFrame, 'sync: leading, no other apps yet'))
    link.announce(['tpiano', 'tband'])
    t.true(await shows(lastFrame, 'sync: leading (tband)'))
    unmount()
  }
)

test.serial(
  'with --sync, the tempo goes to and comes from the other apps',
  async (t) => {
    const engine = fakeLoopEngine()
    const { output } = recordingOutput('stream', engine)
    const link = new FakeLink('follower', { tempo: 110 }, ['tdrums', 'tpiano'])
    const { lastFrame, stdin, unmount } = renderApp({
      output: {
        ...output,
        loopEngine: engine,
        frameClock: {
          heardAt: (frame) => LINK_START + frame / engine.sampleRate,
          frameHeardAt: (time) => (time - LINK_START) * engine.sampleRate,
        },
      },
      sync: link,
    })
    // Following, tPiano starts at the leader's tempo.
    t.true(await shows(lastFrame, '110 bpm'))
    link.change(125, 'tdrums')
    t.true(await shows(lastFrame, '125 bpm'))
    t.true(lastFrame()?.includes('tdrums set the tempo to 125 BPM'))
    t.deepEqual(link.tempos, [])
    stdin.write('=')
    t.true(await shows(lastFrame, '126 bpm'))
    t.deepEqual(link.tempos, [126])
    unmount()
  }
)

const LAST_LOOP: KeptLoop = {
  tempo: 110,
  quantize: 'off',
  click: false,
  beatsPerBar: 4,
  loopTicks: BAR_TICKS * 2,
  layers: [
    [
      { midi: 60, tick: 0, length: 96, velocity: 80 },
      { midi: 64, tick: 192, length: 96, velocity: 80 },
    ],
    [{ midi: 67, tick: 384, length: 96, velocity: 80 }],
  ],
}

test('a new sound gets the loop’s notes ready first, then the keys’', async (t) => {
  const { output, preparedNotes } = recordingOutput('stream', fakeLoopEngine())
  const { lastFrame, stdin, unmount } = renderApp({
    output,
    lastLoop: {
      ...LAST_LOOP,
      layers: [
        [
          { midi: 30, tick: 0, length: 96, velocity: 80 },
          { midi: 100, tick: 192, length: 96, velocity: 80 },
        ],
        [{ midi: 30, tick: 384, length: 96, velocity: 80 }],
      ],
    },
    openLastLoop: true,
  })
  t.true(await reading(stdin))
  const asked = preparedNotes.length
  stdin.write('v')
  t.true(await shows(lastFrame, 'Sound: '))
  t.true(await eventually(() => preparedNotes.length > asked))
  const notes = preparedNotes.at(-1)!
  t.deepEqual(notes.slice(0, 2), [30, 100])
  t.true(notes.includes(60), 'the keys’ notes follow')
  unmount()
})

test('offers the last loop, and Space opens and plays it', async (t) => {
  const engine = fakeLoopEngine()
  const { output } = recordingOutput('stream', engine)
  const { lastFrame, stdin, unmount } = renderApp({
    output,
    lastLoop: LAST_LOOP,
  })
  t.true(
    await shows(
      lastFrame,
      'Your last loop is kept (2 bars, 3 notes at 110 bpm): Space plays it, any other key starts fresh'
    )
  )
  t.true(lastFrame()?.includes('Enter records'))
  await reading(stdin)
  stdin.write('\u{1B}[32u') // Space
  t.true(
    await shows(lastFrame, 'Opened your last loop: 2 bars, 3 notes at 110 bpm')
  )
  t.true(lastFrame()?.includes('2 bars  2 layers'))
  t.true(lastFrame()?.includes('110 bpm'))
  t.true(lastFrame()?.includes('Enter overdubs'))
  t.false(lastFrame()?.includes('any other key starts fresh'))
  unmount()
})

test('any other key starts fresh, and still plays', async (t) => {
  const engine = fakeLoopEngine()
  const { output, events } = recordingOutput('stream', engine)
  const { lastFrame, stdin, unmount } = renderApp({
    output,
    lastLoop: LAST_LOOP,
  })
  t.true(await shows(lastFrame, 'Space plays it'))
  await reading(stdin)
  // The help leaves the offer open.
  stdin.write('?')
  t.true(await shows(lastFrame, '? or Esc closes help'))
  t.true(lastFrame()?.includes('any other key starts fresh'))
  stdin.write('?')
  t.true(await shows(lastFrame, "A–' play"))
  t.true(lastFrame()?.includes('any other key starts fresh'))
  stdin.write('\u{1B}[97u') // A down
  t.true(await shows(lastFrame, 'Starting fresh'))
  t.true(events.includes('on 60'))
  stdin.write('\u{1B}[97;1:3u') // A up
  // Space is the loop's play key again: with no loop, it counts in.
  stdin.write('\u{1B}[32u')
  t.true(await shows(lastFrame, 'counting in'))
  unmount()
})

test('with --last-loop the last loop is open from the start', async (t) => {
  const engine = fakeLoopEngine()
  const { output } = recordingOutput('stream', engine)
  const { lastFrame, unmount } = renderApp({
    output,
    lastLoop: LAST_LOOP,
    openLastLoop: true,
  })
  t.true(
    await shows(lastFrame, 'Opened your last loop: 2 bars, 3 notes at 110 bpm')
  )
  t.true(lastFrame()?.includes('loop stopped  2 bars  2 layers'))
  t.false(lastFrame()?.includes('any other key starts fresh'))
  unmount()
})

test('the notice from the start shows once the offer is answered', async (t) => {
  const engine = fakeLoopEngine()
  const { output } = recordingOutput('stream', engine)
  const notice = 'settings.json: tempo 999 is out of range, so it was left out'
  const { lastFrame, stdin, unmount } = renderApp({
    output,
    lastLoop: LAST_LOOP,
    notice,
  })
  t.true(await shows(lastFrame, 'Space plays it'))
  await reading(stdin)
  stdin.write('\u{1B}[97u') // A down
  // What just happened shows over the problem; Esc puts the problem away.
  t.true(await shows(lastFrame, 'Starting fresh'))
  t.false(lastFrame()?.includes(notice))
  stdin.write('\u{1B}')
  t.true(await eventually(() => !lastFrame()?.includes(notice)))
  unmount()
})

test('the notice from the start shows with a loop opened by --last-loop', async (t) => {
  const engine = fakeLoopEngine()
  const { output } = recordingOutput('stream', engine)
  const { lastFrame, stdin, unmount } = renderApp({
    output,
    lastLoop: LAST_LOOP,
    openLastLoop: true,
    notice: "Couldn't reach the other apps to sync, so tPiano plays on its own",
  })
  t.true(await reading(stdin))
  // What just happened shows over what went wrong, for its time.
  t.true(await shows(lastFrame, 'Opened your last loop'))
  // Esc puts away what the line shows.
  stdin.write('\u{1B}')
  t.true(await eventually(() => !lastFrame()?.includes("Couldn't reach")))
  unmount()
})

test.serial(
  'following with --sync, Space opens the last loop at the leader tempo',
  async (t) => {
    const engine = fakeLoopEngine()
    const { output } = recordingOutput('stream', engine)
    const link = new FakeLink('follower', { tempo: 124 }, ['tdrums', 'tpiano'])
    const { lastFrame, stdin, unmount } = renderApp({
      output: {
        ...output,
        loopEngine: engine,
        frameClock: {
          heardAt: (frame) => LINK_START + frame / engine.sampleRate,
          frameHeardAt: (time) => (time - LINK_START) * engine.sampleRate,
        },
      },
      sync: link,
      lastLoop: LAST_LOOP,
    })
    t.true(await shows(lastFrame, 'Space plays it'))
    await reading(stdin)
    stdin.write('\u{1B}[32u') // Space
    t.true(
      await shows(
        lastFrame,
        'Opened your last loop: 2 bars, 3 notes at 124 bpm'
      )
    )
    t.true(lastFrame()?.includes('124 bpm'))
    // The band's tempo is the leader's to set.
    t.deepEqual(link.tempos, [])
    unmount()
  }
)

test.serial(
  'leading with --sync, Space opens the last loop at its own tempo',
  async (t) => {
    const engine = fakeLoopEngine()
    const { output } = recordingOutput('stream', engine)
    const link = new FakeLink('leader', { tempo: 96 }, ['tpiano', 'tdrums'])
    const { lastFrame, stdin, unmount } = renderApp({
      output: {
        ...output,
        loopEngine: engine,
        frameClock: {
          heardAt: (frame) => LINK_START + frame / engine.sampleRate,
          frameHeardAt: (time) => (time - LINK_START) * engine.sampleRate,
        },
      },
      loop: { tempo: 96 },
      sync: link,
      lastLoop: LAST_LOOP,
    })
    t.true(await shows(lastFrame, 'Space plays it'))
    await reading(stdin)
    stdin.write('\u{1B}[32u') // Space
    t.true(
      await shows(
        lastFrame,
        'Opened your last loop: 2 bars, 3 notes at 110 bpm'
      )
    )
    t.deepEqual(link.tempos, [110])
    unmount()
  }
)

/**
A one-bar loop at 60 bpm, opened stopped: Space plays it.
*/
const ONE_BAR: KeptLoop = {
  tempo: 60,
  quantize: 'off',
  click: false,
  beatsPerBar: 4,
  loopTicks: BAR_TICKS,
  layers: [[{ midi: 60, tick: 0, length: 96, velocity: 80 }]],
}

test.serial(
  'with --sync, Space counts down the beats to the shared bar, then plays',
  async (t) => {
    const engine = fakeLoopEngine()
    const { output } = recordingOutput('stream', engine)
    // Frame 0 is heard at 1000 s, and the next shared bar is at 1003.5 s,
    // heard from frame 33 600: three and a half beats away at 60 bpm.
    const link = new FakeLink(
      'leader',
      { tempo: 60, anchor: LINK_START + 3.5 },
      ['tpiano', 'tdrums']
    )
    const { lastFrame, stdin, unmount } = renderApp({
      output: {
        ...output,
        loopEngine: engine,
        frameClock: {
          heardAt: (frame) => LINK_START + frame / engine.sampleRate,
          frameHeardAt: (time) => (time - LINK_START) * engine.sampleRate,
        },
      },
      loop: { tempo: 60 },
      sync: link,
      lastLoop: ONE_BAR,
      openLastLoop: true,
    })
    t.true(await shows(lastFrame, 'Space plays'))
    await reading(stdin)
    stdin.write('\u{1B}[32u') // Space
    t.true(await shows(lastFrame, 'starts on the next bar, in 4 beats'))
    // The screen redraws as the beats go by.
    engine.advance(engine.sampleRate)
    t.true(await shows(lastFrame, 'starts on the next bar, in 3 beats'))
    engine.advance(2 * engine.sampleRate)
    t.true(await shows(lastFrame, 'starts on the next bar, in 1 beat'))
    // From the downbeat on, the line shows where the loop is.
    engine.advance(engine.sampleRate)
    t.true(await shows(lastFrame, '1.1  1 bar'))
    t.false(lastFrame()?.includes('next bar'))
    unmount()
  }
)

test('without --sync, Space plays at once with no countdown', async (t) => {
  const engine = fakeLoopEngine()
  const { output } = recordingOutput('stream', engine)
  const { lastFrame, stdin, unmount } = renderApp({
    output,
    loop: { tempo: 60 },
    lastLoop: ONE_BAR,
    openLastLoop: true,
  })
  t.true(await shows(lastFrame, 'Space plays'))
  await reading(stdin)
  stdin.write('\u{1B}[32u') // Space
  t.true(await shows(lastFrame, 'Enter overdubs'))
  // The engine's clock stands still, 10 ms before the loop starts, over
  // more than one redraw: still no countdown.
  await delay(250)
  const frame = lastFrame() ?? ''
  t.true(frame.includes('Enter overdubs'))
  t.false(frame.includes('next bar'))
  t.notRegex(frame, /\bin \d/v)
  unmount()
})

test('without a stream player there is no loop to offer', async (t) => {
  const { output } = recordingOutput('file')
  const { lastFrame, unmount } = renderApp({ output, lastLoop: LAST_LOOP })
  await delay(20)
  t.false(lastFrame()?.includes('Space plays it'))
  unmount()
})

test('keeps the loop through keepLoop, and says how it went', async (t) => {
  const engine = fakeLoopEngine()
  const { output } = recordingOutput('stream', engine)
  const given: Looper[] = []
  let closed = 0
  let report: Parameters<NonNullable<AppProps['keepLoop']>>[1] | undefined
  const { lastFrame, unmount } = renderApp({
    output,
    keepLoop(looper, told) {
      given.push(looper)
      report = told
      return () => {
        closed++
      }
    },
  })
  t.true(await eventually(() => report !== undefined))
  t.is(given.length, 1)
  report!.note('Your loop is kept for next time (it saves as you go)')
  t.true(await shows(lastFrame, 'Your loop is kept for next time'))
  report!.problem("Couldn't keep the loop: disk full")
  t.true(await shows(lastFrame, "Couldn't keep the loop: disk full"))
  unmount()
  t.is(closed, 1)
})

test('the offer says as much as the window has room for', (t) => {
  t.is(
    offerText(LAST_LOOP, 98),
    'Your last loop is kept (2 bars, 3 notes at 110 bpm): Space plays it, any other key starts fresh'
  )
  t.is(
    offerText(LAST_LOOP, 78),
    'Last loop (2 bars, 110 bpm): Space plays it, any other key starts fresh'
  )
  t.is(
    offerText(LAST_LOOP, 58),
    'Space plays your last loop, any other key starts fresh'
  )
  t.is(offerText(LAST_LOOP, 42), 'Space: last loop. Other keys: start fresh')
})

/**
Make the test terminal `columns` wide, as a resize does.
*/
const resize = (
  stdout: ReturnType<typeof renderApp>['stdout'],
  columns: number
) => {
  Object.defineProperty(stdout, 'columns', {
    get: () => columns,
    configurable: true,
  })
  stdout.emit('resize')
}

test('two arrow presses in one read move two octaves', async (t) => {
  const { lastFrame, stdin, stdout, unmount } = renderApp({
    initialOctaves: 4,
  })
  resize(stdout, 160)
  t.true(await reading(stdin))
  t.true(await eventually(() => lastFrame()?.includes('C8')))
  stdin.write('\u{1B}[D\u{1B}[D') // ← twice
  t.true(await eventually(() => !lastFrame()?.includes('C7')))
  t.true(lastFrame()?.includes('C6'))
  stdin.write('\u{1B}[C\u{1B}[C') // → twice
  t.true(await eventually(() => lastFrame()?.includes('C8')))
  unmount()
})

test('→ in a narrow window keeps the octaves asked for', async (t) => {
  const { lastFrame, stdin, stdout, unmount } = renderApp({
    initialOctaves: 4,
  })
  resize(stdout, 160)
  t.true(await reading(stdin))
  t.true(await eventually(() => lastFrame()?.includes('C8')))
  // Two octaves fit.
  resize(stdout, 100)
  t.true(await eventually(() => !lastFrame()?.includes('C7')))
  stdin.write('\u{1B}[C') // →
  await delay(40)
  resize(stdout, 160)
  t.true(await eventually(() => lastFrame()?.includes('C8')))
  unmount()
})

test('` opens the sample sets and leaves the roll where it is', async (t) => {
  const kept: string[] = []
  const { output } = recordingOutput('stream', fakeLoopEngine())
  const { lastFrame, stdin, unmount } = renderApp({
    output,
    sampleDirectory: path.join(os.tmpdir(), 'tpiano-no-sets-here'),
    onRollChange(roll) {
      kept.push(roll)
      return undefined
    },
  })
  t.true(await reading(stdin))
  stdin.write('\u{1B}[96u\u{1B}[96;1:3u') // ` down and up
  t.true(await eventually(() => lastFrame()?.includes('Play a sample set')))
  stdin.write('\u{1B}[96u\u{1B}[96;1:3u') // ` again closes it
  t.true(await eventually(() => !lastFrame()?.includes('Play a sample set')))
  stdin.write('\u{1B}[96;2u\u{1B}[96;2:3u') // Shift+` down and up
  await delay(50)
  t.false(lastFrame()?.includes('Play a sample set'))
  t.false(lastFrame()?.includes('Piano roll:'))
  t.deepEqual(kept, [])
  unmount()
})

test('two R presses in one read move the roll on twice', async (t) => {
  const kept: string[] = []
  const { output } = recordingOutput('stream', fakeLoopEngine())
  const { lastFrame, stdin, unmount } = renderApp({
    output,
    onRollChange(roll) {
      kept.push(roll)
      return undefined
    },
  })
  t.true(await reading(stdin))
  // R down and up, twice
  stdin.write('\u{1B}[114u\u{1B}[114;1:3u\u{1B}[114u\u{1B}[114;1:3u')
  t.true(
    await eventually(() =>
      lastFrame()?.includes('Piano roll: beside the keyboard')
    )
  )
  t.deepEqual(kept, ['below', 'beside'])
  unmount()
})

test('the help fits on one page in a tall window', async (t) => {
  const { lastFrame, stdin, stdout, unmount } = renderApp()
  resizeTo(stdout, 100, 30)
  t.true(await reading(stdin))
  stdin.write('?')
  t.true(await eventually(() => lastFrame()?.includes('Ctrl+C')))
  t.true(lastFrame()?.includes("A–'"))
  t.false(lastFrame()?.includes('1/2'))
  t.true(lastFrame()?.includes('? or Esc closes help'))
  t.false(lastFrame()?.includes('PgUp'))
  unmount()
})

/**
The help's page line, "2/3", if the frame has one.
*/
const helpPage = (frame = '') => {
  const [page, pages] =
    frame
      .split('\n')
      .map((line) => line.trim())
      .find((line) => /^\d+\/\d+$/v.test(line))
      ?.split('/') ?? []
  return page === undefined ? undefined : { page, pages }
}

for (const [columns, rows] of [
  [80, 24],
  [60, 20],
  [MIN_COLUMNS, MIN_ROWS],
] as const) {
  test(`every key in the help can be reached at ${columns}×${rows}`, async (t) => {
    const { lastFrame, stdin, stdout, unmount } = renderApp()
    resizeTo(stdout, columns, rows)
    t.true(await reading(stdin))
    stdin.write('?')
    t.true(await eventually(() => helpPage(lastFrame())?.page === '1'))
    t.true(lastFrame()?.includes('turn pages'))
    let seen = lastFrame() ?? ''
    for (
      let page = 0;
      page < 12 && helpPage(lastFrame())?.page !== helpPage(lastFrame())?.pages;
      page++
    ) {
      const before = lastFrame()
      stdin.write(PAGE_DOWN)
      // eslint-disable-next-line no-await-in-loop
      t.true(await eventually(() => lastFrame() !== before))
      seen += lastFrame() ?? ''
    }

    for (const [keys] of helpSections().flatMap(([, keyRows]) => keyRows)) {
      t.true(seen.includes(keys), keys)
    }

    unmount()
  })
}

test('↑ ↓ and Page Up and Down turn the help, and other keys wait', async (t) => {
  const { events, output } = recordingOutput()
  const { lastFrame, stdin, stdout, unmount } = renderApp({ output })
  resizeTo(stdout, 60, 20)
  t.true(await reading(stdin))
  stdin.write('?')
  t.true(await eventually(() => lastFrame()?.includes('1/3')))
  stdin.write('\u{1B}[B') // ↓
  t.true(await eventually(() => lastFrame()?.includes('2/3')))
  t.true(lastFrame()?.includes('octave 4'))
  stdin.write(PAGE_DOWN + PAGE_DOWN) // One past the end
  t.true(await eventually(() => lastFrame()?.includes('3/3')))
  stdin.write('\u{1B}[A') // ↑
  t.true(await eventually(() => lastFrame()?.includes('2/3')))
  stdin.write(PAGE_UP)
  t.true(await eventually(() => lastFrame()?.includes('1/3')))
  // Keys behind the help don't act: no note, no octave.
  stdin.write('a')
  stdin.write('x')
  await delay(40)
  t.deepEqual(events, [])
  t.true(lastFrame()?.includes('octave 4'))
  // Closed and opened again, the help starts on its first page.
  stdin.write('?')
  t.true(await eventually(() => lastFrame()?.includes("A–' play")))
  stdin.write('?')
  t.true(await eventually(() => lastFrame()?.includes('1/3')))
  unmount()
})

test('Page Down and Esc in the help leave the last loop offered', async (t) => {
  const { output } = recordingOutput('stream', fakeLoopEngine())
  const { lastFrame, stdin, stdout, unmount } = renderApp({
    output,
    lastLoop: LAST_LOOP,
  })
  resizeTo(stdout, 60, 20)
  t.true(await reading(stdin))
  stdin.write('?')
  t.true(await eventually(() => lastFrame()?.includes('1/3')))
  stdin.write(PAGE_DOWN)
  t.true(await eventually(() => lastFrame()?.includes('2/3')))
  t.false(lastFrame()?.includes('Starting fresh'))
  stdin.write('\u{1B}')
  t.true(await eventually(() => lastFrame()?.includes('Space plays')))
  t.false(lastFrame()?.includes('Starting fresh'))
  unmount()
})

test('the help says how --sync works under its keys', async (t) => {
  const link = new FakeLink('follower', {}, ['tdrums', 'tpiano'])
  const { lastFrame, stdin, stdout, unmount } = renderApp({ sync: link })
  resizeTo(stdout, 100, 30)
  t.true(await reading(stdin))
  stdin.write('?')
  t.true(
    await eventually(() =>
      lastFrame()?.includes('In time with other apps (--sync)')
    )
  )
  t.true(lastFrame()?.includes('Key releases: estimated'))
  t.true(lastFrame()?.includes('Piano roll: ● a note of the newest layer'))
  unmount()
})

import { Buffer } from 'node:buffer'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'ava'
import { decodeWav, readWavInfo } from '@gfargo/tsoundkit/wav'
import { SAMPLE_RATE } from '../audio/output.js'
import { loadSampleSource } from '../audio/sample-sets.js'
import { BAR_TICKS } from '../looper.js'
import {
  delay,
  eventually,
  fakeLoopEngine,
  pedalDown,
  reading,
  recordingOutput,
  renderApp,
  reportReleases,
} from './app-helpers.js'
import { pitchOf, readMidi, saveTestSet } from './helpers.js'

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

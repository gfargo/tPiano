import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'ava'
import type { Key } from 'ink'
import { readSliceManifest } from '@gfargo/tsoundkit/slices'
import { loadSampleSource, type SampleMode } from '../audio/sample-sets.js'
import { SAMPLE_RATE } from '../audio/output.js'
import { pickerKey, type PickerState } from '../components/sample-picker.js'
import {
  delay,
  eventually,
  reading,
  recordingOutput,
  renderApp,
  reportReleases,
} from './app-helpers.js'
import { saveTestSet } from './helpers.js'

const noKey: Key = {
  upArrow: false,
  downArrow: false,
  leftArrow: false,
  rightArrow: false,
  pageDown: false,
  pageUp: false,
  home: false,
  end: false,
  return: false,
  escape: false,
  ctrl: false,
  shift: false,
  tab: false,
  backspace: false,
  delete: false,
  meta: false,
  super: false,
  hyper: false,
  capsLock: false,
  numLock: false,
}

const ENTER = '\u{1B}[13u'
const TAB = '\u{1B}[9u'
const ESCAPE = '\u{1B}[27u'
const DOWN = '\u{1B}[B'
const UP = '\u{1B}[A'
const I_DOWN = '\u{1B}[105u'
const I_UP = '\u{1B}[105;1:3u'

const STATE: PickerState = {
  sets: [
    { name: 'hum', kind: 'instrument', slices: 1, roots: [57] },
    { name: 'kit', kind: 'hits', slices: 3, roots: [] },
  ],
  index: 0,
  mode: 'pitched',
  directory: '/sets',
}

test('the picker moves within its sets, switches the mode, and plays one', (t) => {
  const press = (key: Partial<Key>, input = '', state = STATE) =>
    pickerKey(state, input, { ...noKey, ...key })
  t.deepEqual(press({ downArrow: true }), {
    kind: 'move',
    state: { ...STATE, index: 1 },
  })
  t.deepEqual(press({ downArrow: true }, '', { ...STATE, index: 1 }), {
    kind: 'move',
    state: { ...STATE, index: 1 },
  })
  t.deepEqual(press({ upArrow: true }), { kind: 'move', state: STATE })
  t.deepEqual(press({ tab: true }), {
    kind: 'move',
    state: { ...STATE, mode: 'keys' },
  })
  t.deepEqual(press({ tab: true }, '', { ...STATE, mode: 'keys' }), {
    kind: 'move',
    state: STATE,
  })
  t.deepEqual(press({ return: true }, '', { ...STATE, index: 1 }), {
    kind: 'choose',
    name: 'kit',
    mode: 'pitched',
  })
  t.deepEqual(press({ escape: true }), { kind: 'close' })
  t.deepEqual(press({}, 'i'), { kind: 'close' })
  t.deepEqual(press({}, 'I'), { kind: 'close' })
  t.deepEqual(press({}, 'a'), { kind: 'none' })
  // Held keys repeat only to move.
  t.deepEqual(press({ eventType: 'repeat' }, 'i'), { kind: 'none' })
  t.deepEqual(press({ eventType: 'repeat', return: true }), { kind: 'none' })
  t.deepEqual(press({ eventType: 'repeat', downArrow: true }), {
    kind: 'move',
    state: { ...STATE, index: 1 },
  })
  // With no sets, Enter just closes it.
  t.deepEqual(press({ return: true }, '', { ...STATE, sets: [] }), {
    kind: 'close',
  })
})

const setsFolder = (t: { teardown: (function_: () => void) => void }) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'tpiano-picker-'))
  t.teardown(() => {
    fs.rmSync(directory, { recursive: true, force: true })
  })
  return directory
}

/**
A folder with a hits set and, saved after it, a hum at A3.
*/
const withSets = (t: { teardown: (function_: () => void) => void }) => {
  const directory = setsFolder(t)
  saveTestSet(directory, 'kit', { frequencies: [200, 400, 800] })
  saveTestSet(directory, 'hum', {
    frequencies: [220],
    kind: 'instrument',
    notes: [57],
  })
  return directory
}

const header = (frame: string | undefined) => frame?.split('\n', 2)[1] ?? ''

test('I lists the sample sets, and Enter plays one and keeps it', async (t) => {
  const directory = withSets(t)
  const { output, sounds, sampled } = recordingOutput()
  const kept: Array<{ name: string; mode: SampleMode }> = []
  const { lastFrame, stdin, unmount } = renderApp({
    output,
    sampleDirectory: directory,
    onSampledChange(choice) {
      kept.push(choice)
      return undefined
    },
  })
  t.true(await reading(stdin))
  stdin.write('i')
  t.true(await eventually(() => lastFrame()?.includes('Play a sample set')))
  const frame = lastFrame() ?? ''
  // Sets made to play as notes come first.
  t.true(frame.indexOf('› hum') < frame.indexOf('  kit'))
  t.true(frame.includes('instrument, 1 slice, at A3'))
  t.true(frame.includes('hits, 3 slices'))
  t.true(frame.includes('pitched: one sound on every key'))
  t.true(frame.includes('Enter play  Esc close'))
  stdin.write(ENTER)
  t.true(
    await eventually(() =>
      lastFrame()?.includes(
        'Sound: hum (sampled, pitched), pitched from A3, A0–A6'
      )
    )
  )
  t.false(lastFrame()?.includes('Play a sample set'))
  t.true(header(lastFrame()).includes('hum (sampled)'))
  t.deepEqual(kept, [{ name: 'hum', mode: 'pitched' }])
  t.true(await eventually(() => sounds.at(-1) === 'sampled'))
  // The output was given the set before it played it.
  t.is(sampled.at(-1), 21)
  unmount()
})

test('a set picked over another gets its notes ready', async (t) => {
  const directory = withSets(t)
  const { output, prepared } = recordingOutput()
  const { lastFrame, stdin, unmount } = renderApp({
    output,
    sampleDirectory: directory,
    sound: 'sampled',
    sampled: loadSampleSource('hum', 'pitched', {
      sampleRate: SAMPLE_RATE,
      directory,
    }),
  })
  t.true(await reading(stdin))
  // Pitched from A3 down to A0.
  t.true(await eventually(() => prepared.at(-1) === 21))
  stdin.write('i')
  t.true(await eventually(() => lastFrame()?.includes('Play a sample set')))
  stdin.write(TAB)
  await delay(20)
  stdin.write(ENTER)
  // A slice to a key, from middle C: still the sampled sound, a new set.
  t.true(await eventually(() => prepared.at(-1) === 60))
  unmount()
})

test('Tab plays a set a slice to a key, and a choice that cannot be saved says so', async (t) => {
  const directory = withSets(t)
  const { output, sampled } = recordingOutput()
  const kept: Array<{ name: string; mode: SampleMode }> = []
  const { lastFrame, stdin, unmount } = renderApp({
    output,
    sampleDirectory: directory,
    onSampledChange(choice) {
      kept.push(choice)
      return "Couldn't save it"
    },
  })
  t.true(await reading(stdin))
  stdin.write('i')
  t.true(await eventually(() => lastFrame()?.includes('Play a sample set')))
  stdin.write(DOWN)
  t.true(await eventually(() => lastFrame()?.includes('› kit')))
  stdin.write(TAB)
  t.true(
    await eventually(() => lastFrame()?.includes('keys: a slice on each key'))
  )
  stdin.write(ENTER)
  t.true(
    await eventually(() =>
      lastFrame()?.includes(
        "Sound: kit (sampled, keys), 3 slices on C4–D4. Couldn't save it"
      )
    )
  )
  t.deepEqual(kept, [{ name: 'kit', mode: 'keys' }])
  t.is(sampled.at(-1), 60)
  unmount()
})

test('the picker opens on the set playing, and Esc or I closes it', async (t) => {
  const directory = withSets(t)
  const { output } = recordingOutput()
  const { lastFrame, stdin, unmount } = renderApp({
    output,
    sampleDirectory: directory,
    sound: 'sampled',
    sampled: loadSampleSource('kit', 'keys', {
      sampleRate: SAMPLE_RATE,
      directory,
    }),
  })
  t.true(await reading(stdin))
  t.true(header(lastFrame()).includes('kit (sampled)'))
  stdin.write('i')
  t.true(await eventually(() => lastFrame()?.includes('› kit')))
  t.true(lastFrame()?.includes('♪ playing'))
  t.true(lastFrame()?.includes('keys: a slice on each key'))
  stdin.write(ESCAPE)
  t.true(await eventually(() => !lastFrame()?.includes('Play a sample set')))
  stdin.write(I_DOWN)
  stdin.write(I_UP)
  t.true(await eventually(() => lastFrame()?.includes('Play a sample set')))
  stdin.write(I_DOWN)
  t.true(await eventually(() => !lastFrame()?.includes('Play a sample set')))
  unmount()
})

test('with no sets saved, the picker says where they go', async (t) => {
  const directory = path.join(setsFolder(t), 'slices')
  const { output } = recordingOutput()
  const { lastFrame, stdin, unmount } = renderApp({
    output,
    sampleDirectory: directory,
  })
  t.true(await reading(stdin))
  stdin.write('i')
  t.true(
    await eventually(() =>
      lastFrame()?.includes(`No sample sets saved in ${directory} yet.`)
    )
  )
  t.true(lastFrame()?.includes('Record and cut one in tSampler'))
  stdin.write(ENTER)
  t.true(await eventually(() => !lastFrame()?.includes('No sample sets')))
  unmount()
})

test('a set gone since the list was made says so, and the picker stays', async (t) => {
  const directory = withSets(t)
  const { output } = recordingOutput()
  const { lastFrame, stdin, unmount } = renderApp({
    output,
    sampleDirectory: directory,
  })
  t.true(await reading(stdin))
  stdin.write('i')
  t.true(await eventually(() => lastFrame()?.includes('› hum')))
  fs.rmSync(path.join(directory, 'hum'), { recursive: true })
  stdin.write(ENTER)
  t.true(
    await eventually(() =>
      lastFrame()?.includes("Couldn't play hum: not a slice set")
    )
  )
  t.true(lastFrame()?.includes('Play a sample set'))
  unmount()
})

test('V goes round to the set from last time, and keeps the set with it', async (t) => {
  const directory = withSets(t)
  const { output, sounds } = recordingOutput()
  const kept: string[] = []
  const { lastFrame, stdin, unmount } = renderApp({
    output,
    sampleDirectory: directory,
    sound: 'pad',
    sampled: loadSampleSource('hum', 'pitched', {
      sampleRate: SAMPLE_RATE,
      directory,
    }),
    onSoundChange(sound) {
      kept.push(sound)
      return undefined
    },
    onSampledChange({ name, mode }) {
      kept.push(`sampled: ${name}, ${mode}`)
      return undefined
    },
  })
  t.true(await reading(stdin))
  t.true(await eventually(() => sounds.includes('pad')))
  stdin.write('v')
  t.true(
    await eventually(() =>
      lastFrame()?.includes('Sound: hum (sampled, pitched)')
    )
  )
  t.true(header(lastFrame()).includes('hum (sampled)'))
  await delay(400)
  stdin.write('v')
  t.true(await eventually(() => lastFrame()?.includes('Sound: piano')))
  t.deepEqual(kept, ['sampled: hum, pitched', 'piano'])
  unmount()
})

test('asked for the sampled sound with no set, the piano plays', async (t) => {
  const { output, sounds } = recordingOutput()
  const { lastFrame, unmount } = renderApp({ output, sound: 'sampled' })
  t.true(await eventually(() => sounds.includes('piano')))
  t.false(sounds.includes('sampled'))
  t.false(header(lastFrame()).includes('sampled'))
  unmount()
})

test('a file player has only the piano, so I says what to install', async (t) => {
  const { output } = recordingOutput('file')
  const { lastFrame, stdin, unmount } = renderApp({
    output,
    sampleDirectory: withSets(t),
  })
  t.true(await reading(stdin))
  stdin.write('i')
  t.true(
    await eventually(() =>
      lastFrame()?.includes('afplay plays only the piano. For the other sounds')
    )
  )
  t.false(lastFrame()?.includes('Play a sample set'))
  unmount()
})

test('the picker takes the note keys, but a note held when it opened still lets go', async (t) => {
  const { output, events } = recordingOutput()
  const { lastFrame, stdin, unmount } = renderApp({
    output,
    sampleDirectory: withSets(t),
  })
  t.true(await reportReleases(stdin))
  stdin.write('\u{1B}[97u') // A down
  t.true(await eventually(() => events.includes('on 60')))
  stdin.write(I_DOWN)
  t.true(await eventually(() => lastFrame()?.includes('Play a sample set')))
  stdin.write('\u{1B}[97;1:3u') // A up
  t.true(await eventually(() => events.includes('off 60')))
  stdin.write('\u{1B}[100u') // D down, in the picker
  await delay(50)
  t.false(events.includes('on 64'))
  unmount()
})

test('moving to a set plays a bit of it, opening plays nothing, and closing stops it', async (t) => {
  const directory = withSets(t)
  const { output, previews } = recordingOutput()
  const { lastFrame, stdin, unmount } = renderApp({
    output,
    sampleDirectory: directory,
  })
  t.true(await reading(stdin))
  stdin.write('i')
  t.true(await eventually(() => lastFrame()?.includes('› hum')))
  t.true(lastFrame()?.includes('↑ ↓ hear'))
  await delay(100)
  t.deepEqual(previews, [])
  // The kit's first slice, at its own pitch.
  stdin.write(DOWN)
  t.true(await eventually(() => previews.at(-1) === 200))
  // Back to the hum, at A3 as it was recorded.
  stdin.write(UP)
  t.true(await eventually(() => previews.at(-1) === 220))
  t.deepEqual(previews, ['stop', 200, 'stop', 220])
  // Moving past the end isn't moving.
  stdin.write(UP)
  await delay(100)
  t.is(previews.length, 4)
  // Tab only changes how the set plays.
  stdin.write(TAB)
  await delay(100)
  t.is(previews.length, 4)
  stdin.write(ESCAPE)
  t.true(await eventually(() => !lastFrame()?.includes('Play a sample set')))
  t.is(previews.at(-1), 'stop')
  unmount()
})

test('only the newest of quick moves is heard', async (t) => {
  const directory = withSets(t)
  saveTestSet(directory, 'bell', { frequencies: [600] })
  const { output, previews } = recordingOutput()
  const { lastFrame, stdin, unmount } = renderApp({
    output,
    sampleDirectory: directory,
  })
  t.true(await reading(stdin))
  stdin.write('i')
  t.true(await eventually(() => lastFrame()?.includes('› hum')))
  stdin.write(DOWN + DOWN)
  t.true(await eventually(() => previews.some((each) => each !== 'stop')))
  await delay(150)
  const marked = /› (?<name>\w+)/v.exec(lastFrame() ?? '')?.groups?.['name']
  t.true(marked === 'kit' || marked === 'bell')
  t.deepEqual(
    previews.filter((each) => each !== 'stop'),
    [marked === 'kit' ? 200 : 600]
  )
  unmount()
})

test('a set whose first slice cannot be read stays silent', async (t) => {
  const directory = withSets(t)
  const kit = path.join(directory, 'kit')
  const first = readSliceManifest(kit).slices[0]!.file
  fs.writeFileSync(path.join(kit, first), 'not a WAV file')
  const { output, previews } = recordingOutput()
  const { lastFrame, stdin, unmount } = renderApp({
    output,
    sampleDirectory: directory,
  })
  t.true(await reading(stdin))
  stdin.write('i')
  t.true(await eventually(() => lastFrame()?.includes('› hum')))
  stdin.write(DOWN)
  t.true(await eventually(() => lastFrame()?.includes('› kit')))
  await delay(150)
  t.deepEqual(previews, ['stop'])
  t.false(lastFrame()?.includes("Couldn't"))
  t.true(lastFrame()?.includes('Play a sample set'))
  unmount()
})

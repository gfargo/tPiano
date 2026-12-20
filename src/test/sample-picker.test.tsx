import fs from 'node:fs'
import path from 'node:path'
import test from 'ava'
import type { Key } from 'ink'
import { normalizeKey } from '@gfargo/tsoundkit/keys'
import { listSampleSets } from '@gfargo/tsoundkit/sample-sets'
import { readSliceManifest } from '@gfargo/tsoundkit/slices'
import { createAudioWorker } from '@gfargo/tsoundkit/worker'
import {
  delay,
  eventually,
  inkKey,
  kittyKey,
  peakOf,
  temporaryFolder,
} from '@gfargo/tsoundkit/testing'
import {
  loadSampleSource,
  SET_LEVEL,
  type SampleMode,
} from '../audio/sample-sets.js'
import { DEFAULT_SAMPLE_RATE } from '../audio/output.js'
import {
  chooseSet,
  chooseSetAsync,
  makeSamplePicker,
  type PickerState,
} from '../components/sample-picker.js'
import {
  reading,
  recordingOutput,
  renderApp,
  reportReleases,
} from './app-helpers.js'
import { saveTestSet } from './helpers.js'

const ENTER = kittyKey('Enter')
const TAB = kittyKey('Tab')
const ESCAPE = kittyKey('Escape')
const DOWN = '\u{1B}[B'
const UP = '\u{1B}[A'
const BACKTICK = '`'
const BACKTICK_DOWN = kittyKey('`')
const BACKTICK_UP = kittyKey('`', 'release')

const setsFolder = (t: { teardown: (function_: () => void) => void }) => {
  const directory = temporaryFolder('tpiano-picker-', t)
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

test('` lists the sample sets, and Enter plays one and keeps it', async (t) => {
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
  stdin.write(BACKTICK)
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
      sampleRate: DEFAULT_SAMPLE_RATE,
      directory,
    }),
  })
  t.true(await reading(stdin))
  // Pitched from A3 down to A0.
  t.true(await eventually(() => prepared.at(-1) === 21))
  stdin.write(BACKTICK)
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
  stdin.write(BACKTICK)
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

test('the picker opens on the set playing, and Esc or ` closes it', async (t) => {
  const directory = withSets(t)
  const { output } = recordingOutput()
  const { lastFrame, stdin, unmount } = renderApp({
    output,
    sampleDirectory: directory,
    sound: 'sampled',
    sampled: loadSampleSource('kit', 'keys', {
      sampleRate: DEFAULT_SAMPLE_RATE,
      directory,
    }),
  })
  t.true(await reading(stdin))
  t.true(header(lastFrame()).includes('kit (sampled)'))
  stdin.write(BACKTICK)
  t.true(await eventually(() => lastFrame()?.includes('› kit')))
  t.true(lastFrame()?.includes('♪ in use'))
  t.true(lastFrame()?.includes('keys: a slice on each key'))
  stdin.write(ESCAPE)
  t.true(await eventually(() => !lastFrame()?.includes('Play a sample set')))
  // Held, ` opens it once; pressed again, it closes it.
  stdin.write(BACKTICK_DOWN)
  stdin.write(kittyKey('`', 'repeat'))
  stdin.write(BACKTICK_UP)
  t.true(await eventually(() => lastFrame()?.includes('Play a sample set')))
  await delay(50)
  t.true(lastFrame()?.includes('Play a sample set'))
  stdin.write(BACKTICK_DOWN)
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
  stdin.write(BACKTICK)
  // The folder's path can be long enough to wrap onto its own line (macOS's
  // temporary folders are), so read the screen as one line of words.
  t.true(
    await eventually(() =>
      lastFrame()
        ?.replaceAll(/\s+/gv, ' ')
        .includes(`No sample sets saved in ${directory} yet.`)
    )
  )
  t.true(lastFrame()?.includes('Record and cut one with tSampler'))
  stdin.write(ENTER)
  t.true(await eventually(() => !lastFrame()?.includes('No sample sets')))
  unmount()
})

test('a set gone since the list was made is marked, and the picker stays', async (t) => {
  const directory = withSets(t)
  const { output } = recordingOutput()
  const { lastFrame, stdin, unmount } = renderApp({
    output,
    sampleDirectory: directory,
  })
  t.true(await reading(stdin))
  stdin.write(BACKTICK)
  t.true(await eventually(() => lastFrame()?.includes('› hum')))
  fs.rmSync(path.join(directory, 'hum'), { recursive: true })
  stdin.write(ENTER)
  t.true(
    await eventually(() =>
      lastFrame()?.includes("can't play it: not a slice set")
    )
  )
  t.true(lastFrame()?.includes('Play a sample set'))
  // Another set still plays.
  stdin.write(DOWN)
  t.true(await eventually(() => lastFrame()?.includes('› kit')))
  stdin.write(ENTER)
  t.true(await eventually(() => lastFrame()?.includes('Sound: kit (sampled')))
  t.false(lastFrame()?.includes('Play a sample set'))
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
      sampleRate: DEFAULT_SAMPLE_RATE,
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

test('a file player has only the piano, so ` says what to install', async (t) => {
  const { output } = recordingOutput('file')
  const { lastFrame, stdin, unmount } = renderApp({
    output,
    sampleDirectory: withSets(t),
  })
  t.true(await reading(stdin))
  stdin.write(BACKTICK)
  t.true(
    await eventually(() =>
      lastFrame()?.includes('afplay plays only the piano. Install ')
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
  stdin.write(kittyKey('a')) // A down
  t.true(await eventually(() => events.includes('on 60')))
  stdin.write(BACKTICK_DOWN)
  t.true(await eventually(() => lastFrame()?.includes('Play a sample set')))
  stdin.write(kittyKey('a', 'release')) // A up
  t.true(await eventually(() => events.includes('off 60')))
  stdin.write(kittyKey('d')) // D down, in the picker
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
  stdin.write(BACKTICK)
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
  stdin.write(BACKTICK)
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

test('a set whose first slice cannot be read stays silent, and says why', async (t) => {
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
  stdin.write(BACKTICK)
  t.true(await eventually(() => lastFrame()?.includes('› hum')))
  stdin.write(DOWN)
  t.true(await eventually(() => lastFrame()?.includes('› kit')))
  t.true(await eventually(() => lastFrame()?.includes("can't play it:")))
  t.deepEqual(previews, ['stop'])
  t.true(lastFrame()?.includes('Play a sample set'))
  unmount()
})

const A3 = 220
const A4 = 440

/**
A set whose first slice is far quieter than its second, as #114 had it.
*/
const withQuietFirst = (t: { teardown: (function_: () => void) => void }) => {
  const directory = withSets(t)
  saveTestSet(directory, 'soft-start', {
    frequencies: [A3, A4],
    levels: [0.05, 0.8],
  })
  return directory
}

/**
The picker tPiano makes, on `directory`, with what it hands each preview
and each change of its state.
*/
const pianoPicker = (directory: string) => {
  const previews: Array<Float32Array | undefined> = []
  const states: Array<PickerState | undefined> = []
  const picker = makeSamplePicker({
    directory,
    sampleRate: DEFAULT_SAMPLE_RATE,
    onChange(state) {
      states.push(state)
    },
    preview(sound) {
      previews.push(sound)
    },
  })
  const press = (input: string, key: Partial<Key> = {}) =>
    picker.key(normalizeKey(input, inkKey(key)))
  return { picker, previews, states, press }
}

test('tPiano’s picker: ` or Esc closes it, Tab switches pitched and keys, Enter hands back the set', (t) => {
  const { picker, press } = pianoPicker(withSets(t))
  picker.open()
  t.deepEqual(
    picker.state?.sets.map(({ name }) => name),
    ['hum', 'kit'],
    'sets made to play as notes first'
  )
  t.is(picker.state?.mode, 'pitched')
  t.is(press('', { tab: true }).kind, 'move')
  t.is(picker.state?.mode, 'keys')
  press('', { tab: true })
  t.is(picker.state?.mode, 'pitched')
  // I no longer closes it, and a note key does nothing in it.
  t.is(press('i').kind, 'none')
  t.is(press('a').kind, 'none')
  t.true(picker.isOpen)
  const chosen = press('', { return: true })
  t.is(chosen.kind, 'choose')
  t.like(chosen, { set: { name: 'hum' }, mode: 'pitched' })
  // Held, the key that opened it doesn't close it again.
  t.is(press('`', { eventType: 'repeat' }).kind, 'none')
  t.is(press('`').kind, 'close')
  t.false(picker.isOpen)
  picker.open({ current: 'kit', mode: 'keys' })
  t.like(picker.state, { index: 1, mode: 'keys' })
  t.is(press('', { escape: true }).kind, 'close')
  t.false(picker.isOpen)
})

test('a set moved to previews as loud as it plays once loaded (#114)', async (t) => {
  const directory = withQuietFirst(t)
  const { picker, previews, press } = pianoPicker(directory)
  // Open on the set before it, and move down to it.
  const sets = listSampleSets(directory).map(({ name }) => name)
  const at = sets.indexOf('soft-start')
  picker.open({ current: sets[at - 1] })
  press('', { downArrow: true })
  t.is(picker.state?.sets[picker.state.index]?.name, 'soft-start')
  t.true(await eventually(() => previews.some((each) => each !== undefined)))
  const preview = previews.findLast((each) => each !== undefined)
  // The first slice, as the loaded set plays it on its key.
  const loaded = loadSampleSource('soft-start', 'keys', {
    sampleRate: DEFAULT_SAMPLE_RATE,
    directory,
  })
  const played = peakOf(loaded.instrument.soundFor(60))
  t.true(Math.abs(peakOf(preview) - played) < 0.005, `${peakOf(preview)}`)
  // Levelled from the loud second slice. Levelled from the quiet first one
  // alone, as before, it previewed at the set's level, 16 times as loud.
  t.true(Math.abs(played - (0.05 * SET_LEVEL.level) / 0.8) < 0.003)
  t.true(peakOf(preview) < SET_LEVEL.level / 4)
  // A set of one level, the one before it, previews at the set's level.
  press('', { upArrow: true })
  const heard = () => previews.filter((each) => each !== undefined).length
  t.true(await eventually(() => heard() === 2))
  const level = peakOf(previews.at(-1))
  t.true(Math.abs(level - SET_LEVEL.level) < 0.02)
})

test('Enter loads the marked set and closes the picker', (t) => {
  const directory = withSets(t)
  const { picker, previews, press } = pianoPicker(directory)
  picker.open()
  press('', { downArrow: true })
  press('', { tab: true })
  const step = press('', { return: true })
  t.is(step.kind, 'choose')
  if (step.kind !== 'choose') {
    return
  }

  const source = chooseSet(
    picker,
    step.set.name,
    step.mode!,
    DEFAULT_SAMPLE_RATE
  )
  t.like(source, { name: 'kit', mode: 'keys', lowest: 60, highest: 62 })
  t.false(picker.isOpen)
  // Choosing stops the preview.
  t.is(previews.at(-1), undefined)
})

test('a set that fails to load is marked with why, and the picker stays open', (t) => {
  const directory = withSets(t)
  const { picker, states } = pianoPicker(directory)
  picker.open()
  fs.rmSync(path.join(directory, 'hum'), { recursive: true })
  t.is(chooseSet(picker, 'hum', 'pitched', DEFAULT_SAMPLE_RATE), undefined)
  t.true(picker.isOpen)
  t.deepEqual(picker.state?.problems, { hum: 'not a slice set' })
  t.deepEqual(states.at(-1)?.problems, { hum: 'not a slice set' })
  // A set made silent says so.
  saveTestSet(directory, 'hush', { frequencies: [A3], level: 0 })
  t.is(chooseSet(picker, 'hush', 'keys', DEFAULT_SAMPLE_RATE), undefined)
  t.is(picker.state?.problems['hush'], 'it is silent')
})

test('on the worker, a set loads as it does on the key press, and fails the same way', async (t) => {
  const directory = withSets(t)
  const worker = createAudioWorker()
  t.teardown(async () => worker.close())
  const { picker } = pianoPicker(directory)
  picker.open()
  const source = await chooseSetAsync(picker, 'kit', 'keys', {
    sampleRate: DEFAULT_SAMPLE_RATE,
    worker,
  })
  t.like(source, { name: 'kit', mode: 'keys', lowest: 60, highest: 62 })
  t.false(picker.isOpen)
  const there = loadSampleSource('kit', 'keys', {
    sampleRate: DEFAULT_SAMPLE_RATE,
    directory,
  })
  t.deepEqual(source?.instrument.soundFor(61), there?.instrument.soundFor(61))

  picker.open()
  fs.rmSync(path.join(directory, 'hum'), { recursive: true })
  t.is(
    await chooseSetAsync(picker, 'hum', 'pitched', {
      sampleRate: DEFAULT_SAMPLE_RATE,
      worker,
    }),
    undefined
  )
  t.true(picker.isOpen)
  t.deepEqual(picker.state?.problems, { hum: 'not a slice set' })
  saveTestSet(directory, 'hush', { frequencies: [A3], level: 0 })
  t.is(
    await chooseSetAsync(picker, 'hush', 'keys', {
      sampleRate: DEFAULT_SAMPLE_RATE,
      worker,
    }),
    undefined
  )
  t.is(picker.state?.problems['hush'], 'it is silent')
})

test('on the worker, picking another set cancels the one still loading', async (t) => {
  const directory = withSets(t)
  const worker = createAudioWorker()
  t.teardown(async () => worker.close())
  const { picker } = pianoPicker(directory)
  picker.open()
  const controller = new AbortController()
  const first = chooseSetAsync(picker, 'kit', 'keys', {
    sampleRate: DEFAULT_SAMPLE_RATE,
    worker,
    signal: controller.signal,
  })
  controller.abort()
  t.is(await first, undefined)
  // Not marked as a set that can't play, and the picker is still open.
  t.true(picker.isOpen)
  t.deepEqual(picker.state?.problems, {})
})

test('in the piano, a set moved to is heard at the loaded level', async (t) => {
  const directory = withQuietFirst(t)
  const { output, previews, previewPeaks } = recordingOutput()
  const { lastFrame, stdin, unmount } = renderApp({
    output,
    sampleDirectory: directory,
  })
  t.true(await reading(stdin))
  stdin.write(BACKTICK)
  t.true(await eventually(() => lastFrame()?.includes('› hum')))
  const sets = listSampleSets(directory).map(({ name }) => name)
  stdin.write(DOWN.repeat(sets.indexOf('soft-start')))
  t.true(await eventually(() => lastFrame()?.includes('› soft-start')))
  t.true(await eventually(() => previews.at(-1) === A3))
  const loaded = loadSampleSource('soft-start', 'keys', {
    sampleRate: DEFAULT_SAMPLE_RATE,
    directory,
  })
  const played = peakOf(loaded.instrument.soundFor(60))
  t.true(Math.abs(previewPeaks.at(-1)! - played) < 0.005)
  unmount()
})

test('I no longer opens the picker', async (t) => {
  const { output } = recordingOutput()
  const { lastFrame, stdin, unmount } = renderApp({
    output,
    sampleDirectory: withSets(t),
  })
  t.true(await reading(stdin))
  stdin.write('i')
  await delay(100)
  t.false(lastFrame()?.includes('Play a sample set'))
  unmount()
})

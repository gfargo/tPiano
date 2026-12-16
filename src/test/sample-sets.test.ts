import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'ava'
import { saveSliceSet } from '@gfargo/tsoundkit/slices'
import {
  isSampleMode,
  isSetName,
  KEYS_FIRST_NOTE,
  listSampleSets,
  loadLoopSets,
  loadPreview,
  loadSampleSource,
  missingSetsText,
  PREVIEW_SECONDS,
  playedText,
  setText,
  sourceText,
} from '../audio/sample-sets.js'
import { SAMPLE_RATE } from '../audio/output.js'
import { RINGS_OUT, SOUND_PROGRAMS, SOUND_RELEASES } from '../audio/sounds.js'
import { pitchOf, saveTestSet, sine } from './helpers.js'

const folder = (t: { teardown: (function_: () => void) => void }) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'tpiano-sets-'))
  t.teardown(() => {
    fs.rmSync(directory, { recursive: true, force: true })
  })
  return directory
}

const peak = (samples: Float32Array): number => {
  let loudest = 0
  for (const value of samples) {
    loudest = Math.max(loudest, Math.abs(value))
  }

  return loudest
}

/**
Whether a sound is at `hertz`, within 3 %, measured past its fade in.
*/
const isAt = (sound: Float32Array | undefined, hertz: number): boolean => {
  const pitch = sound && pitchOf(sound.subarray(500, 3000), SAMPLE_RATE)
  return pitch !== undefined && Math.abs(pitch - hertz) < hertz * 0.03
}

const A3 = 220
const A4 = 440

test('lists sets made to play as notes first, with their notes', (t) => {
  const directory = folder(t)
  saveTestSet(directory, 'drums', { frequencies: [100, 200, 300] })
  saveTestSet(directory, 'hum', {
    frequencies: [A3],
    kind: 'instrument',
    notes: [57],
  })
  saveTestSet(directory, 'choir', {
    frequencies: [A3, A4],
    kind: 'instrument',
    notes: [69, 57],
  })
  const sets = listSampleSets(directory)
  t.deepEqual(
    sets.map(({ name }) => name).slice(2),
    ['drums'],
    'hits come last'
  )
  t.deepEqual(
    sets
      .slice(0, 2)
      .map(({ name }) => name)
      .toSorted(),
    ['choir', 'hum']
  )
  const text = Object.fromEntries(sets.map((set) => [set.name, setText(set)]))
  t.is(text['hum'], 'instrument, 1 slice, at A3')
  t.is(text['choir'], 'instrument, 2 slices, A3–A4')
  t.is(text['drums'], 'hits, 3 slices')
})

test('a missing slices folder lists nothing', (t) => {
  const nowhere = path.join(folder(t), 'nowhere')
  t.deepEqual(listSampleSets(nowhere), [])
})

test('only a plain folder name is a set name', (t) => {
  t.true(isSetName('hum'))
  t.true(isSetName('my hum-2'))
  for (const name of ['', ' ', '.', '..', '../hum', 'a/b', String.raw`a\b`]) {
    t.false(isSetName(name), `"${name}"`)
  }

  t.true(isSampleMode('pitched'))
  t.true(isSampleMode('keys'))
  t.false(isSampleMode('drums'))
})

test('pitched: a slice plays on every key, at the key’s pitch', (t) => {
  const directory = folder(t)
  saveTestSet(directory, 'hum', {
    frequencies: [A3],
    kind: 'instrument',
    notes: [57],
  })
  const source = loadSampleSource('hum', 'pitched', {
    sampleRate: SAMPLE_RATE,
    directory,
  })
  t.is(source.mode, 'pitched')
  t.is(source.kind, 'instrument')
  // 36 semitones either side of A3.
  t.is(source.lowest, 21)
  t.is(source.highest, 93)
  t.is(sourceText(source), 'pitched from A3, A0–A6')
  const sound = (midi: number) => source.instrument.soundFor(midi)
  for (const [midi, hertz] of [
    [57, A3],
    [69, A4],
    [45, 110],
  ] as const) {
    t.true(isAt(sound(midi), hertz), `${midi}`)
  }

  // Past its range a key plays nothing rather than failing.
  t.is(sound(94), undefined)
  t.is(sound(127), undefined)
  t.is(sound(-1), undefined)
})

test('pitched: slices with notes each cover the keys nearest them', (t) => {
  const directory = folder(t)
  saveTestSet(directory, 'two', {
    frequencies: [A3, 660],
    kind: 'instrument',
    notes: [57, 76],
  })
  const source = loadSampleSource('two', 'pitched', {
    sampleRate: SAMPLE_RATE,
    directory,
  })
  t.deepEqual(source.instrument.roots, [57, 76])
  t.is(sourceText(source), 'pitched from A3 E5, A0–C8')
  // E5 plays its own slice as it is.
  t.true(isAt(source.instrument.soundFor(76), 660))
})

test('pitched: a set with no notes plays its first slice from middle C', (t) => {
  const directory = folder(t)
  saveTestSet(directory, 'drums', { frequencies: [A3, A4] })
  const source = loadSampleSource('drums', 'pitched', {
    sampleRate: SAMPLE_RATE,
    directory,
  })
  t.is(source.kind, 'hits')
  t.deepEqual(source.instrument.roots, [60])
  t.true(isAt(source.instrument.soundFor(60), A3))
})

test('keys: each slice is on a key of its own, from middle C', (t) => {
  const directory = folder(t)
  saveTestSet(directory, 'kit', { frequencies: [200, 400, 800] })
  const source = loadSampleSource('kit', 'keys', {
    sampleRate: SAMPLE_RATE,
    directory,
  })
  t.is(KEYS_FIRST_NOTE, 60)
  t.is(source.lowest, 60)
  t.is(source.highest, 62)
  t.is(sourceText(source), '3 slices on C4–D4')
  for (const [index, hertz] of [200, 400, 800].entries()) {
    t.true(isAt(source.instrument.soundFor(60 + index), hertz))
  }

  t.is(source.instrument.soundFor(59), undefined)
  t.is(source.instrument.soundFor(63), undefined)
})

test('a copied set is named for its folder, not what its slices.json says', (t) => {
  const directory = folder(t)
  saveTestSet(directory, 'hum', { frequencies: [A3] })
  fs.cpSync(path.join(directory, 'hum'), path.join(directory, 'hum copy'), {
    recursive: true,
  })
  const source = loadSampleSource('hum copy', 'keys', {
    sampleRate: SAMPLE_RATE,
    directory,
  })
  t.is(source.name, 'hum copy')
})

test('a set plays about as loud as the piano, however it was recorded', (t) => {
  const directory = folder(t)
  saveTestSet(directory, 'loud', { frequencies: [A3], level: 0.99 })
  saveTestSet(directory, 'quiet', { frequencies: [A3], level: 0.05 })
  saveTestSet(directory, 'whisper', { frequencies: [A3], level: 0.001 })
  const level = (name: string) =>
    peak(
      loadSampleSource(name, 'keys', {
        sampleRate: SAMPLE_RATE,
        directory,
      }).instrument.soundFor(60)!
    )
  t.true(Math.abs(level('loud') - 0.5) < 0.02)
  t.true(Math.abs(level('quiet') - 0.5) < 0.02)
  // A near-silent set is turned up only so far.
  t.true(level('whisper') < 0.02)
})

/**
A float WAV file of `samples`, which can hold values a 16-bit one can't.
*/
const floatWav = (samples: Float32Array, sampleRate: number): Uint8Array => {
  const bytes = new Uint8Array(44 + samples.length * 4)
  const view = new DataView(bytes.buffer)
  const ascii = (text: string, at: number) => {
    for (const [index, character] of [...text].entries()) {
      view.setUint8(at + index, character.codePointAt(0)!)
    }
  }

  ascii('RIFF', 0)
  view.setUint32(4, 36 + samples.length * 4, true)
  ascii('WAVEfmt ', 8)
  view.setUint32(16, 16, true)
  view.setUint16(20, 3, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * 4, true)
  view.setUint16(32, 4, true)
  view.setUint16(34, 32, true)
  ascii('data', 36)
  view.setUint32(40, samples.length * 4, true)
  for (const [index, value] of samples.entries()) {
    view.setFloat32(44 + index * 4, value, true)
  }

  return bytes
}

test('a slice with samples that are not numbers still plays', (t) => {
  const directory = folder(t)
  saveTestSet(directory, 'kit', { frequencies: [A3, A4] })
  const samples = sine(A3, 1 / 3, SAMPLE_RATE, 0.8)
  samples[1000] = NaN
  samples[2000] = Infinity
  fs.writeFileSync(
    path.join(directory, 'kit', '01.wav'),
    floatWav(samples, SAMPLE_RATE)
  )
  const source = loadSampleSource('kit', 'keys', {
    sampleRate: SAMPLE_RATE,
    directory,
  })
  for (const midi of [60, 61]) {
    const sound = source.instrument.soundFor(midi)!
    t.true(
      sound.every((value) => Number.isFinite(value)),
      `${midi}`
    )
    t.true(Math.abs(peak(sound) - 0.5) < 0.02, `${midi}`)
  }
})

test('a set that has gone, or is silent, says why', (t) => {
  const directory = folder(t)
  const options = { sampleRate: SAMPLE_RATE, directory }
  t.throws(() => loadSampleSource('gone', 'pitched', options), {
    message: 'not a slice set',
  })
  t.throws(() => loadSampleSource('../elsewhere', 'pitched', options), {
    message: 'not a slice set',
  })
  saveTestSet(directory, 'silent', { frequencies: [A3], level: 0 })
  t.throws(() => loadSampleSource('silent', 'pitched', options), {
    message: 'it is silent',
  })
  saveTestSet(directory, 'broken', { frequencies: [A3] })
  fs.rmSync(path.join(directory, 'broken', '01.wav'))
  t.throws(() => loadSampleSource('broken', 'pitched', options), {
    message: /^01\.wav: /v,
  })
})

test('slices that cannot be read are named, and the rest still play', (t) => {
  const directory = folder(t)
  saveTestSet(directory, 'kit', { frequencies: [200, 400] })
  fs.writeFileSync(path.join(directory, 'kit', '02.wav'), 'not a wav')
  const source = loadSampleSource('kit', 'keys', {
    sampleRate: SAMPLE_RATE,
    directory,
  })
  t.is(source.problems.length, 1)
  t.regex(source.problems[0]!, /^02\.wav: /v)
  t.is(sourceText(source), '1 slice on C4')
  t.is(playedText(source), "1 slice on C4. 1 slice couldn't be read")
})

test('the sampled sound rings out like the piano and saves as the piano', (t) => {
  t.true(RINGS_OUT.sampled)
  t.is(SOUND_PROGRAMS.sampled, SOUND_PROGRAMS.piano)
  t.is(SOUND_RELEASES.sampled, SOUND_RELEASES.piano)
})

test('a set is previewed by its first slice, at its own note and level', async (t) => {
  const directory = folder(t)
  saveTestSet(directory, 'choir', {
    frequencies: [A4, A3],
    kind: 'instrument',
    notes: [69, 57],
    level: 0.1,
  })
  saveTestSet(directory, 'kit', { frequencies: [A3, A4], sampleRate: 44_100 })
  const choir = await loadPreview('choir', {
    sampleRate: SAMPLE_RATE,
    directory,
  })
  t.true(isAt(choir, A4))
  // Turned up as the set is, to about the piano's level.
  t.true(Math.abs(peak(choir) - 0.5) < 0.02)
  // Taken to the mixer's rate.
  const kit = await loadPreview('kit', { sampleRate: SAMPLE_RATE, directory })
  t.true(isAt(kit, A3))
  t.true(Math.abs(kit.length - SAMPLE_RATE / 3) < 2)
})

test('a long slice is previewed for two seconds, fading out', async (t) => {
  const directory = folder(t)
  const data = sine(A3, 5, SAMPLE_RATE)
  saveSliceSet(
    'drone',
    {
      data,
      sampleRate: SAMPLE_RATE,
      trim: { start: 0, end: data.length },
      markers: [],
    },
    { directory, kind: 'instrument', notes: [57] }
  )
  const sound = await loadPreview('drone', {
    sampleRate: SAMPLE_RATE,
    directory,
  })
  t.is(sound.length, PREVIEW_SECONDS * SAMPLE_RATE)
  // Quiet by its end, after the fade starts.
  t.true(peak(sound.subarray(-30)) < 0.01)
  t.true(peak(sound.subarray(-SAMPLE_RATE / 2, -SAMPLE_RATE / 4)) > 0.4)
})

test('a set that cannot be previewed says why, without throwing at once', async (t) => {
  const directory = folder(t)
  saveTestSet(directory, 'kit', { frequencies: [A3] })
  const options = { sampleRate: SAMPLE_RATE, directory }
  await t.throwsAsync(loadPreview('gone', options))
  await t.throwsAsync(loadPreview('../kit', options), {
    message: 'not a slice set',
  })
  const kit = path.join(directory, 'kit')
  for (const file of fs.readdirSync(kit)) {
    if (file !== 'slices.json') {
      fs.writeFileSync(path.join(kit, file), 'not a WAV file')
    }
  }

  await t.throwsAsync(loadPreview('kit', options))
})

test('the sets a loop was played on are loaded, and those that cannot be are named', (t) => {
  const directory = folder(t)
  saveTestSet(directory, 'hum', { frequencies: [A3] })
  const options = { sampleRate: SAMPLE_RATE, directory }
  const loaded = loadSampleSource('hum', 'keys', options)
  const { sets, missing } = loadLoopSets(
    [
      { sound: { name: 'sampled', set: 'hum', mode: 'pitched' } },
      { sound: { name: 'pad' } },
      {},
      { sound: { name: 'sampled', set: 'hum', mode: 'keys' } },
      { sound: { name: 'sampled', set: 'gone', mode: 'pitched' } },
      { sound: { name: 'sampled', set: 'gone', mode: 'keys' } },
    ],
    { ...options, loaded }
  )
  t.deepEqual(
    sets.map(({ name, mode }) => [name, mode]),
    [
      ['hum', 'pitched'],
      ['hum', 'keys'],
    ]
  )
  // The set already loaded for the keys isn't loaded again.
  t.is(sets[1], loaded)
  t.deepEqual(missing, [{ name: 'gone', reason: 'not a slice set' }])
})

test("says which of the loop's sets play on the piano instead", (t) => {
  t.is(
    missingSetsText([{ name: 'gone', reason: 'not a slice set' }]),
    'The sample set "gone" in the loop isn\'t there any more, so the piano plays its notes'
  )
  t.is(
    missingSetsText([
      { name: 'a', reason: 'not a slice set' },
      { name: 'b', reason: 'it is silent' },
      { name: 'c', reason: 'not a slice set' },
    ]),
    'The sample sets "a", "b" and "c" in the loop can\'t be played, so the piano plays their notes'
  )
})

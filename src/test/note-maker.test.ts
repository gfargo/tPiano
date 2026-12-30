import path from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'ava'
import type { SampledInstrument } from '@gfargo/tsoundkit/instrument'
import { saveSliceSet } from '@gfargo/tsoundkit/slices'
import { AudioStream } from '@gfargo/tsoundkit/stream'
import {
  eventually,
  FakeTime,
  nextTurn,
  RecordingSink,
  temporaryFolder,
} from '@gfargo/tsoundkit/testing'
import { Mixer } from '../audio/mixer.js'
import { NoteMaker, type NoteMakerOptions } from '../audio/note-maker.js'
import { LEAD, StreamOutput } from '../audio/output.js'
import { loadSampleSource, type SampleMode } from '../audio/sample-sets.js'
import {
  hasSampledNote,
  keepSampledNote,
  sampledNote,
} from '../audio/sampled-notes.js'
import { SampleLibrary } from '../audio/samples.js'
import {
  hasSynthNote,
  keepSynthNote,
  renderSynthNote,
  synthNote,
  type SynthSound,
} from '../audio/sounds.js'
import { notesInReach } from '../layout.js'

/*
The notes in reach are made ahead on threads of their own, likeliest first,
so a chord struck soon after tPiano opens or the sound changes finds them
made. Each test uses a rate or notes of its own: what is made is kept for
the whole file.
*/

const assets = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  'assets',
  'piano-sounds'
)

const sameAudio = (
  a: Float32Array | undefined,
  b: Float32Array | undefined
): boolean =>
  a?.length === b?.length &&
  (a ?? []).every((value, index) => value === b?.[index]) &&
  a !== undefined

const makerFor = (
  t: { teardown: (function_: () => void) => void },
  sampleRate: number,
  pool?: NoteMakerOptions['pool']
) => {
  const samples = new SampleLibrary(assets)
  const notes = new NoteMaker({ samples, sampleRate, pool })
  t.teardown(() => {
    notes.close()
  })
  return { samples, notes }
}

const outputFor = (
  samples: SampleLibrary,
  sampleRate: number,
  notes?: NoteMaker
) => {
  const time = new FakeTime()
  const mixer = new Mixer(sampleRate)
  const stream = new AudioStream({
    renderer: mixer,
    sampleRate,
    name: 'test',
    sink: new RecordingSink(),
    lead: LEAD,
    clock: time.clock,
    timers: time.timers,
  })
  return new StreamOutput({ samples, mixer, stream, notes })
}

/**
The home row from A to ;, as a player strikes all ten at once.
*/
const homeRow = (c: number) =>
  [0, 2, 4, 5, 7, 9, 11, 12, 14, 16].map((offset) => c + offset)

test('the keys in reach are got ready likeliest first', (t) => {
  // The home row from A to K, the black keys above it, then past K.
  t.deepEqual(
    notesInReach(60),
    [60, 62, 64, 65, 67, 69, 71, 72, 61, 63, 66, 68, 70, 74, 73, 75, 76, 77]
  )
  // Dvorak has no key of tPiano's in the place of '.
  t.false(notesInReach(60, 'dvorak').includes(77))
  t.is(notesInReach(48, 'dvorak').length, 17)
})

test('notes made on threads are the notes made here', async (t) => {
  const rate = 48_000
  const { samples, notes } = makerFor(t, rate)
  notes.make([
    { sound: 'piano', midi: 60 },
    { sound: 'electric-piano', midi: 62 },
    { sound: 'organ', midi: 64 },
  ])
  t.true(await eventually(() => notes.idle, { ms: 10_000 }))
  t.true(samples.has(60, rate))
  t.true(
    sameAudio(
      samples.sound(60, rate),
      new SampleLibrary(assets).sound(60, rate)
    )
  )
  t.true(
    sameAudio(
      synthNote('electric-piano', 62, rate)?.samples,
      renderSynthNote('electric-piano', 62, rate)?.samples
    )
  )
  const organ = synthNote('organ', 64, rate)
  t.is(organ?.loopFrom, renderSynthNote('organ', 64, rate)?.loopFrom)
})

test('a chord struck once the sound changes finds its notes made', async (t) => {
  const rate = 44_100
  const sounds: SynthSound[] = ['grand-piano', 'electric-piano', 'organ', 'pad']
  const { samples, notes } = makerFor(t, rate)
  const output = outputFor(samples, rate, notes)
  t.teardown(() => {
    output.close()
  })
  for (const sound of sounds) {
    const changed = performance.now()
    output.setSound(sound)
    output.prepare(notesInReach(60))
    // eslint-disable-next-line no-await-in-loop
    const made = await eventually(
      () => homeRow(60).every((midi) => hasSynthNote(sound, midi, rate)),
      { ms: 10_000, every: 2 }
    )
    t.true(made, sound)
    // On a quiet machine this is a few tens of milliseconds; the chord
    // struck now makes nothing on the main thread, so it comes in on time.
    t.log(
      `${sound}: the home row made ${Math.round(performance.now() - changed)} ms after the change`
    )
    for (const midi of homeRow(60)) {
      output.noteOn(midi)
    }

    t.true(output.mixer.activeVoices >= homeRow(60).length, sound)
    output.stopAll()
  }

  // The rest of the keys in reach follow.
  t.true(await eventually(() => notes.idle, { ms: 10_000 }))
  t.true(notesInReach(60).every((midi) => hasSynthNote('pad', midi, rate)))
})

test('a chord struck at once is made here, as before, and kept', async (t) => {
  const rate = 32_000
  const { samples, notes } = makerFor(t, rate)
  const output = outputFor(samples, rate, notes)
  t.teardown(() => {
    output.close()
  })
  output.setSound('pad')
  output.prepare(notesInReach(60))
  // Struck before the threads give anything back: each note the threads
  // haven't made is made here when its key is played, so the chord is late
  // by the time those take (about 10 ms a note at 44.1 kHz).
  const made = homeRow(60).map((midi) => {
    output.noteOn(midi)
    return synthNote('pad', midi, rate)
  })
  t.true(made.every((note) => note !== undefined))
  t.true(await eventually(() => notes.idle, { ms: 10_000 }))
  // What the threads made later doesn't take the place of what is playing.
  t.deepEqual(
    homeRow(60).map((midi) => synthNote('pad', midi, rate)),
    made
  )
})

test('a note kept already is not replaced', (t) => {
  const first = { samples: new Float32Array(4) }
  keepSynthNote('organ', 30, 8000, first)
  keepSynthNote('organ', 30, 8000, { samples: new Float32Array(8) })
  t.is(synthNote('organ', 30, 8000), first)
  const samples = new SampleLibrary(assets)
  const sound = new Float32Array(2)
  samples.keep(40, 8000, sound)
  samples.keep(40, 8000, new Float32Array(3))
  t.true(samples.has(40, 8000))
  t.is(samples.sound(40, 8000), sound)
})

test('new notes take the place of those waiting, and those being made are kept', async (t) => {
  const rate = 22_050
  const { notes } = makerFor(t, rate, { inline: true, size: 1 })
  notes.make([40, 41, 42].map((midi) => ({ sound: 'organ', midi })))
  notes.make([{ sound: 'organ', midi: 50 }])
  t.true(await eventually(() => notes.idle))
  t.true(hasSynthNote('organ', 40, rate))
  t.false(hasSynthNote('organ', 41, rate))
  t.false(hasSynthNote('organ', 42, rate))
  t.true(hasSynthNote('organ', 50, rate))
  // Notes made already are left out.
  notes.make([{ sound: 'organ', midi: 50 }])
  t.true(notes.idle)
})

/**
A set of one 220 Hz slice, on A3, with a loop in its middle, loaded to play
`mode`.
*/
const humFor = (
  t: Parameters<typeof temporaryFolder>[1],
  rate: number,
  mode: SampleMode = 'pitched'
) => {
  const directory = temporaryFolder('tpiano-maker-', t)
  const length = Math.round(rate / 2)
  const data = Float32Array.from(
    { length },
    (_, index) => 0.5 * Math.sin((2 * Math.PI * 220 * index) / rate)
  )
  saveSliceSet(
    'hum',
    { data, sampleRate: rate, trim: { start: 0, end: length }, markers: [] },
    {
      directory,
      kind: 'instrument',
      notes: [57],
      loops: [{ start: Math.round(length / 4), end: Math.round(length / 2) }],
    }
  )
  return loadSampleSource('hum', mode, { sampleRate: rate, directory })
    .instrument
}

/**
Count the notes `instrument` makes on this thread.
*/
const counted = (instrument: SampledInstrument): number[] => {
  const asked: number[] = []
  const noteFor = instrument.noteFor.bind(instrument)
  instrument.noteFor = (midi) => {
    asked.push(midi)
    return noteFor(midi)
  }

  return asked
}

test("a pitched sample set's notes are made on threads, as the set makes them", async (t) => {
  const rate = 44_100
  const { samples, notes } = makerFor(t, rate)
  const output = outputFor(samples, rate, notes)
  t.teardown(() => {
    output.close()
  })
  const instrument = humFor(t, rate)
  // The same set, to make each note here and compare.
  const here = humFor(t, rate)
  output.setSampled(instrument)
  output.setSound('sampled')
  const asked = counted(instrument)
  // A3 is the slice's own note, played as it is; the others are pitched.
  const keys = [57, ...homeRow(60), 40]
  output.prepare(keys)
  t.true(
    await eventually(
      () => keys.every((midi) => hasSampledNote(instrument, midi)),
      { ms: 10_000 }
    )
  )
  t.deepEqual(asked, [])
  for (const midi of keys) {
    const made = sampledNote(instrument, midi)
    const expected = here.noteFor(midi)
    t.true(sameAudio(made?.sound, expected?.sound), String(midi))
    t.is(made?.loopFrom, expected?.loopFrom, String(midi))
    // What came back is the main thread's own, not memory it shares.
    t.false(made?.sound.buffer instanceof SharedArrayBuffer)
  }

  // A chord struck now makes nothing on the main thread.
  for (const midi of homeRow(60)) {
    output.noteOn(midi)
  }

  t.deepEqual(asked, [])
  t.true(output.mixer.activeVoices >= homeRow(60).length)
})

test("with no threads, a pitched sample set's notes are still made ahead", async (t) => {
  // As where threads can't start: the note maker's jobs run here, one a
  // turn.
  const rate = 22_050
  const { samples, notes } = makerFor(t, rate, { inline: true, size: 1 })
  const output = outputFor(samples, rate, notes)
  t.teardown(() => {
    output.close()
  })
  const instrument = humFor(t, rate)
  output.setSampled(instrument)
  output.setSound('sampled')
  output.prepare([62, 64])
  t.true(await eventually(() => notes.idle))
  t.true(hasSampledNote(instrument, 62))
  t.true(hasSampledNote(instrument, 64))
})

test('a sample set played on keys is still got ready here, one per turn', async (t) => {
  const rate = 44_100
  const { samples, notes } = makerFor(t, rate, { inline: true, size: 1 })
  const output = outputFor(samples, rate, notes)
  t.teardown(() => {
    output.close()
  })
  const instrument = humFor(t, rate, 'keys')
  output.setSampled(instrument)
  output.setSound('sampled')
  const asked = counted(instrument)
  // Middle C is made already, as the sound changed.
  output.prepare([60, 61, 62])
  t.true(notes.idle)
  for (let index = 0; index < 4; index++) {
    // eslint-disable-next-line no-await-in-loop
    await nextTurn()
  }

  t.deepEqual(asked, [61, 62])
})

test('a sample-set note made here is kept, and not replaced by one from a thread', (t) => {
  const instrument = humFor(t, 16_000)
  const made = sampledNote(instrument, 60)
  t.true(hasSampledNote(instrument, 60))
  keepSampledNote(instrument, 60, { sound: new Float32Array(3) })
  t.is(sampledNote(instrument, 60), made)
  // One made on a thread is kept until it is played.
  const fromThread = { sound: new Float32Array(2) }
  keepSampledNote(instrument, 62, fromThread)
  t.is(sampledNote(instrument, 62), fromThread)
})

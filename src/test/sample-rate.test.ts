import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'ava'
import { temporaryFolder } from '@gfargo/tsoundkit/testing'
import { decodeWav } from '@gfargo/tsoundkit/wav'
import {
  DEFAULT_SAMPLE_RATE,
  SAMPLE_RATES,
  soundNote,
} from '../audio/output.js'
import { PIANO_RATE, pianoNote } from '../audio/piano.js'
import { SampleLibrary } from '../audio/samples.js'
import type { SoundName } from '../audio/sounds.js'
import { BUILT_IN_PIANO, loopToWav, renderLoop } from '../export.js'
import { readLoop } from '../loop-file.js'
import { Looper } from '../looper.js'
import { DEFAULT_OPTIONS, optionProblem, resolveOptions } from '../options.js'
import { FakeEngine } from './helpers.js'

/*
TPiano at each rate the sampleRate setting takes: the same sounds and the
same timing, with more highs at the higher rates.
*/

const assets = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  'assets',
  'piano-sounds'
)

const fixture = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  'src',
  'test',
  'fixtures',
  'loop-0.28.json'
)

/**
The loudness of `samples` over each `seconds` of it, measured on the same
stretches of time at any rate.
*/
const envelope = (
  samples: ArrayLike<number>,
  rate: number,
  seconds = 0.05,
  channels = 1
): number[] => {
  const levels: number[] = []
  for (let index = 0; ; index++) {
    const from = Math.floor(index * seconds * rate)
    const to = Math.floor((index + 1) * seconds * rate)
    if (to * channels > samples.length) {
      return levels
    }

    let sum = 0
    for (let at = from * channels; at < to * channels; at++) {
      sum += samples[at]! ** 2
    }

    levels.push(Math.sqrt(sum / ((to - from) * channels)))
  }
}

/**
The biggest difference in dB between two envelopes, over the stretches
where either is louder than 60 dB below full scale.
*/
const worstDecibels = (a: number[], b: number[]): number =>
  Math.max(
    0,
    ...a
      .slice(0, b.length)
      .map((level, index) => [level, b[index]!] as const)
      .filter(([one, other]) => one >= 0.001 || other >= 0.001)
      .map(([one, other]) =>
        Math.abs(20 * Math.log10((other + 1e-9) / (one + 1e-9)))
      )
  )

const peakOf = (samples: Iterable<number>): number => {
  let peak = 0
  for (const value of samples) {
    peak = Math.max(peak, Math.abs(value))
  }

  return peak
}

/**
How strongly `samples` hold a sine at `frequency` (Goertzel), per sample.
*/
const strength = (
  samples: Float32Array,
  frequency: number,
  rate: number
): number => {
  const coefficient = 2 * Math.cos((2 * Math.PI * frequency) / rate)
  let previous = 0
  let before = 0
  for (const sample of samples) {
    const next = sample + coefficient * previous - before
    before = previous
    previous = next
  }

  return (
    Math.sqrt(
      previous * previous + before * before - coefficient * previous * before
    ) / samples.length
  )
}

/**
A settings file holding `values`, removed after the test.
*/
const writeSettings = (
  t: { teardown: (function_: () => void) => void },
  values: Record<string, unknown>
): string => {
  const file = path.join(temporaryFolder('tpiano-rate-', t), 'settings.json')
  fs.writeFileSync(file, JSON.stringify(values))
  return file
}

const library = new SampleLibrary(assets)

const noteOf = (sound: SoundName, midi: number, rate: number) =>
  soundNote(sound, midi, rate, { samples: library })!

test('tPiano plays at 44.1 kHz unless told otherwise', (t) => {
  t.is(DEFAULT_SAMPLE_RATE, 44_100)
  t.is(DEFAULT_OPTIONS.sampleRate, 44_100)
  t.deepEqual(SAMPLE_RATES, [22_050, 44_100, 48_000])
})

for (const sound of [
  'piano',
  'grand-piano',
  'electric-piano',
  'organ',
  'pad',
] as const) {
  test(`the ${sound} sounds the same at every rate: as loud, as long, with the same attack`, (t) => {
    for (const midi of [36, 60, 84, 96]) {
      const low = noteOf(sound, midi, 22_050)
      for (const rate of [44_100, 48_000]) {
        const high = noteOf(sound, midi, rate)
        const label = `${midi} at ${rate}`
        // As long, to within a sample at 22,050 Hz.
        t.true(
          Math.abs(low.samples.length / 22_050 - high.samples.length / rate) <
            1 / 22_050 + 1 / rate,
          label
        )
        // Repeating from the same moment, for the sounds that hold.
        t.true(
          Math.abs(
            (low.loopFrom ?? -1) / 22_050 - (high.loopFrom ?? -1) / rate
          ) < 0.0001,
          label
        )

        // As loud at its peak, and as loud over time: 50 ms at a time, and
        // 5 ms at a time through the attack.
        t.true(
          Math.abs(peakOf(low.samples) - peakOf(high.samples)) < 0.005,
          label
        )
        const worst = worstDecibels(
          envelope(low.samples, 22_050).slice(0, 60),
          envelope(high.samples, rate).slice(0, 60)
        )
        // The electric piano's tine rings on higher notes at higher rates,
        // which 22,050 Hz has no room for: a little louder there.
        t.true(worst < 1, `${label}: ${worst} dB`)
        const attack = worstDecibels(
          envelope(low.samples, 22_050, 0.005).slice(0, 10),
          envelope(high.samples, rate, 0.005).slice(0, 10)
        )
        t.true(attack < 1.5, `${label} attack: ${attack} dB`)
        // The attack takes as long: the note's loudness first reaches half
        // its most in the same 2 ms, give or take one.
        const rise = (samples: Float32Array, at: number) => {
          const levels = envelope(samples, at, 0.002).slice(0, 1000)
          const most = Math.max(...levels)
          return levels.findIndex((level) => level >= most / 2)
        }

        t.true(
          Math.abs(rise(low.samples, 22_050) - rise(high.samples, rate)) <= 1,
          label
        )
      }
    }
  })
}

test('at 44.1 kHz the highs are made, not converted from 22,050 Hz', (t) => {
  // The electric piano's tine on C6, at 14 times the note: above what
  // 22,050 Hz can hold.
  const tine = 14 * 440 * 2 ** ((84 - 69) / 12)
  const electric = noteOf('electric-piano', 84, 44_100).samples
  const start = electric.subarray(0, Math.round(0.03 * 44_100))
  t.true(strength(start, tine, 44_100) > 0.01)
  // The piano's top notes gain the overtones 22,050 Hz cuts off.
  const top = pianoNote(108, 'full', 44_100)!.subarray(0, 4410)
  const third = 3 * 4186 * Math.sqrt(1 + 0.0009 * 9)
  t.true(strength(top, third, 44_100) > 0.002)
  // Converting the 22,050 Hz note up would have nothing there.
  t.true(
    strength(pianoNote(108)!.subarray(0, 2205), 9000, 22_050) <
      strength(top, third, 44_100)
  )
})

test('the piano made at 22,050 Hz is the one the WAV files hold', (t) => {
  t.deepEqual(pianoNote(60, 'full', PIANO_RATE), pianoNote(60))
  const file = decodeWav(fs.readFileSync(path.join(assets, 'C4.wav')))
  t.is(file.sampleRate, PIANO_RATE)
})

test('at 44.1 kHz the sample library rings out the built-in notes, made at that rate', (t) => {
  const own = new SampleLibrary(assets)
  const at22 = own.sound(60, 22_050)!
  const at44 = own.sound(60, 44_100)!
  // Each rate is kept apart, and both are the rung-out note.
  t.not(at22, at44)
  t.is(own.sound(60, 44_100), at44)
  t.is(at22.length, pianoNote(60)!.length)
  t.deepEqual(at44, pianoNote(60, 'full', 44_100))
  t.deepEqual(BUILT_IN_PIANO.sound(60, 44_100), at44)
})

test('at 44.1 kHz a sample that is not the built-in note is converted as it is', (t) => {
  const bytes = fs.readFileSync(path.join(assets, 'C4.wav'))
  const changed = Uint8Array.from(bytes)
  const view = new DataView(changed.buffer)
  for (let at = 44; at + 1 < changed.length; at += 2) {
    view.setInt16(at, -view.getInt16(at, true), true)
  }

  const own = new SampleLibrary(assets, () => changed)
  const sound = own.sound(60, 44_100)!
  t.is(sound.length, Math.round(pianoNote(60, 'file')!.length * 2))
})

test('the sampleRate setting takes 22050, 44100 or 48000, and says so', (t) => {
  for (const rate of SAMPLE_RATES) {
    t.is(optionProblem('sampleRate', rate), undefined)
  }

  for (const rate of [44_000, 96_000, 0, -1, 44_100.5, NaN]) {
    t.is(
      optionProblem('sampleRate', rate),
      '--sample-rate must be one of: 22050, 44100, 48000 (Hz)'
    )
  }
})

test('the sampleRate setting is read from the settings file, and a flag wins', (t) => {
  const file = writeSettings(t, { sampleRate: 22_050 })
  t.is(resolveOptions({ flags: {}, file }).options.sampleRate, 22_050)
  t.is(
    resolveOptions({ flags: { sampleRate: 48_000 }, file }).options.sampleRate,
    48_000
  )
  const unset = writeSettings(t, {})
  t.is(resolveOptions({ flags: {}, file: unset }).options.sampleRate, 44_100)
})

test('a sampleRate the file gets wrong is skipped, with a problem that says why', (t) => {
  const file = writeSettings(t, { sampleRate: 96_000, tempo: 100 })
  const { options, fileProblems } = resolveOptions({ flags: {}, file })
  t.is(options.sampleRate, 44_100)
  t.is(options.tempo, 100)
  t.is(fileProblems.length, 1)
  t.regex(fileProblems[0]!, /"sampleRate"/v)
  t.regex(fileProblems[0]!, /must be one of: 22050, 44100, 48000 \(Hz\)/v)
  const text = writeSettings(t, { sampleRate: '44100' })
  const typed = resolveOptions({ flags: {}, file: text })
  t.is(typed.options.sampleRate, 44_100)
  t.is(typed.fileProblems.length, 1)
})

test('a --sample-rate typed wrong stops tPiano with a problem', (t) => {
  const { flagProblems } = resolveOptions({
    flags: { sampleRate: 32_000 },
    file: writeSettings(t, {}),
  })
  t.deepEqual(flagProblems, [
    '--sample-rate must be one of: 22050, 44100, 48000 (Hz)',
  ])
})

const savedLoop = () => {
  const { loop, problem } = readLoop(fixture)
  if (!loop) {
    throw new Error(problem)
  }

  return loop
}

test('a saved loop plays its notes at the same moments at every rate', (t) => {
  const loop = savedLoop()
  const heard = (rate: number) => {
    const engine = new FakeEngine(rate)
    const looper = new Looper(engine, { beatsPerBar: loop.beatsPerBar })
    looper.open(loop)
    looper.play()
    engine.advance(Math.round(6 * rate), Math.round(0.005 * rate))
    return engine.notes.map(({ midi, on, off }) => ({
      midi,
      on: on / rate,
      off: off / rate,
    }))
  }

  const low = heard(22_050)
  t.true(low.length > 6)
  for (const rate of [44_100, 48_000]) {
    const high = heard(rate)
    t.is(high.length, low.length, String(rate))
    for (const [index, note] of low.entries()) {
      t.is(high[index]!.midi, note.midi)
      // Within a frame and a half at 22,050 Hz: each rate rounds to its
      // own frames.
      const close = 1.5 / 22_050
      t.true(Math.abs(high[index]!.on - note.on) <= close, String(rate))
      t.true(Math.abs(high[index]!.off - note.off) <= close, String(rate))
    }
  }
})

test('a saved loop exports as long and as loud at every rate', (t) => {
  const loop = savedLoop()
  const exported = {
    notes: loop.layers.flat(),
    loopTicks: loop.loopTicks,
    tempo: loop.tempo,
  }
  const render = (rate: number) =>
    renderLoop(exported, 'piano', BUILT_IN_PIANO, { sampleRate: rate })
  const low = render(22_050)
  for (const rate of [44_100, 48_000]) {
    const high = render(rate)
    const lowSeconds = low.length / 2 / 22_050
    const highSeconds = high.length / 2 / rate
    t.true(Math.abs(lowSeconds - highSeconds) < 0.002, `${rate}`)
    const worst = worstDecibels(
      envelope(low, 22_050, 0.05, 2),
      envelope(high, rate, 0.05, 2)
    )
    t.true(worst < 1, `${rate}: ${worst} dB`)
    // Limited, never clipped.
    t.true(peakOf(high) <= 0.9, `${rate}`)
  }

  const wav = decodeWav(
    loopToWav(exported, 'piano', BUILT_IN_PIANO, { sampleRate: 48_000 })
  )
  t.is(wav.sampleRate, 48_000)
  t.is(
    decodeWav(loopToWav(exported, 'piano', BUILT_IN_PIANO)).sampleRate,
    44_100
  )
})

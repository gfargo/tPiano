import test from 'ava'
import {
  isSound,
  RINGS_OUT,
  SOUND_PROGRAMS,
  SOUNDS,
  synthNote,
  type SynthSound,
} from '../audio/sounds.js'
import { biggestJump } from './helpers.js'

const RATE = 22_050
const SYNTHS: readonly SynthSound[] = ['electric-piano', 'organ', 'pad']

/**
How strongly `samples` hold a sine at `frequency` (Goertzel).
*/
const strength = (samples: Float32Array, frequency: number): number => {
  const coefficient = 2 * Math.cos((2 * Math.PI * frequency) / RATE)
  let previous = 0
  let before = 0
  for (const sample of samples) {
    const next = sample + coefficient * previous - before
    before = previous
    previous = next
  }

  return Math.sqrt(
    previous * previous + before * before - coefficient * previous * before
  )
}

/**
The loudest sample in `samples`.
*/
const peak = (samples: Float32Array): number => {
  let loudest = 0
  for (const value of samples) {
    loudest = Math.max(loudest, Math.abs(value))
  }

  return loudest
}

const frequencyOf = (midi: number) => 440 * 2 ** ((midi - 69) / 12)

test('the piano comes first, then the other sounds', (t) => {
  t.deepEqual(SOUNDS, ['piano', 'electric-piano', 'organ', 'pad', 'sampled'])
  t.true(isSound('organ'))
  t.false(isSound('harpsichord'))
  t.is(SOUND_PROGRAMS.piano, 0)
})

for (const sound of SYNTHS) {
  test(`${sound}: every key from A0 to C8 has a note, and nothing past them`, (t) => {
    for (let midi = 21; midi <= 108; midi++) {
      const note = synthNote(sound, midi, RATE)
      t.truthy(note, `${midi}`)
      t.true(note!.samples.every((value) => Number.isFinite(value)))
      t.true(peak(note!.samples) <= 0.5)
    }

    t.is(synthNote(sound, 20, RATE), undefined)
    t.is(synthNote(sound, 109, RATE), undefined)
  })

  test(`${sound}: a note sounds at its pitch`, (t) => {
    for (const midi of [36, 60, 84]) {
      const { samples, loopFrom: from = 0 } = synthNote(sound, midi, RATE)!
      const part = samples.subarray(from, from + RATE / 2)
      const note = strength(part, frequencyOf(midi))
      t.true(note > strength(part, frequencyOf(midi + 1)) * 3, `${midi}`)
      t.true(note > strength(part, frequencyOf(midi - 1)) * 3, `${midi}`)
    }
  })
}

test('a note is rendered once and kept', (t) => {
  t.is(synthNote('pad', 60, RATE), synthNote('pad', 60, RATE))
})

test('the electric piano dies away on its own, without a click', (t) => {
  t.true(RINGS_OUT['electric-piano'])
  const { samples, loopFrom } = synthNote('electric-piano', 48, RATE)!
  t.is(loopFrom, undefined)
  t.is(Math.abs(samples.at(-1)!), 0)
  const tail = samples.subarray(-RATE / 2)
  t.true(peak(tail) < 0.005)
})

for (const sound of ['organ', 'pad'] as const) {
  test(`the ${sound} holds, and its repeat has no seam`, (t) => {
    t.false(RINGS_OUT[sound])
    for (const midi of [21, 45, 60, 77, 108]) {
      const { samples, loopFrom } = synthNote(sound, midi, RATE)!
      t.true(loopFrom !== undefined && loopFrom > 0)
      const repeat = samples.subarray(loopFrom)
      // The end runs into the start of the repeat as smoothly as the sound
      // runs anywhere else.
      const seam = Math.abs(repeat[0]! - repeat.at(-1)!)
      t.true(seam <= biggestJump(repeat) * 1.01, `${midi}: ${seam}`)
      // And it is still sounding there, not faded out.
      t.true(peak(repeat) > 0.1, `${midi}`)
    }
  })
}

test('the pad swells in and the organ starts at once', (t) => {
  const level = (samples: Float32Array, from: number, to: number) =>
    peak(samples.subarray(from, to))
  const pad = synthNote('pad', 60, RATE)!.samples
  t.true(level(pad, 0, RATE / 20) < level(pad, RATE / 2, RATE) / 4)
  const organ = synthNote('organ', 60, RATE)!.samples
  t.true(level(organ, RATE / 50, RATE / 20) > 0.2)
})

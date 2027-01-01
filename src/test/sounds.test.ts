import { setImmediate } from 'node:timers/promises'
import test from 'ava'
import { peakOf } from '@gfargo/tsoundkit/testing'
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
const SYNTHS = SOUNDS.filter(
  (sound): sound is SynthSound => sound !== 'piano' && sound !== 'sampled'
)
const PIANOS: ReadonlySet<SynthSound> = new Set([
  'grand-piano',
  'felt-piano',
  'honky-tonk',
])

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

const frequencyOf = (midi: number) => 440 * 2 ** ((midi - 69) / 12)

test('the piano comes first, then the other sounds', (t) => {
  t.is(SOUNDS[0], 'piano')
  t.is(SOUNDS.at(-1), 'sampled')
  t.true(isSound('organ'))
  t.false(isSound('kazoo'))
  t.is(SOUND_PROGRAMS.piano, 0)
})

for (const sound of SYNTHS) {
  test(`${sound}: the keys from A0 to C8 have a note, and none past them`, async (t) => {
    // Lets the sounds before this one be reported, so AVA sees progress.
    await setImmediate()
    // Every third key, both ends among them and their neighbours: making all 88 of every sound takes too long.
    const keys = Array.from({ length: 30 }, (_, index) => 21 + index * 3)
    for (const midi of new Set([...keys, 22, 107])) {
      const note = synthNote(sound, midi, RATE)
      t.truthy(note, `${midi}`)
      t.true(note!.samples.every((value) => Number.isFinite(value)))
      t.true(peakOf(note!.samples) <= (PIANOS.has(sound) ? 0.601 : 0.501))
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

test('the grand piano has the overtones of a string, and a tail that rings on', (t) => {
  t.true(RINGS_OUT['grand-piano'])
  const { samples } = synthNote('grand-piano', 48, RATE)!
  const start = samples.subarray(0, RATE / 4)
  const base = frequencyOf(48)
  // Its tenth overtone is there, a little sharp of ten times the note.
  t.true(strength(start, base * 10.08) > strength(start, base) * 0.02)
  // Each second is quieter than the one before, and the third still sounds.
  const second = (at: number) =>
    peakOf(samples.subarray(at * RATE, (at + 1) * RATE))
  t.true(second(0) > second(1) && second(1) > second(2))
  t.true(second(2) > 0.02)
  t.true(Math.abs(samples.at(-1)!) < 1e-6)
})

const RINGING = SYNTHS.filter((sound) => RINGS_OUT[sound])

for (const sound of RINGING) {
  test(`${sound}: a note starts at once, dies away and ends in silence`, (t) => {
    for (const midi of [28, 60, 96]) {
      const { samples, loopFrom } = synthNote(sound, midi, RATE)!
      t.is(loopFrom, undefined)
      const start = peakOf(samples.subarray(0, RATE / 20))
      t.true(start > 0.2, `${midi}: ${start}`)
      t.true(peakOf(samples.subarray(-RATE / 10)) < start / 20, `${midi}`)
      t.true(Math.abs(samples.at(-1)!) < 1e-6)
    }
  })
}

test('the felt piano is darker than the grand, and the honky-tonk beats', (t) => {
  const overtones = (sound: SynthSound) => {
    const start = synthNote(sound, 48, RATE)!.samples.subarray(0, RATE / 4)
    const base = frequencyOf(48)
    return strength(start, base * 8) / strength(start, base)
  }

  t.true(overtones('felt-piano') < overtones('grand-piano') / 2)
  t.true(overtones('honky-tonk') > overtones('felt-piano') * 2)
  // Strings out of tune with each other swell again after they have fallen.
  const levels = (sound: SynthSound) => {
    const { samples } = synthNote(sound, 72, RATE)!
    return Array.from({ length: 40 }, (_, index) =>
      peakOf(samples.subarray((index * RATE) / 20, ((index + 1) * RATE) / 20))
    )
  }

  const rises = (sound: SynthSound) => {
    const all = levels(sound)
    return Math.max(...all.slice(1).map((level, index) => level / all[index]!))
  }

  t.true(rises('honky-tonk') > rises('grand-piano'))
})

test('a note is rendered once and kept', (t) => {
  t.is(synthNote('pad', 60, RATE), synthNote('pad', 60, RATE))
})

test('the electric piano dies away on its own, without a click', (t) => {
  t.true(RINGS_OUT['electric-piano'])
  const { samples, loopFrom } = synthNote('electric-piano', 48, RATE)!
  t.is(loopFrom, undefined)
  t.is(Math.abs(samples.at(-1)!), 0)
  const tail = samples.subarray(-RATE / 2)
  t.true(peakOf(tail) < 0.005)
})

for (const sound of ['organ', 'strings', 'pad'] as const) {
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
      t.true(peakOf(repeat) > 0.1, `${midi}`)
    }
  })
}

test('the pad swells in and the organ starts at once', (t) => {
  const level = (samples: Float32Array, from: number, to: number) =>
    peakOf(samples.subarray(from, to))
  const pad = synthNote('pad', 60, RATE)!.samples
  t.true(level(pad, 0, RATE / 20) < level(pad, RATE / 2, RATE) / 4)
  const organ = synthNote('organ', 60, RATE)!.samples
  t.true(level(organ, RATE / 50, RATE / 20) > 0.2)
})

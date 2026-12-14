import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'ava'
import {
  ACCENT_VELOCITY,
  frequency,
  HIGHEST_MIDI,
  isAccent,
  isBlackKey,
  keyForMidi,
  LOWEST_MIDI,
  midiFor,
  midiForKey,
  noteLabel,
  PLAIN_VELOCITY,
  sampleFileName,
  velocityFor,
} from '../notes.js'

const soundsDirectory = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../assets/piano-sounds'
)

test('maps note names to MIDI numbers', (t) => {
  t.is(midiFor('A', 4), 69)
  t.is(midiFor('C', 4), 60)
  t.is(midiFor('A', 0), LOWEST_MIDI)
  t.is(midiFor('C', 8), HIGHEST_MIDI)
})

test('tunes A4 to 440 Hz', (t) => {
  t.is(frequency(69), 440)
  t.is(Math.round(frequency(60) * 100) / 100, 261.63)
})

test('labels notes and sample files', (t) => {
  t.is(noteLabel(61), 'C#4')
  t.is(sampleFileName(61), 'Csharp4.wav')
  t.true(isBlackKey(61))
  t.false(isBlackKey(64))
})

test('maps computer keys to notes relative to the octave', (t) => {
  t.is(midiForKey('a', 4), 60)
  t.is(midiForKey('w', 4), 61)
  t.is(midiForKey('k', 4), 72)
  t.is(midiForKey("'", 3), 65)
  t.is(midiForKey('q', 4), undefined)
  t.is(keyForMidi(62, 4), 's')
  t.is(keyForMidi(59, 4), undefined)
})

test('ships a sound file for every key of the piano', (t) => {
  for (let midi = LOWEST_MIDI; midi <= HIGHEST_MIDI; midi++) {
    const file = sampleFileName(midi)
    t.true(fs.existsSync(path.join(soundsDirectory, file)), file)
  }
})

test('Shift strikes harder than a plain key, which leaves room above it', (t) => {
  t.is(velocityFor(false), PLAIN_VELOCITY)
  t.is(velocityFor(true), ACCENT_VELOCITY)
  // Below the one level every note used to play at, and above it.
  t.true(PLAIN_VELOCITY < 96)
  t.true(ACCENT_VELOCITY > 96 && ACCENT_VELOCITY <= 127)
  t.false(isAccent(PLAIN_VELOCITY))
  t.true(isAccent(ACCENT_VELOCITY))
})

test('the strikes can be set, and accents count from the plain one', (t) => {
  const velocities = { velocity: 64, accentVelocity: 100 }
  t.is(velocityFor(false, velocities), 64)
  t.is(velocityFor(true, velocities), 100)
  t.true(isAccent(100, 64))
  t.false(isAccent(64, 64))
  t.false(isAccent(100, 110))
})

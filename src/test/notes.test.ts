import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'ava'
import {
  frequency,
  HIGHEST_MIDI,
  isBlackKey,
  keyForMidi,
  LOWEST_MIDI,
  midiFor,
  midiForKey,
  noteLabel,
  sampleFileName,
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

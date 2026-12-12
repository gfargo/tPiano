import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'ava'
import { decodeWav } from '@gfargo/tsoundkit/wav'
import {
  HIGHEST_NOTE,
  LOWEST_NOTE,
  PIANO_RATE,
  pianoNote,
} from '../audio/piano.js'
import { SampleLibrary } from '../audio/samples.js'
import { sampleFileName } from '../notes.js'

const assets = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  'assets',
  'piano-sounds'
)

const peakOf = (samples: Float32Array): number => {
  let peak = 0
  for (const value of samples) {
    peak = Math.max(peak, Math.abs(value))
  }

  return peak
}

test('every note matches its WAV file to within one 16-bit step', (t) => {
  for (let midi = LOWEST_NOTE; midi <= HIGHEST_NOTE; midi++) {
    const bytes = fs.readFileSync(path.join(assets, sampleFileName(midi)))
    const file = decodeWav(bytes).data
    const made = pianoNote(midi, 'file')!
    t.is(made.length, file.length)
    let worst = 0
    for (const [index, value] of file.entries()) {
      worst = Math.max(worst, Math.abs(value - made[index]!))
    }

    t.true(worst * 32_768 < 2, `${midi}: ${worst * 32_768}`)
  }
})

test('a held note rings until it has died away, not until its file ends', (t) => {
  for (const midi of [21, 48, 60, 72, 96, 108]) {
    const file = pianoNote(midi, 'file')!
    const full = pianoNote(midi)!
    t.true(full.length > file.length, String(midi))
    // Where the file stops, the note is still well above the noise...
    const atFileEnd = peakOf(
      full.subarray(file.length - 2205, file.length - 882)
    )
    t.true(atFileEnd > 0.01, `${midi}: ${atFileEnd}`)
    // ...and the full note has faded to 55 to 60 dB down before its end.
    const tail = peakOf(full.subarray(-Math.round(0.1 * PIANO_RATE)))
    t.true(tail < peakOf(full) * 0.002, `${midi}: ${tail}`)
  }
})

test('the sample library rings out the built-in notes', (t) => {
  const library = new SampleLibrary(assets)
  const a0 = library.sound(21, PIANO_RATE)!
  t.true(a0.length > 10 * PIANO_RATE)
})

test('a sample that is not the built-in note is played as it is', (t) => {
  const own = fs.readFileSync(path.join(assets, sampleFileName(60)))
  // Same length, different sound: flip every sample's sign.
  const changed = Uint8Array.from(own)
  const view = new DataView(changed.buffer)
  for (let at = 44; at + 1 < changed.length; at += 2) {
    view.setInt16(at, -view.getInt16(at, true), true)
  }

  const library = new SampleLibrary(assets, () => changed)
  const sound = library.sound(60, PIANO_RATE)!
  t.is(sound.length, pianoNote(60, 'file')!.length)
})

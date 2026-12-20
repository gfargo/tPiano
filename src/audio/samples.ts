import fs from 'node:fs'
import path from 'node:path'
import { decodeWav, resample } from '@gfargo/tsoundkit/wav'
import { sampleFileName } from '../notes.js'
import { PIANO_RATE, pianoNote } from './piano.js'

/**
How far a file may stray from the built-in piano and still count as one of
its notes: the files are 16-bit, so about one step, with room to spare.
*/
const MATCH_TOLERANCE = 4 / 32_768

/**
The built-in note rung out to the end and made at `sampleRate`, if `file`
(at `fileRate`) is that note as the generator wrote it (cut short with a
fade). Anything else, such as a sample someone put in its place, is played
as it is.

At another rate than the file's, the note is made afresh at that rate, so
its top end is real rather than the file's, converted.
*/
const rungOut = (
  midi: number,
  file: Float32Array,
  fileRate: number,
  sampleRate: number
) => {
  if (fileRate !== PIANO_RATE) {
    return undefined
  }

  // At the file's own rate the long note is the one to play, so compare
  // with it; at another, the file's length is enough to compare with.
  const same = sampleRate === PIANO_RATE
  const made = pianoNote(midi, same ? 'full' : 'file')
  if (!made || made.length < file.length) {
    return undefined
  }

  // The last 40 ms of the file is its fade, which the long note doesn't have.
  const compare = file.length - Math.round(0.04 * PIANO_RATE)
  for (let index = 0; index < compare; index++) {
    if (Math.abs(made[index]! - file[index]!) > MATCH_TOLERANCE) {
      return undefined
    }
  }

  return same ? made : pianoNote(midi, 'full', sampleRate)
}

/**
The piano's sound files: one WAV per key, read and decoded the first time
each key is played, then kept in memory. A file that is the built-in piano's
note is swapped for the same note rung out to the end, so a held note fades
away instead of stopping when the file does. Each note is kept for each rate
it is asked for at.
*/
export class SampleLibrary {
  private readonly decoded = new Map<string, Float32Array | undefined>()

  constructor(
    readonly directory: string,
    private readonly readFile: (file: string) => Uint8Array = (file) =>
      fs.readFileSync(file)
  ) {}

  /**
  Where the WAV file for a note lives, for players that take a file.
  */
  file(midi: number): string {
    return path.join(this.directory, sampleFileName(midi))
  }

  /**
  Whether the note has been read at `sampleRate` and kept.
  */
  has(midi: number, sampleRate: number): boolean {
    return this.decoded.has(`${midi} ${sampleRate}`)
  }

  /**
  Keep a note read elsewhere, as on a worker thread, unless one is kept
  already.
  */
  keep(
    midi: number,
    sampleRate: number,
    sound: Float32Array | undefined
  ): void {
    const key = `${midi} ${sampleRate}`
    if (!this.decoded.has(key)) {
      this.decoded.set(key, sound)
    }
  }

  /**
  The note as mono audio at `sampleRate`, or undefined if its file is
  missing or can't be read.
  */
  sound(midi: number, sampleRate: number): Float32Array | undefined {
    const key = `${midi} ${sampleRate}`
    if (this.decoded.has(key)) {
      return this.decoded.get(key)
    }

    let sound: Float32Array | undefined
    try {
      const wav = decodeWav(this.readFile(this.file(midi)))
      sound =
        rungOut(midi, wav.data, wav.sampleRate, sampleRate) ??
        (wav.sampleRate === sampleRate
          ? wav.data
          : resample(wav.data, wav.sampleRate, sampleRate))
    } catch {
      sound = undefined
    }

    this.decoded.set(key, sound)
    return sound
  }
}

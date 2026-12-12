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
The built-in note rung out to the end, if `file` is that note as the
generator wrote it (cut short with a fade). Anything else, such as a sample
someone put in its place, is played as it is.
*/
const rungOut = (midi: number, file: Float32Array, rate: number) => {
  if (rate !== PIANO_RATE) {
    return undefined
  }

  const full = pianoNote(midi)
  if (!full || full.length < file.length) {
    return undefined
  }

  // The last 40 ms of the file is its fade, which the long note doesn't have.
  const compare = file.length - Math.round(0.04 * PIANO_RATE)
  for (let index = 0; index < compare; index++) {
    if (Math.abs(full[index]! - file[index]!) > MATCH_TOLERANCE) {
      return undefined
    }
  }

  return full
}

/**
The piano's sound files: one WAV per key, read and decoded the first time
each key is played, then kept in memory. A file that is the built-in piano's
note is swapped for the same note rung out to the end, so a held note fades
away instead of stopping when the file does.
*/
export class SampleLibrary {
  private readonly decoded = new Map<number, Float32Array | undefined>()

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
  The note as mono audio at `sampleRate`, or undefined if its file is
  missing or can't be read.
  */
  sound(midi: number, sampleRate: number): Float32Array | undefined {
    if (this.decoded.has(midi)) {
      return this.decoded.get(midi)
    }

    let sound: Float32Array | undefined
    try {
      const wav = decodeWav(this.readFile(this.file(midi)))
      sound =
        (wav.sampleRate === sampleRate
          ? rungOut(midi, wav.data, sampleRate)
          : undefined) ?? resample(wav.data, wav.sampleRate, sampleRate)
    } catch {
      sound = undefined
    }

    this.decoded.set(midi, sound)
    return sound
  }
}

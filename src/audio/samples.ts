import fs from 'node:fs'
import path from 'node:path'
import { decodeWav, resample } from '@gfargo/tsoundkit/wav'
import { sampleFileName } from '../notes.js'

/**
The piano's sound files: one WAV per key, read and decoded the first time
each key is played, then kept in memory.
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
      sound = resample(wav.data, wav.sampleRate, sampleRate)
    } catch {
      sound = undefined
    }

    this.decoded.set(midi, sound)
    return sound
  }
}

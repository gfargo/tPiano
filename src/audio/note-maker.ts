import os from 'node:os'
import {
  createWorkerPool,
  type WorkerPool,
  type WorkerPoolOptions,
} from '@gfargo/tsoundkit/worker-pool'
import { noteJobs, type jobs, type MadeSound } from './note-jobs.js'
import type { SampleLibrary } from './samples.js'
import { hasSynthNote, keepSynthNote, type SoundName } from './sounds.js'

/**
A note to make on a thread: a key on the piano or one of the synths.
*/
export type NoteToMake = { sound: MadeSound; midi: number }

export const isMadeSound = (sound: SoundName): sound is MadeSound =>
  sound !== 'sampled'

/**
How many notes are made at once: enough threads that a chord's worth is
ready in a few tens of milliseconds, leaving a core for the app itself.
*/
export const noteThreads = (): number =>
  Math.max(1, Math.min(4, os.availableParallelism() - 1))

export type NoteMakerOptions = {
  samples: Pick<SampleLibrary, 'directory' | 'has' | 'keep'>
  sampleRate: number
  /**
  For tests: the pool's options, such as `inline` or `startThread`.
  */
  pool?: WorkerPoolOptions
}

/**
Makes the piano's and the synths' notes on worker threads, several at once,
and keeps each where the piano finds it when the key is played. Making a
note takes about 10 ms at 44.1 kHz, so a chord made on the main thread
when it is struck would come in after the lead; made here, it is ready, and
the main thread is free to read keys and mix meanwhile.
*/
export class NoteMaker {
  readonly size: number
  private readonly samples: NoteMakerOptions['samples']
  private readonly sampleRate: number
  private readonly pool: WorkerPool<typeof jobs>
  /**
  Notes still to start, likeliest first.
  */
  private waiting: NoteToMake[] = []
  /**
  Notes being made now, by `keyOf`.
  */
  private readonly making = new Set<string>()
  private closed = false

  constructor({ samples, sampleRate, pool }: NoteMakerOptions) {
    this.samples = samples
    this.sampleRate = sampleRate
    this.size = pool?.size ?? noteThreads()
    this.pool = createWorkerPool({
      ...pool,
      modules: [noteJobs],
      size: this.size,
    })
  }

  /**
  Start the threads now, so the first notes don't wait for them.
  */
  warm(): void {
    this.pool.warm()
  }

  /**
  Whether `midi` on `sound` is made and kept.
  */
  isMade(sound: MadeSound, midi: number): boolean {
    return sound === 'piano'
      ? this.samples.has(midi, this.sampleRate)
      : hasSynthNote(sound, midi, this.sampleRate)
  }

  /**
  Whether no note is waiting or being made.
  */
  get idle(): boolean {
    return this.waiting.length === 0 && this.making.size === 0
  }

  /**
  Make `notes`, in order, leaving out those made or being made. They take
  the place of the notes still waiting; those being made are finished and
  kept.
  */
  make(notes: readonly NoteToMake[]): void {
    this.waiting = notes.filter(
      (note) =>
        !this.isMade(note.sound, note.midi) && !this.making.has(keyOf(note))
    )
    this.fill()
  }

  /**
  Stop making notes. Those being made are dropped.
  */
  close(): void {
    this.closed = true
    this.waiting = []
    void this.pool.close()
  }

  private fill(): void {
    while (!this.closed && this.making.size < this.size) {
      const note = this.waiting.shift()
      if (note === undefined) {
        return
      }

      if (this.isMade(note.sound, note.midi) || this.making.has(keyOf(note))) {
        continue
      }

      void this.start(note)
    }
  }

  private async start(note: NoteToMake): Promise<void> {
    const key = keyOf(note)
    this.making.add(key)
    const made = await this.pool.run('makeNote', {
      ...note,
      sampleRate: this.sampleRate,
      folder: this.samples.directory,
    })
    this.making.delete(key)
    // A note that couldn't be made here is made when it is played, as before.
    if (made.ok && !this.closed) {
      const { note: sound } = made.value
      if (note.sound === 'piano') {
        this.samples.keep(note.midi, this.sampleRate, sound?.samples)
      } else {
        keepSynthNote(note.sound, note.midi, this.sampleRate, sound)
      }
    }

    this.fill()
  }
}

const keyOf = (note: NoteToMake): string => `${note.sound} ${note.midi}`

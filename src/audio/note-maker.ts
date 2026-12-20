import os from 'node:os'
import {
  createWorkerPool,
  type WorkerPool,
  type WorkerPoolOptions,
} from '@gfargo/tsoundkit/worker-pool'
import type { SampledInstrument } from '@gfargo/tsoundkit/instrument'
import { noteJobs, type jobs, type MadeSound } from './note-jobs.js'
import { hasSampledNote, keepSampledNote, recipeOf } from './sampled-notes.js'
import type { SampleLibrary } from './samples.js'
import { hasSynthNote, keepSynthNote, type SoundName } from './sounds.js'

/**
A note to make on a thread: a key on the piano, one of the synths or a
sample set played `pitched`.
*/
export type NoteToMake =
  | { sound: MadeSound; midi: number }
  | { sound: 'sampled'; midi: number; instrument: SampledInstrument }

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
  Whether `note` is made and kept.
  */
  isMade(note: NoteToMake): boolean {
    if (note.sound === 'piano') {
      return this.samples.has(note.midi, this.sampleRate)
    }

    return note.sound === 'sampled'
      ? hasSampledNote(note.instrument, note.midi)
      : hasSynthNote(note.sound, note.midi, this.sampleRate)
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
      (note) => !this.isMade(note) && !this.making.has(keyOf(note))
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

      if (this.isMade(note) || this.making.has(keyOf(note))) {
        continue
      }

      void this.start(note)
    }
  }

  private async start(note: NoteToMake): Promise<void> {
    const key = keyOf(note)
    this.making.add(key)
    await (note.sound === 'sampled'
      ? this.startSampled(note)
      : this.startMade(note))
    this.making.delete(key)
    this.fill()
  }

  private async startMade(note: {
    sound: MadeSound
    midi: number
  }): Promise<void> {
    const made = await this.pool.run('makeNote', {
      ...note,
      sampleRate: this.sampleRate,
      folder: this.samples.directory,
    })
    // A note that couldn't be made here is made when it is played, as before.
    if (!made.ok || this.closed) {
      return
    }

    const { note: sound } = made.value
    if (note.sound === 'piano') {
      this.samples.keep(note.midi, this.sampleRate, sound?.samples)
    } else {
      keepSynthNote(note.sound, note.midi, this.sampleRate, sound)
    }
  }

  private async startSampled({
    instrument,
    midi,
  }: {
    instrument: SampledInstrument
    midi: number
  }): Promise<void> {
    const recipe = recipeOf(instrument)
    if (!recipe) {
      return
    }

    // The slices are in shared memory, so they are sent without a copy.
    const made = await this.pool.run('makeSampledNote', { ...recipe, midi })
    if (made.ok && !this.closed) {
      keepSampledNote(instrument, midi, made.value.note)
    }
  }
}

/**
A number for each instrument, so two sets' notes on the same key are told
apart.
*/
const instrumentIds = new WeakMap<SampledInstrument, number>()
let nextInstrumentId = 1

const keyOf = (note: NoteToMake): string => {
  if (note.sound !== 'sampled') {
    return `${note.sound} ${note.midi}`
  }

  let id = instrumentIds.get(note.instrument)
  if (id === undefined) {
    id = nextInstrumentId++
    instrumentIds.set(note.instrument, id)
  }

  return `sampled ${id} ${note.midi}`
}

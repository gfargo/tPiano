import {
  defineJobs,
  jobModule,
  withTransfer,
} from '@gfargo/tsoundkit/worker-pool'
import {
  SampledInstrument,
  type SampledNote,
} from '@gfargo/tsoundkit/instrument'
import type { InstrumentRecipe } from './sampled-notes.js'
import { SampleLibrary } from './samples.js'
import { renderSynthNote, type SoundNote, type SynthSound } from './sounds.js'

/**
A sound a worker thread can make notes of: the piano, from its folder, or
one of the synths.
*/
export type MadeSound = 'piano' | SynthSound

export type MakeNoteInput = {
  sound: MadeSound
  midi: number
  sampleRate: number
  /**
  Where the piano's sound files are.
  */
  folder: string
}

export type MakeSampledNoteInput = InstrumentRecipe & { midi: number }

/**
The jobs tPiano runs on a worker thread of its own. Nothing is kept on the
thread: each note's audio is moved back, and kept where it is played.
*/
export const jobs = defineJobs({
  /**
  One note of `sound` at `sampleRate`, as the piano would make it itself the
  first time it is played.
  */
  makeNote({ sound, midi, sampleRate, folder }: MakeNoteInput) {
    let note: SoundNote | undefined
    if (sound === 'piano') {
      // A library of its own, dropped with the job, so nothing is kept here.
      const samples = new SampleLibrary(folder).sound(midi, sampleRate)
      note = samples ? { samples } : undefined
    } else {
      note = renderSynthNote(sound, midi, sampleRate)
    }

    return withTransfer({ note })
  },

  /**
  One note of a sample set, as its instrument would make it the first time
  it is played: an instrument is made here from the same slices, and dropped
  with the job.
  */
  makeSampledNote({ slices, options, midi }: MakeSampledNoteInput) {
    const made = new SampledInstrument(slices, options).noteFor(midi)
    // A note played at a slice's own pitch is the slice itself, which is in
    // memory the threads share: send a copy of it, which can be moved.
    const note: SampledNote | undefined =
      made &&
      typeof SharedArrayBuffer === 'function' &&
      made.sound.buffer instanceof SharedArrayBuffer
        ? { ...made, sound: new Float32Array(made.sound) }
        : made
    return withTransfer({ note })
  },
})

export const noteJobs = jobModule(
  new URL('note-jobs.js', import.meta.url),
  jobs
)

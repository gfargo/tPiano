import {
  defineJobs,
  jobModule,
  withTransfer,
} from '@gfargo/tsoundkit/worker-pool'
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
})

export const noteJobs = jobModule(
  new URL('note-jobs.js', import.meta.url),
  jobs
)

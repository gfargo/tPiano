import fs from 'node:fs'
import path from 'node:path'
import { freeBase, savedText } from '@gfargo/tsoundkit/export-file'
import type { SampledInstrument } from '@gfargo/tsoundkit/instrument'
import {
  exportProgressText,
  exportWav,
  MAX_WAV_SECONDS,
  nothingSavedText,
  wavLengthProblem,
} from '@gfargo/tsoundkit/wav-export'
import { fileReason } from '@gfargo/tsoundkit/text'
import { CHANNELS } from './audio/mixer.js'
import { noteSoundOf, type SetLookup } from './audio/note-sound.js'
import { DEFAULT_SAMPLE_RATE } from './audio/output.js'
import type { SampleMode } from './audio/sample-sets.js'
import type { SoundName } from './audio/sounds.js'
import { loopSeconds, renderSlices, type PianoSamples } from './export.js'
import type { Looper } from './looper.js'
import { loopToMidi, writeNewFile } from './midi.js'
import { takeToMidi, type Take } from './take.js'

/**
Save one pass of the loop as a MIDI file at once, then as a WAV file,
rendered a second at a time so playing goes on meanwhile. Each note plays
on the sound it was played on, found among `sets` for a sample set; a note
without a sound of its own plays on `sound` (and `sampled`, the sample set
the sampled sound plays), as in the loop. The two share a name that no file in `directory` has yet. Says what it did
through `say`, for the MIDI and again for the WAV. Returns a promise that
settles once the WAV is written or has failed, or nothing when no WAV is
being written.
*/
export const saveLoop = (
  looper: Looper,
  {
    directory,
    sound,
    sampled,
    sets,
    release,
    sampleRate = DEFAULT_SAMPLE_RATE,
    samples,
    say,
  }: {
    directory: string
    sound: SoundName
    sampled?: {
      readonly name: string
      readonly mode: SampleMode
      readonly instrument: SampledInstrument
    }
    sets?: SetLookup
    release?: number
    /**
    The rate the WAV is rendered and written at.
    */
    sampleRate?: number
    samples: PianoSamples
    say: (text: string) => void
  }
): Promise<void> | undefined => {
  if (!looper.hasLoop) {
    say('Record a loop first, then 9 saves it as MIDI and WAV')
    return undefined
  }

  const loop = {
    notes: looper.notes(),
    loopTicks: looper.loopTicks,
    tempo: looper.tempo,
  }
  let base: string
  try {
    fs.mkdirSync(directory, { recursive: true })
    base = freeBase(directory, 'tpiano-loop', ['.mid', '.wav'])
    fs.writeFileSync(
      path.join(directory, `${base}.mid`),
      loopToMidi(loop.notes, loop.loopTicks, loop.tempo, {
        selected: noteSoundOf(sound, sampled),
        beatsPerBar: looper.beatsPerBar,
      }),
      { flag: 'wx' }
    )
  } catch (error) {
    say(`Couldn't save the loop: ${fileReason(error)}`)
    return undefined
  }

  if (wavLengthProblem(loopSeconds(loop)) !== undefined) {
    say(
      `Saved ${base}.mid but no WAV (the loop is over ${MAX_WAV_SECONDS / 60} minutes) in ${directory}`
    )
    return undefined
  }

  say(`Saved ${base}.mid, writing ${base}.wav`)
  return (async () => {
    try {
      let shown = ''
      await exportWav(
        path.join(directory, `${base}.wav`),
        renderSlices(loop, sound, samples, {
          sampled: sampled?.instrument,
          sets,
          release,
          sampleRate,
        }),
        {
          sampleRate,
          channels: CHANNELS,
          seconds: loopSeconds(loop),
          // The name was free when picked; one made since is never replaced.
          replace: false,
          onProgress(fraction) {
            const text = exportProgressText(`${base}.wav`, fraction)
            if (text === shown) {
              return
            }

            shown = text
            say(text)
          },
        }
      )
      say(savedText({ base, extensions: ['.mid', '.wav'], folder: directory }))
    } catch (error) {
      say(
        `Saved ${base}.mid. ${nothingSavedText(error, { file: `${base}.wav` })}`
      )
    }
  })()
}

/**
Save a take as a MIDI file next to the loop's, each sound on a channel set
to its General MIDI program; `program` is for notes that don't say which
sound they were played on. Returns what to tell the player, and whether the
take is done with: saved, or with nothing in it to save. A take that
couldn't be written is not, so it can be saved again; `problem` says why.
*/
export const saveTake = (
  take: Take,
  directory: string,
  tempo: number | undefined,
  program: number
): { done: boolean; message: string; short?: string; problem?: string } => {
  const notes = take.finish()
  if (notes.length === 0) {
    return {
      done: true,
      message: 'Nothing was played, so there was no take to save',
    }
  }

  try {
    const file = writeNewFile(
      directory,
      'tpiano-take',
      '.mid',
      takeToMidi(notes, tempo, program)
    )
    // A narrow line names the file and leaves out its folder.
    return {
      done: true,
      message: `Saved the take to ${file}`,
      short: `Saved the take as ${path.basename(file)}`,
    }
  } catch (error) {
    const problem = (error as Error).message
    return {
      done: false,
      message: `Couldn't save the take: ${problem}`,
      problem,
    }
  }
}

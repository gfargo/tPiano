import path from 'node:path'
import { exportTarget, writeExportFile } from '@gfargo/tsoundkit/export-file'
import type { SampledInstrument } from '@gfargo/tsoundkit/instrument'
import { wavLengthProblem } from '@gfargo/tsoundkit/wav-export'
import { fileReason } from '@gfargo/tsoundkit/text'
import {
  noteSoundOf,
  playedSound,
  soundsOf,
  soundsText,
  type NoteSound,
  type SetLookup,
} from './audio/note-sound.js'
import type { SampleMode } from './audio/sample-sets.js'
import type { SoundName } from './audio/sounds.js'
import {
  exportFormat,
  loopSeconds,
  loopToWav,
  type ExportFormat,
  type PianoSamples,
} from './export.js'
import { describeLoop, type KeptLoop } from './loop-file.js'
import { loopToMidi } from './midi.js'

export type ExportRequest = {
  /**
  The file named on the command line, if one was.
  */
  file?: string
  /**
  Write over a named file that's already there.
  */
  force?: boolean
  /**
  The loop kept from last time, or why it couldn't be read.
  */
  loop?: KeptLoop
  problem?: string
  /**
  The sound for notes without one of their own, from a loop kept before
  notes kept their sound: what the keys play, or --sound.
  */
  sound: SoundName
  /**
  The sample set the `sampled` sound plays.
  */
  sampled?: {
    readonly name: string
    readonly mode: SampleMode
    readonly instrument: SampledInstrument
  }
  /**
  The sample sets the loop's notes were played on, loaded. A note on a set
  that isn't here plays on the piano.
  */
  sets?: SetLookup
  /**
  Why some of the loop's notes play on the piano in place of the sample set
  they were played on, if they do.
  */
  setsMissing?: string
  /**
  Why the piano plays in place of the sample set that was asked for, if it
  does.
  */
  pianoInstead?: string
  /**
  How long notes take to die away in a WAV, in seconds, in place of the
  sound's own.
  */
  release?: number
  /**
  The rate a WAV is written at: the sampleRate setting. Default:
  `DEFAULT_SAMPLE_RATE`.
  */
  sampleRate?: number
  samples: PianoSamples
  /**
  Where a file is written when none is named: the export folder.
  */
  directory: string
  /**
  Where a named file's path starts from.
  */
  cwd: string
}

/**
The sets the loop's notes play: the one the keys play, then the loop's own.
*/
const withKeysSet =
  (
    sampled: ExportRequest['sampled'],
    loopSets: SetLookup | undefined
  ): SetLookup =>
  (set, mode) =>
    sampled?.name === set && sampled.mode === mode
      ? sampled.instrument
      : loopSets?.(set, mode)

/**
What to warn of before a WAV: a set the keys can't play matters only to notes
without a sound of their own, and then the sets the loop's notes can't play.
*/
const wavWarnings = (
  notes: ReadonlyArray<{ readonly sound?: NoteSound }>,
  pianoInstead: string | undefined,
  setsMissing: string | undefined
): string[] => [
  ...(pianoInstead !== undefined &&
  notes.some((note) => note.sound === undefined)
    ? [`${pianoInstead}, so the WAV is played on the piano`]
    : []),
  ...(setsMissing === undefined ? [] : [setsMissing]),
]

/**
What a WAV is played on: every sound its notes play, a sample set by its
name, and the piano in place of a set that can't be played.
*/
const playedOn = (
  notes: ReadonlyArray<{ readonly sound?: NoteSound }>,
  selected: NoteSound | undefined,
  sets: SetLookup
): string => {
  const heard = soundsOf(notes, selected).map((sound): NoteSound => {
    if (sound.name !== 'sampled') {
      return sound
    }

    return playedSound(sound, { name: 'piano' }, sets).missing === undefined
      ? sound
      : { name: 'piano' }
  })
  return soundsText(
    soundsOf(
      heard.map((sound) => ({ sound })),
      undefined
    )
  )
}

/**
`tpiano export [file]`: write the kept loop to a .wav or .mid file. Returns
whether it did, and what to print, and a warning to print first when a WAV
is played on the piano in place of a sample set.
*/
export const runExport = ({
  file: named,
  force = false,
  loop,
  problem,
  sound,
  sampled,
  sets: loopSets,
  setsMissing,
  pianoInstead,
  release,
  sampleRate,
  samples,
  directory,
  cwd,
}: ExportRequest): { ok: boolean; text: string; warning?: string } => {
  if (problem !== undefined) {
    return { ok: false, text: problem }
  }

  if (!loop) {
    return {
      ok: false,
      text: 'There is no loop to export yet. Record one in tPiano first: it is kept as you go.',
    }
  }

  // With no file named: tpiano-loop.wav in the export folder, made if it
  // isn't there, with -2 and so on when that's taken.
  const target = exportTarget({
    named,
    force,
    folder: directory,
    name: 'tpiano-loop',
    stamp: false,
    cwd,
  })
  if ('problem' in target) {
    return { ok: false, text: target.problem }
  }

  const { file } = target
  const format: ExportFormat | undefined = exportFormat(file)
  if (format === undefined) {
    return {
      ok: false,
      text: `Can't export to ${path.basename(file)}: tPiano writes .wav or .mid files`,
    }
  }

  const tooLong =
    format === 'wav' ? wavLengthProblem(loopSeconds(loop)) : undefined
  if (tooLong !== undefined) {
    return { ok: false, text: `${tooLong}. A .mid file has no limit` }
  }

  // Notes kept without a sound play on the one asked for now.
  const selected = noteSoundOf(sound, sampled)
  const sets = withKeysSet(sampled, loopSets)
  const exported = {
    // Kept notes all play from the first pass.
    notes: loop.layers.flat().map((note) => ({ ...note, cycle: 0 })),
    loopTicks: loop.loopTicks,
    tempo: loop.tempo,
  }
  const written = file
  try {
    const bytes =
      format === 'mid'
        ? loopToMidi(exported.notes, loop.loopTicks, loop.tempo, {
            selected,
            beatsPerBar: loop.beatsPerBar,
          })
        : loopToWav(exported, sound, samples, {
            sampled: sampled?.instrument,
            sets,
            release,
            sampleRate,
          })
    writeExportFile(target, bytes)
  } catch (error) {
    return {
      ok: false,
      text: `Couldn't write ${file}: ${fileReason(error)}`,
    }
  }

  if (format === 'mid') {
    return {
      ok: true,
      text: `Wrote the loop (${describeLoop(loop)}) to ${written}`,
    }
  }

  const warnings = wavWarnings(exported.notes, pianoInstead, setsMissing)
  return {
    ok: true,
    text: `Wrote the loop (${describeLoop(loop)}) on ${playedOn(exported.notes, selected, sets)} to ${written}`,
    ...(warnings.length > 0 && { warning: warnings.join('\n') }),
  }
}

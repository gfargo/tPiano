import fs from 'node:fs'
import path from 'node:path'
import { SOUND_LABELS, SOUND_PROGRAMS, type SoundName } from './audio/sounds.js'
import {
  exportFormat,
  loopToWav,
  wavLengthProblem,
  type PianoSamples,
} from './export.js'
import { describeLoop, type KeptLoop } from './loop-file.js'
import { loopToMidi, writeNewFile } from './midi.js'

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
  sound: SoundName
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
`tpiano export [file]`: write the kept loop to a .wav or .mid file. Returns
whether it did, and what to print.
*/
export const runExport = ({
  file: named,
  force = false,
  loop,
  problem,
  sound,
  samples,
  directory,
  cwd,
}: ExportRequest): { ok: boolean; text: string } => {
  if (problem !== undefined) {
    return { ok: false, text: problem }
  }

  if (!loop) {
    return {
      ok: false,
      text: 'There is no loop to export yet. Record one in tPiano first: it is kept as you go.',
    }
  }

  const file = named === undefined ? undefined : path.resolve(cwd, named)
  const format = file === undefined ? 'wav' : exportFormat(file)
  if (format === undefined) {
    return {
      ok: false,
      text: `Can't export to ${path.basename(file!)}: tPiano writes .wav or .mid files`,
    }
  }

  if (file !== undefined && !force && fs.existsSync(file)) {
    return {
      ok: false,
      text: `${file} already exists. Add --force to replace it`,
    }
  }

  const tooLong = format === 'wav' ? wavLengthProblem(loop) : undefined
  if (tooLong !== undefined) {
    return { ok: false, text: `${tooLong}. A .mid file has no limit` }
  }

  const exported = {
    // Kept notes all play from the first pass.
    notes: loop.layers.flat().map((note) => ({ ...note, cycle: 0 })),
    loopTicks: loop.loopTicks,
    tempo: loop.tempo,
  }
  let written: string
  try {
    const bytes =
      format === 'mid'
        ? loopToMidi(
            exported.notes,
            loop.loopTicks,
            loop.tempo,
            SOUND_PROGRAMS[sound]
          )
        : loopToWav(exported, sound, samples)
    if (file === undefined) {
      written = writeNewFile(directory, 'tpiano-loop', '.wav', bytes)
    } else {
      fs.writeFileSync(file, bytes, { flag: force ? 'w' : 'wx' })
      written = file
    }
  } catch (error) {
    return {
      ok: false,
      text: `Couldn't write ${file ?? directory}: ${(error as Error).message}`,
    }
  }

  const played = format === 'wav' ? ` on the ${SOUND_LABELS[sound]}` : ''
  return {
    ok: true,
    text: `Wrote the loop (${describeLoop(loop)})${played} to ${written}`,
  }
}

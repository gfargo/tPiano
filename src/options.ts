import path from 'node:path'
import { commandProblem } from '@gfargo/tsoundkit/players'
import { parseQuantize, quantizeProblem } from '@gfargo/tsoundkit/quantize'
import {
  loadSettings,
  mergeOptions,
  settingsPath,
  SHARED_SETTINGS,
  type SettingValues,
  updateSettings,
} from '@gfargo/tsoundkit/settings'
import { DEFAULT_UNDO_STEPS, undoBudgetProblem } from '@gfargo/tsoundkit/undo'
import type { SampleMode } from './audio/sample-sets.js'
import type { SoundName } from './audio/sounds.js'
import {
  rollProblem,
  secondsProblem,
  sliceModeProblem,
  slicesProblem,
  soundProblem,
  wholeNumberProblem,
} from './flags.js'
import { MAX_TEMPO, MIN_TEMPO, type Quantize } from './looper.js'
import {
  ACCENT_VELOCITY,
  MAX_OCTAVE,
  MIN_OCTAVE,
  PLAIN_VELOCITY,
} from './notes.js'
import type { RollSetting } from './roll-layout.js'

/**
The name tPiano's settings folder goes by.
*/
export const APP = 'tpiano'

/**
Most output latency, in seconds, that --latency and the settings file take.
*/
export const MAX_LATENCY = 2

/**
Most release, in seconds, that the settings file takes.
*/
export const MAX_RELEASE = 10

/**
What tPiano reads from its settings file: the sound settings every app
shares, and the options that start the piano and the loop.
*/
export const SETTINGS = {
  ...SHARED_SETTINGS,
  octave: 'number',
  octaves: 'number',
  tempo: 'number',
  quantize: 'string',
  click: 'boolean',
  undo: 'number',
  roll: 'string',
  sound: 'string',
  slices: 'string',
  sliceMode: 'string',
  mute: 'boolean',
  velocity: 'number',
  accentVelocity: 'number',
  exportFolder: 'string',
  release: 'number',
} as const

export type Settings = SettingValues<typeof SETTINGS>

export type Options = {
  octave: number
  octaves: number
  tempo: number
  quantize: Quantize
  click: boolean
  undo: number
  /**
  Where the piano roll goes.
  */
  roll: RollSetting
  /**
  What the keys play: the piano, or another sound.
  */
  sound: SoundName
  /**
  The sample set the `sampled` sound plays, by its folder name in the
  slices folder, and how the keys play it.
  */
  slices?: string
  sliceMode: SampleMode
  /**
  Start with sound off.
  */
  mute: boolean
  /**
  How hard a plain key strikes, and one held with Shift, as MIDI velocity.
  */
  velocity: number
  accentVelocity: number
  /**
  Where takes and the loop's MIDI and WAV files are saved. Default: the
  folder tPiano was started in.
  */
  exportFolder?: string
  /**
  How long every sound's notes take to die away after their key comes up,
  in seconds, in place of each sound's own.
  */
  release?: number
  output?: string
  /**
  Commands that play raw audio, or a .wav file.
  */
  stream?: string
  player?: string
  /**
  The sound player's delay in seconds, in place of tPiano's guess for it.
  */
  latency?: number
}

export const DEFAULT_OPTIONS: Options = {
  octave: 4,
  octaves: 2,
  tempo: 96,
  quantize: 'off',
  click: true,
  undo: DEFAULT_UNDO_STEPS,
  roll: 'auto',
  sound: 'piano',
  sliceMode: 'pitched',
  mute: false,
  velocity: PLAIN_VELOCITY,
  accentVelocity: ACCENT_VELOCITY,
}

/**
The checks for settings that hold one of a few words or a name.
*/
const WORD_CHECKS = {
  roll: rollProblem,
  sound: soundProblem,
  slices: slicesProblem,
  sliceMode: sliceModeProblem,
} as const

type WordSetting = keyof typeof WORD_CHECKS

const isWordSetting = (name: keyof Settings): name is WordSetting =>
  Object.hasOwn(WORD_CHECKS, name)

/**
Why an option's value can't be used, named after the flag, or nothing when
it is fine or not set.
*/
export const optionProblem = (
  name: keyof Settings,
  value: Settings[keyof Settings]
): string | undefined => {
  if (value === undefined) {
    return undefined
  }

  if (isWordSetting(name)) {
    return WORD_CHECKS[name](value as string)
  }

  switch (name) {
    case 'octave': {
      return wholeNumberProblem(name, value as number, MIN_OCTAVE, MAX_OCTAVE)
    }

    case 'octaves': {
      return wholeNumberProblem(name, value as number, 1, 4)
    }

    case 'tempo': {
      return wholeNumberProblem(name, value as number, MIN_TEMPO, MAX_TEMPO)
    }

    case 'undo': {
      return undoBudgetProblem(value as number)
    }

    case 'quantize': {
      return quantizeProblem(value)
    }

    case 'velocity':
    case 'accentVelocity': {
      return wholeNumberProblem(name, value as number, 1, 127)
    }

    case 'exportFolder': {
      return path.isAbsolute(value as string)
        ? undefined
        : `--${name} must be a full path, starting from the top of the disk`
    }

    case 'latency': {
      return secondsProblem(name, value as number, MAX_LATENCY)
    }

    case 'release': {
      return secondsProblem(name, value as number, MAX_RELEASE)
    }

    case 'stream':
    case 'player': {
      return commandProblem(`--${name}`, value as string)
    }

    case 'output':
    case 'mute':
    case 'click': {
      return undefined
    }
  }
}

/**
The flag a problem names a setting by: as it's typed, such as --slice-mode
for sliceMode, unless the problem names it as the setting is spelt.
*/
const flagIn = (problem: string, name: string): string =>
  problem.includes(`--${name}`)
    ? `--${name}`
    : `--${name.replaceAll(/\p{Uppercase_Letter}/gv, (letter) => `-${letter.toLowerCase()}`)}`

const nonEmpty = (value: string | undefined): string | undefined =>
  value === undefined || value.trim() === '' ? undefined : value

/**
A layer of options with its grid, if it has one, written the usual way.
*/
const withGrid = (layer: Settings): Partial<Options> => ({
  ...(layer as Partial<Options>),
  quantize: parseQuantize(layer.quantize),
})

export type OptionSources = {
  /**
  The flags that were typed. Leave out the ones that weren't.
  */
  flags: Settings
  environment?: NodeJS.ProcessEnv
  /**
  The settings file. Default: tPiano's in its config folder.
  */
  file?: string
}

export type ResolvedOptions = {
  options: Options
  /**
  Flags that can't be used: tPiano stops with these.
  */
  flagProblems: string[]
  /**
  What was wrong in the settings file, one line each. Those settings are
  skipped and tPiano starts anyway.
  */
  fileProblems: string[]
  file: string
}

/**
The options tPiano starts with: its defaults, then the settings file, then
TPIANO_STREAM and TPIANO_PLAYER, then the flags that were typed.
*/
export const resolveOptions = ({
  flags,
  environment = {},
  file = settingsPath(APP),
}: OptionSources): ResolvedOptions => {
  const loaded = loadSettings(file, SETTINGS)
  const fileProblems = [...loaded.problems]
  const fromFile: Settings = {}
  for (const [name, value] of Object.entries(loaded.values) as Array<
    [keyof Settings, Settings[keyof Settings]]
  >) {
    // A blank string would be taken as not set and pass every check, so it
    // is skipped here rather than stored.
    const problem =
      typeof value === 'string' && nonEmpty(value) === undefined
        ? `--${name} was empty`
        : optionProblem(name, value)
    if (problem === undefined) {
      Object.assign(fromFile, { [name]: value })
    } else {
      fileProblems.push(
        `${problem.replace(flagIn(problem, name), () => `"${name}" in ${file}`)}, so it was skipped`
      )
    }
  }

  const fromEnvironment: Settings = {
    stream: nonEmpty(environment['TPIANO_STREAM']),
    player: nonEmpty(environment['TPIANO_PLAYER']),
  }
  const typed: Settings = {
    ...flags,
    output: nonEmpty(flags.output),
    stream: nonEmpty(flags.stream),
    player: nonEmpty(flags.player),
  }
  const flagProblems = [
    ...(
      Object.entries(typed) as Array<[keyof Settings, Settings[keyof Settings]]>
    ).map(([name, value]) => optionProblem(name, value)),
    // The environment's commands are checked as their own.
    ...(['stream', 'player'] as const).map((name) =>
      typed[name] === undefined
        ? commandProblem(`TPIANO_${name.toUpperCase()}`, fromEnvironment[name])
        : undefined
    ),
  ].filter((problem) => problem !== undefined)
  // Each layer holds only values that were checked, and tPiano stops on a
  // flag that failed, so every value here can be used. A grid can be typed
  // as 32 or 1/32th: it is kept as 1/32.
  const merged = mergeOptions<Options>(
    DEFAULT_OPTIONS,
    withGrid(fromFile),
    fromEnvironment as Partial<Options>,
    withGrid(typed)
  )
  // Shift has to strike harder than a plain key, or accents can't be told
  // apart on the piano roll.
  const options =
    merged.accentVelocity > merged.velocity
      ? merged
      : {
          ...merged,
          velocity: DEFAULT_OPTIONS.velocity,
          accentVelocity: DEFAULT_OPTIONS.accentVelocity,
        }
  if (options !== merged) {
    fileProblems.push(
      `"accentVelocity" in ${file} must be more than "velocity", so both were skipped`
    )
  }

  return { options, flagProblems, fileProblems, file }
}

/**
Save choices in the settings file and keep the rest of it. `text` is what
the player should know: why it couldn't be saved, or where a file with a
mistake in it was kept before it was replaced.
*/
export const keepSettings = (
  file: string,
  values: Settings
): { saved: boolean; text?: string } => {
  try {
    const backup = updateSettings(file, values)
    return backup === undefined
      ? { saved: true }
      : {
          saved: true,
          // The copy is beside the file, so its name is enough, and fits.
          text: `Your settings file had a mistake, so it was kept as ${path.basename(backup)}`,
        }
  } catch (error) {
    return {
      saved: false,
      text: `Couldn't save it to ${file}: ${(error as Error).message}`,
    }
  }
}

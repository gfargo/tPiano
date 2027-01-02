import path from 'node:path'
import { MIDI_AUTO } from '@gfargo/tsoundkit/midi-input'
import { parseQuantize, quantizeReason } from '@gfargo/tsoundkit/quantize'
import {
  ALL_SHARED_SETTINGS,
  latencyProblem,
  loadSettings,
  mergeOptions,
  rangeCheck,
  settingsPath,
  SHARED_SETTING_CHECKS,
  SHARED_SETTINGS,
  type SettingCheck,
  type SettingChecks,
  type SettingValues,
  updateSettings,
} from '@gfargo/tsoundkit/settings'
import { DEFAULT_UNDO_STEPS, undoBudgetReason } from '@gfargo/tsoundkit/undo'
import { fileReason } from '@gfargo/tsoundkit/text'
import { DEFAULT_SAMPLE_RATE, type SampleRate } from './audio/rate.js'
import type { SampleMode } from './audio/sample-sets.js'
import type { SoundName } from './audio/sounds.js'
import {
  flagName,
  oneOf,
  rollReason,
  sampleRateReason,
  secondsCheck,
  sliceModeReason,
  slicesReason,
  soundReason,
} from './flags.js'
import { LAYOUTS, type Layout } from './layout.js'
import {
  BEATS_PER_BAR,
  MAX_BEATS_PER_BAR,
  MAX_TEMPO,
  MIN_BEATS_PER_BAR,
  MIN_TEMPO,
  type Quantize,
} from './looper.js'
import {
  ACCENT_VELOCITY,
  MAX_OCTAVE,
  MIN_OCTAVE,
  PLAIN_VELOCITY,
} from './notes.js'
import type { RollSetting } from './roll-layout.js'
import { THEME_SETTINGS, type ThemeSetting } from './theme.js'

/**
The name tPiano's settings folder goes by.
*/
export const APP = 'tpiano'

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
  playerBuffer: ALL_SHARED_SETTINGS.playerBuffer,
  keys: ALL_SHARED_SETTINGS.keys,
  octave: 'number',
  octaves: 'number',
  tempo: 'number',
  beatsPerBar: 'number',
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
  exportFolder: ALL_SHARED_SETTINGS.exportFolder,
  midi: ALL_SHARED_SETTINGS.midi,
  release: 'number',
  sampleRate: 'number',
  layout: 'string',
  theme: 'string',
} as const

export type Settings = SettingValues<typeof SETTINGS>

export type Options = {
  octave: number
  octaves: number
  tempo: number
  /**
  Beats to a bar of a new loop.
  */
  beatsPerBar: number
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
  Which MIDI devices play the piano: `auto` for all of them, `off` for none,
  or part of a device's name.
  */
  midi: string
  /**
  How long every sound's notes take to die away after their key comes up,
  in seconds, in place of each sound's own.
  */
  release?: number
  /**
  The rate tPiano mixes, makes its notes and writes WAV files at, in Hz:
  22050, 44100 or 48000.
  */
  sampleRate: SampleRate
  /**
  The computer keyboard's layout, so the keys stay in their places.
  */
  layout: Layout
  /**
  The colours: `dark` for a dark terminal, `light` for a white or pale one,
  or `auto` to ask the terminal for its background as tPiano starts.
  */
  theme: ThemeSetting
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
  /**
  How many times the sound player's buffer is made longer, 1 to 4, for a
  player that stutters.
  */
  playerBuffer?: number
  /**
  The keys the user moved shared actions to, by action name.
  */
  keys?: Readonly<Record<string, unknown>>
}

export const DEFAULT_OPTIONS: Options = {
  octave: 4,
  octaves: 2,
  tempo: 96,
  beatsPerBar: BEATS_PER_BAR,
  quantize: 'off',
  click: true,
  undo: DEFAULT_UNDO_STEPS,
  roll: 'auto',
  sound: 'piano',
  sliceMode: 'pitched',
  mute: false,
  velocity: PLAIN_VELOCITY,
  accentVelocity: ACCENT_VELOCITY,
  midi: MIDI_AUTO,
  sampleRate: DEFAULT_SAMPLE_RATE,
  layout: 'qwerty',
  theme: 'auto',
}

const wholeNumber = (min: number, max: number) =>
  rangeCheck(min, max, { wholeNumber: true })

/**
Why each setting's value can't be used, worded to follow its name, such as
`must be a whole number from 40 to 240`. The settings file and the flags go
through the same checks, so they always agree: `loadSettings` puts the
setting's name and the file in front, and `optionProblem` the flag. The
commands and the latency are checked as every tSoundKit app checks them.
*/
export const SETTING_CHECKS: SettingChecks<typeof SETTINGS> = {
  ...SHARED_SETTING_CHECKS,
  octave: wholeNumber(MIN_OCTAVE, MAX_OCTAVE),
  octaves: wholeNumber(1, 4),
  tempo: wholeNumber(MIN_TEMPO, MAX_TEMPO),
  beatsPerBar: wholeNumber(MIN_BEATS_PER_BAR, MAX_BEATS_PER_BAR),
  quantize: quantizeReason,
  undo: undoBudgetReason,
  roll: rollReason,
  sound: soundReason,
  slices: slicesReason,
  sliceMode: sliceModeReason,
  velocity: wholeNumber(1, 127),
  accentVelocity: wholeNumber(1, 127),
  release: secondsCheck(MAX_RELEASE),
  sampleRate: sampleRateReason,
  layout: oneOf(LAYOUTS),
  theme: oneOf(THEME_SETTINGS),
}

type SettingName = keyof typeof SETTINGS

const checkFor = (name: SettingName): SettingCheck<unknown> | undefined =>
  SETTING_CHECKS[name] as SettingCheck<unknown> | undefined

/**
The checks the settings file goes through: a word left blank in the file
would be taken as not set and pass every check, so it is turned down first.
*/
const FILE_CHECKS = Object.fromEntries(
  (Object.keys(SETTINGS) as SettingName[]).map((name) => {
    const check = checkFor(name)
    return [
      name,
      SETTINGS[name] === 'string'
        ? (value: string) => (value.trim() === '' ? 'is empty' : check?.(value))
        : check,
    ]
  })
) as SettingChecks<typeof SETTINGS>

/**
Why an option's value can't be used, named after the flag, such as
`--slice-mode must be one of: pitched, keys`, or nothing when it is fine or
not set.
*/
export const optionProblem = <K extends SettingName>(
  name: K,
  value: Settings[K]
): string | undefined => {
  if (value === undefined) {
    return undefined
  }

  if (name === 'latency') {
    return latencyProblem(value as number)
  }

  const reason = checkFor(name)?.(value)
  return reason === undefined ? undefined : `${flagName(name)} ${reason}`
}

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
  const { values: fromFile, problems } = loadSettings(file, SETTINGS, {
    checks: FILE_CHECKS,
    app: 'tPiano',
  })
  const fileProblems = [...problems]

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
    ...(['stream', 'player'] as const).map((name) => {
      const command =
        typed[name] === undefined ? fromEnvironment[name] : undefined
      const reason =
        command === undefined ? undefined : SHARED_SETTING_CHECKS[name](command)
      return reason === undefined
        ? undefined
        : `TPIANO_${name.toUpperCase()} ${reason}`
    }),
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
      text: `Couldn't save it to ${file}: ${fileReason(error)}`,
    }
  }
}

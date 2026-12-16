import { isSetName } from '@gfargo/tsoundkit/sample-sets'
import { isSampleMode, SAMPLE_MODES } from './audio/sample-sets.js'
import { isSound, SOUNDS } from './audio/sounds.js'
import { isRollSetting, ROLL_SETTINGS } from './roll-layout.js'

/**
Checks a whole-number flag. Returns why it can't be used, or nothing when it
is fine.
*/
export const wholeNumberProblem = (
  name: string,
  value: number,
  min: number,
  max: number
): string | undefined =>
  Number.isSafeInteger(value) && value >= min && value <= max
    ? undefined
    : `--${name} must be a whole number from ${min} to ${max}`

/**
Checks --roll. Returns why it can't be used, or nothing when it is fine or
not set.
*/
export const rollProblem = (value: string | undefined): string | undefined =>
  value === undefined || isRollSetting(value)
    ? undefined
    : `--roll must be ${ROLL_SETTINGS.slice(0, -1).join(', ')} or ${ROLL_SETTINGS.at(-1)!}`

/**
Checks --sound. Returns why it can't be used, or nothing when it is fine or
not set.
*/
export const soundProblem = (value: string | undefined): string | undefined =>
  value === undefined || isSound(value)
    ? undefined
    : `--sound must be ${SOUNDS.slice(0, -1).join(', ')} or ${SOUNDS.at(-1)!}`

/**
Checks --slices, a sample set's name. Returns why it can't be used, or
nothing when it is fine or not set.
*/
export const slicesProblem = (value: string | undefined): string | undefined =>
  value === undefined || isSetName(value)
    ? undefined
    : '--slices must be the name of a sample set, not a path'

/**
Checks --slice-mode. Returns why it can't be used, or nothing when it is
fine or not set.
*/
export const sliceModeProblem = (
  value: string | undefined
): string | undefined =>
  value === undefined || isSampleMode(value)
    ? undefined
    : `--slice-mode must be ${SAMPLE_MODES.join(' or ')}`

/**
Checks a flag in seconds, such as --latency. Returns why it can't be used,
or nothing when it is fine.
*/
export const secondsProblem = (
  name: string,
  value: number,
  max: number
): string | undefined =>
  Number.isFinite(value) && value >= 0 && value <= max
    ? undefined
    : `--${name} must be a number of seconds from 0 to ${max}`

/**
What to say when the flag parser stopped on a flag typed more than once,
named the way it is typed, or nothing for any other error.
*/
export const repeatedFlagProblem = (error: unknown): string | undefined => {
  const name =
    error instanceof Error
      ? /^The flag --(?<name>\S+) can only be set once\.$/v.exec(error.message)
          ?.groups?.['name']
      : undefined
  return name === undefined
    ? undefined
    : `--${name.replaceAll(/\p{Uppercase_Letter}/gv, (letter) => `-${letter.toLowerCase()}`)} can be given only once`
}

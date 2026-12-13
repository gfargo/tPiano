import { isSound, SOUNDS } from './audio/sounds.js'
import { QUANTIZE_STEPS, type Quantize } from './looper.js'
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
Checks --quantize. Returns why it can't be used, or nothing when it is fine
or not set.
*/
export const quantizeProblem = (
  value: string | undefined
): string | undefined =>
  value === undefined || isQuantize(value)
    ? undefined
    : `--quantize must be ${QUANTIZE_STEPS.slice(0, -1).join(', ')} or ${QUANTIZE_STEPS.at(-1)!}`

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

export const isQuantize = (value: string): value is Quantize =>
  (QUANTIZE_STEPS as readonly string[]).includes(value)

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

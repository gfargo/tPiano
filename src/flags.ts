import { splitCommand } from './audio/players.js'
import { QUANTIZE_STEPS, type Quantize } from './looper.js'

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
Checks a player command such as `--player "mpv {file}"`. `label` names where
it came from (`--player`, `TPIANO_PLAYER`). Returns why it can't be used, or
nothing when it is fine or not set.
*/
export const commandProblem = (
  label: string,
  command: string | undefined
): string | undefined => {
  if (command === undefined) {
    return undefined
  }

  try {
    splitCommand(command)
    return undefined
  } catch (error) {
    return `${label} ${(error as Error).message}`
  }
}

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

export const isQuantize = (value: string): value is Quantize =>
  (QUANTIZE_STEPS as readonly string[]).includes(value)

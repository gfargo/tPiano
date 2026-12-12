import { splitCommand } from './audio/players.js'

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

import { isSetName } from '@gfargo/tsoundkit/sample-sets'
import { isSampleMode, SAMPLE_MODES } from './audio/sample-sets.js'
import { SOUNDS } from './audio/sounds.js'
import { ROLL_SETTINGS } from './roll-layout.js'

/**
The words for a list of choices: `a, b or c`.
*/
export const choicesText = (choices: readonly string[]): string =>
  choices.length > 1
    ? `${choices.slice(0, -1).join(', ')} or ${choices.at(-1)!}`
    : (choices[0] ?? '')

/**
A check for a setting or flag that holds one of a few words. Returns why a
value can't be used, worded to follow its name, such as `must be auto,
below, beside or off`, or nothing when it is fine.
*/
export const oneOf =
  (choices: readonly string[]) =>
  (value: string): string | undefined =>
    choices.includes(value) ? undefined : `must be ${choicesText(choices)}`

/**
Why --roll can't be used, worded to follow its name, or nothing when it is
fine.
*/
export const rollReason = oneOf(ROLL_SETTINGS)

/**
Why --sound can't be used, worded to follow its name, or nothing when it is
fine.
*/
export const soundReason = oneOf(SOUNDS)

/**
Why --slices, a sample set's name, can't be used, worded to follow its name,
or nothing when it is fine.
*/
export const slicesReason = (value: string): string | undefined =>
  isSetName(value) ? undefined : 'must be the name of a sample set, not a path'

/**
Why --slice-mode can't be used, worded to follow its name, or nothing when
it is fine.
*/
export const sliceModeReason = (value: string): string | undefined =>
  isSampleMode(value) ? undefined : `must be ${SAMPLE_MODES.join(' or ')}`

/**
A check for a number of seconds from 0 to `max`, such as --release. Returns
why a value can't be used, worded to follow its name, or nothing when it is
fine.
*/
export const secondsCheck =
  (max: number) =>
  (value: number): string | undefined =>
    Number.isFinite(value) && value >= 0 && value <= max
      ? undefined
      : `must be a number of seconds from 0 to ${max}`

/**
The flag that sets a setting, as it's typed: --slice-mode for sliceMode.
*/
export const flagName = (name: string): string =>
  `--${name.replaceAll(/\p{Uppercase_Letter}/gv, (letter) => `-${letter.toLowerCase()}`)}`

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
    : `${flagName(name)} can be given only once`
}

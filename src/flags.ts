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

import test from 'ava'
import meow from 'meow'
import { repeatedFlagProblem, wholeNumberProblem } from '../flags.js'

test('accepts whole numbers in range', (t) => {
  t.is(wholeNumberProblem('octave', 0, 0, 7), undefined)
  t.is(wholeNumberProblem('octave', 7, 0, 7), undefined)
})

test('rejects numbers that are not whole, not numbers or out of range', (t) => {
  for (const value of [NaN, 2.5, -1, 8, Infinity]) {
    t.is(
      wholeNumberProblem('octave', value, 0, 7),
      '--octave must be a whole number from 0 to 7'
    )
  }
})

test('the tempo flag uses the loop tempo range', (t) => {
  t.is(wholeNumberProblem('tempo', 40, 40, 240), undefined)
  t.is(
    wholeNumberProblem('tempo', 300, 40, 240),
    '--tempo must be a whole number from 40 to 240'
  )
})

test('a flag typed twice is named in one line, as it is typed', (t) => {
  const problemFor = (argv: string[]) => {
    try {
      meow('', {
        importMeta: import.meta,
        argv,
        flags: {
          tempo: { type: 'number' },
          // Named in camel case, typed with dashes.
          startBar: { type: 'number' },
        },
      })
      return undefined
    } catch (error) {
      return repeatedFlagProblem(error)
    }
  }

  t.is(
    problemFor(['--tempo', '90', '--tempo', '100']),
    '--tempo can be given only once'
  )
  t.is(
    problemFor(['--start-bar', '1', '--start-bar', '2']),
    '--start-bar can be given only once'
  )
  t.is(problemFor(['--tempo', '90']), undefined)
})

test('other errors are not taken for a flag typed twice', (t) => {
  t.is(repeatedFlagProblem(new Error('disk full')), undefined)
  t.is(repeatedFlagProblem('The flag --tempo can only be set once.'), undefined)
})

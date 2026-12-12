import test from 'ava'
import { quantizeProblem, wholeNumberProblem } from '../flags.js'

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

test('accepts the loop grids and rejects others', (t) => {
  for (const value of [undefined, 'off', '1/4', '1/8', '1/16']) {
    t.is(quantizeProblem(value), undefined)
  }

  for (const value of ['1/32', '16', 'on', '']) {
    t.is(quantizeProblem(value), '--quantize must be off, 1/4, 1/8 or 1/16')
  }
})

test('the tempo flag uses the loop tempo range', (t) => {
  t.is(wholeNumberProblem('tempo', 40, 40, 240), undefined)
  t.is(
    wholeNumberProblem('tempo', 300, 40, 240),
    '--tempo must be a whole number from 40 to 240'
  )
})

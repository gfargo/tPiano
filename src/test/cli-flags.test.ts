import test from 'ava'
import { booleanFlagsOf, launchProblem } from '@gfargo/tsoundkit/launch'
import { FLAGS } from '../cli-flags.js'

const noTerminal = (words: string[]) =>
  launchProblem({
    name: 'tpiano',
    words,
    stdinIsTerminal: false,
    stdoutIsTerminal: true,
    flags: FLAGS,
    printFlagsAlone: true,
  })

test('the yes/no flags are known as typed', (t) => {
  const flags = booleanFlagsOf(FLAGS)
  for (const flag of [
    '--mute',
    '-m',
    '--click',
    '--calibrate',
    '--sync',
    '--last-loop',
    '--fresh',
  ]) {
    t.true(flags.includes(flag), `${flag} is yes/no`)
  }

  for (const flag of [
    '--tempo',
    '-t',
    '--octave',
    '--sound',
    '--slices',
    '--slice-mode',
    '--stream',
  ]) {
    t.false(flags.includes(flag), `${flag} takes a value`)
  }
})

test('without a terminal the piano says it needs one, whatever the flags', (t) => {
  for (const words of [
    [],
    ['--sync'],
    ['--calibrate', 'now'],
    ['--sync', '--tempo', '120'],
    ['--no-click', 'x'],
    ['--last-loop', '--help'],
  ]) {
    t.is(
      noTerminal(words),
      'tpiano needs an interactive terminal',
      words.join(' ')
    )
  }
})

test('--help and --version alone print without a terminal', (t) => {
  t.is(noTerminal(['--help']), undefined)
  t.is(noTerminal(['--version']), undefined)
})

import test from 'ava'
import { launchProblem } from '../launch.js'

const terminal = { stdinIsTerminal: true, stdoutIsTerminal: true }

test('starts in a terminal', (t) => {
  t.is(launchProblem({ words: [], ...terminal }), undefined)
  t.is(launchProblem({ words: ['--octave', '3'], ...terminal }), undefined)
})

test('needs a terminal on both stdin and stdout', (t) => {
  const problem = 'tpiano needs an interactive terminal'
  t.is(
    launchProblem({
      words: [],
      stdinIsTerminal: false,
      stdoutIsTerminal: true,
    }),
    problem
  )
  t.is(
    launchProblem({
      words: [],
      stdinIsTerminal: true,
      stdoutIsTerminal: false,
    }),
    problem
  )
})

test('--help and --version work without a terminal', (t) => {
  for (const words of [['--help'], ['--version']]) {
    t.is(
      launchProblem({ words, stdinIsTerminal: false, stdoutIsTerminal: false }),
      undefined
    )
  }
})

test('--help with other flags still needs a terminal, as the app starts', (t) => {
  t.is(
    launchProblem({
      words: ['--octave', '3', '--help'],
      stdinIsTerminal: false,
      stdoutIsTerminal: true,
    }),
    'tpiano needs an interactive terminal'
  )
})

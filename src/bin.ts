#!/usr/bin/env node
import process from 'node:process'
import { launchProblem } from '@gfargo/tsoundkit/launch'
import { FLAGS } from './cli-flags.js'

// React's development build is slower and warns about things a user can't
// fix. Set before React loads, which is why the app is imported below.
process.env['NODE_ENV'] ??= 'production'

const problem = launchProblem({
  name: 'tpiano',
  words: process.argv.slice(2),
  stdinIsTerminal: process.stdin.isTTY === true,
  stdoutIsTerminal: process.stdout.isTTY === true,
  // Yes/no flags such as --sync never take the next word as a value.
  flags: FLAGS,
  // The CLI reads --help and --version only when they come alone.
  printFlagsAlone: true,
})
if (problem === undefined) {
  await import('./cli.js')
} else {
  console.error(problem)
  process.exitCode = 1
}

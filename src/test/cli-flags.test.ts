import { fileURLToPath } from 'node:url'
import test from 'ava'
import { booleanFlagsOf, launchProblem } from '@gfargo/tsoundkit/launch'
import { runCli } from '@gfargo/tsoundkit/testing'
import { FLAGS, LAUNCH } from '../cli-flags.js'

const noTerminal = (words: string[]) =>
  launchProblem({
    ...LAUNCH,
    words,
    stdinIsTerminal: false,
    stdoutIsTerminal: true,
  })

test('the yes/no flags are known as typed', (t) => {
  const flags = booleanFlagsOf(FLAGS)
  for (const flag of [
    '--mute',
    '-m',
    '--click',
    '--calibrate',
    '--sync',
    '--fx',
    '--last-loop',
    '--fresh',
    '--force',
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

test('--help and --version print without a terminal wherever they are', (t) => {
  for (const words of [
    ['--last-loop', '--help'],
    ['--sync', '--tempo', '120', '--help'],
    ['--help', '--sync'],
    ['export', '--help'],
    ['--fresh', '--version'],
  ]) {
    t.is(noTerminal(words), undefined, words.join(' '))
  }
})

test('export writes a file without a terminal, as in a script', (t) => {
  for (const words of [
    ['export'],
    ['export', 'loop.wav'],
    ['export', 'loop.mid', '--force'],
    ['--force', 'export', 'loop.wav'],
    ['--sound', 'organ', 'export', 'loop.wav'],
    ['--tempo', '120', 'export'],
  ]) {
    t.is(noTerminal(words), undefined, words.join(' '))
  }
})

const bin = fileURLToPath(new URL('../bin.js', import.meta.url))

const helpText = () => runCli(bin, ['--help']).stdout

test('--help names the other apps --sync plays with, tSynth too', (t) => {
  const help = helpText()
  const sync = help.slice(help.indexOf('--sync'), help.indexOf('--output'))
  for (const app of ['tDrums', 'tBand', 'tBass', 'tSynth']) {
    t.true(sync.includes(app), `${app} is named`)
  }
})

test('--help names every setting the settings file takes', (t) => {
  const help = helpText()
  const settings = help
    .slice(help.indexOf('  Settings'), help.indexOf('  Sound\n'))
    .replaceAll(/\s+/gv, ' ')
  for (const name of [
    'output',
    'stream',
    'player',
    'latency',
    'playerBuffer',
    'keys',
    'octave',
    'octaves',
    'tempo',
    'quantize',
    'click',
    'undo',
    'roll',
    'sound',
    'slices',
    'sliceMode',
    'mute',
    'velocity',
    'accentVelocity',
    'exportFolder',
  ]) {
    t.regex(settings, new RegExp(`[ ,]${name}[ ,.]`, 'v'), `${name} is named`)
  }
})

test('--fx is on unless --no-fx turns it off', (t) => {
  t.true(FLAGS.fx.default)
})

const run = (...arguments_: string[]) => runCli(bin, arguments_)

test('--help anywhere on the line prints the help, as in the other apps', (t) => {
  // Each run has its own temporary config folder, named in the help.
  const plain = (text: string) =>
    text.replaceAll(/tsoundkit-run-\w+/gv, 'tsoundkit-run')
  const alone = plain(helpText())
  for (const words of [
    ['--sync', '--help'],
    ['--tempo', '120', '--help'],
    ['--help', '--fresh'],
  ]) {
    const { code, stdout } = run(...words)
    t.is(code, 0, words.join(' '))
    t.is(plain(stdout), alone, words.join(' '))
  }
})

test('a flag typed twice exits 2 with one line', (t) => {
  const { code, stderr } = run('-t', '100', '-t', '120')
  t.is(code, 2)
  t.is(stderr.trim(), '--tempo can be given only once')
})

test('a flag tPiano does not have exits 2 with one line', (t) => {
  const { code, stderr } = run('--tmepo', '100')
  t.is(code, 2)
  t.is(stderr.trim().split('\n').length, 1)
  t.regex(stderr, /--tmepo/v)
})

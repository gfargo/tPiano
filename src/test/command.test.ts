import test from 'ava'
import {
  parseFilePlayer,
  parseStreamPlayer,
  splitCommand,
} from '../audio/players.js'
import { commandProblem } from '../flags.js'

test('splits on spaces', (t) => {
  t.deepEqual(splitCommand('  mpv   --really-quiet {file} '), [
    'mpv',
    '--really-quiet',
    '{file}',
  ])
})

test('quotes keep spaces inside a word', (t) => {
  t.deepEqual(splitCommand(`"/My Apps/play er" --title='a b' "" x`), [
    '/My Apps/play er',
    '--title=a b',
    '',
    'x',
  ])
})

test('a backslash makes the next quote or space plain', (t) => {
  t.deepEqual(splitCommand(String.raw`say \"hi\" a\ b`), ['say', '"hi"', 'a b'])
})

test('other backslashes are kept, for Windows paths', (t) => {
  t.deepEqual(splitCommand(String.raw`C:\Tools\mpv.exe \\server\share`), [
    String.raw`C:\Tools\mpv.exe`,
    String.raw`\\server\share`,
  ])
})

test('an unclosed quote is a problem', (t) => {
  t.throws(() => splitCommand('"mpv {file}'))
  t.is(
    commandProblem('--player', "'mpv {file}"),
    "--player has an unclosed ' quote"
  )
  t.is(commandProblem('--player', 'mpv {file}'), undefined)
  t.is(commandProblem('--player', undefined), undefined)
})

test('{file} can sit inside an argument', (t) => {
  const player = parseFilePlayer('"/opt/my player/run" --input={file} -q')!
  t.is(player.command, '/opt/my player/run')
  t.is(player.name, 'run')
  t.deepEqual(player.args('/tmp/a b.wav'), ['--input=/tmp/a b.wav', '-q'])
})

test('the file is appended when {file} is missing', (t) => {
  const player = parseFilePlayer('mpv --really-quiet')!
  t.deepEqual(player.args('/tmp/x.wav'), ['--really-quiet', '/tmp/x.wav'])
})

test('a quoted stream command keeps its words whole', (t) => {
  const player = parseStreamPlayer(
    'pacat --raw "--client-name=tPiano piano" --rate={rate}'
  )!
  t.deepEqual(player.args(44_100, 2), [
    '--raw',
    '--client-name=tPiano piano',
    '--rate=44100',
  ])
})

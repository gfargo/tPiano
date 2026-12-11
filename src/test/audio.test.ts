import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'ava'
import { candidatePlayers, isOnPath, parsePlayerCommand } from '../audio.js'

test('prefers the built-in player on each platform', (t) => {
  t.is(candidatePlayers('darwin')[0]?.name, 'afplay')
  t.is(candidatePlayers('linux')[0]?.name, 'pw-play')
  t.is(candidatePlayers('win32').at(-1)?.name, 'PowerShell')
})

test('escapes quotes in the PowerShell command', (t) => {
  const powershell = candidatePlayers('win32').at(-1)!
  t.true(powershell.args("C:\\it's.wav").at(-1)!.includes("'C:\\it''s.wav'"))
})

test('parses a custom player command', (t) => {
  const appended = parsePlayerCommand('ffplay -nodisp -autoexit')!
  t.is(appended.command, 'ffplay')
  t.deepEqual(appended.args('x.wav'), ['-nodisp', '-autoexit', 'x.wav'])

  const placed = parsePlayerCommand('mpv {file} --no-video')!
  t.deepEqual(placed.args('x.wav'), ['x.wav', '--no-video'])
  t.is(parsePlayerCommand(' '.repeat(3)), undefined)
})

test('finds commands on PATH', (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'tpiano-'))
  const command = path.join(directory, 'fake-player')
  fs.writeFileSync(command, '#!/bin/sh\n')
  fs.chmodSync(command, 0o755)
  const environment: NodeJS.ProcessEnv = Object.fromEntries([
    ['PATH', directory],
  ])
  t.true(isOnPath('fake-player', environment, 'linux'))
  t.false(isOnPath('missing-player', environment, 'linux'))
})

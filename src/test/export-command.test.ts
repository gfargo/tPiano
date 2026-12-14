import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'ava'
import { readWavInfo } from '@gfargo/tsoundkit/wav'
import { BUILT_IN_PIANO } from '../export.js'
import { runExport, type ExportRequest } from '../export-command.js'
import type { KeptLoop } from '../loop-file.js'
import { BAR_TICKS, PPQ } from '../looper.js'
import { readMidi } from './helpers.js'

const LOOP: KeptLoop = {
  tempo: 120,
  quantize: 'off',
  click: true,
  loopTicks: BAR_TICKS,
  layers: [
    [{ midi: 60, tick: 0, length: PPQ, velocity: 96 }],
    [{ midi: 64, tick: PPQ * 2, length: PPQ, velocity: 120 }],
  ],
}

const withFolder = (
  run: (folder: string, request: ExportRequest) => void
): void => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'tpiano-export-'))
  try {
    run(folder, {
      loop: LOOP,
      sound: 'piano',
      samples: BUILT_IN_PIANO,
      directory: path.join(folder, 'exports'),
      cwd: folder,
    })
  } finally {
    fs.rmSync(folder, { recursive: true, force: true })
  }
}

test('writes the loop as a WAV with the sound being played', (t) => {
  withFolder((folder, request) => {
    const result = runExport({ ...request, file: 'mine.wav', sound: 'organ' })
    const file = path.join(folder, 'mine.wav')
    t.deepEqual(result, {
      ok: true,
      text: `Wrote the loop (1 bar, 2 notes at 120 bpm) on the organ to ${file}`,
    })
    const info = readWavInfo(fs.readFileSync(file))
    t.is(info.channels, 2)
    t.true(info.seconds >= 2)
  })
})

test('writes the loop as MIDI, set to the sound being played', (t) => {
  withFolder((folder, request) => {
    const result = runExport({
      ...request,
      file: 'mine.MID',
      sound: 'electric-piano',
    })
    const file = path.join(folder, 'mine.MID')
    t.deepEqual(result, {
      ok: true,
      text: `Wrote the loop (1 bar, 2 notes at 120 bpm) to ${file}`,
    })
    const { events } = readMidi(fs.readFileSync(file))
    t.deepEqual(
      events.find((event) => event.bytes[0] === 0xc0)?.bytes,
      [0xc0, 4]
    )
    t.is(events.filter((event) => event.bytes[0] === 0x90).length, 2)
  })
})

test('with no file named, a new WAV goes in the export folder', (t) => {
  withFolder((_folder, request) => {
    const first = runExport(request)
    const second = runExport(request)
    t.true(first.ok)
    t.true(second.ok)
    t.deepEqual(fs.readdirSync(request.directory).toSorted(), [
      'tpiano-loop-2.wav',
      'tpiano-loop.wav',
    ])
    t.true(
      second.text.endsWith(path.join(request.directory, 'tpiano-loop-2.wav'))
    )
  })
})

test('a file already there is kept, unless --force', (t) => {
  withFolder((folder, request) => {
    const file = path.join(folder, 'mine.wav')
    fs.writeFileSync(file, 'mine')
    t.deepEqual(runExport({ ...request, file: 'mine.wav' }), {
      ok: false,
      text: `${file} already exists. Add --force to replace it`,
    })
    t.is(fs.readFileSync(file, 'utf8'), 'mine')
    t.true(runExport({ ...request, file: 'mine.wav', force: true }).ok)
    t.is(readWavInfo(fs.readFileSync(file)).channels, 2)
  })
})

test('says what is wrong instead of writing', (t) => {
  withFolder((folder, request) => {
    t.deepEqual(runExport({ ...request, file: 'mine.mp3' }), {
      ok: false,
      text: "Can't export to mine.mp3: tPiano writes .wav or .mid files",
    })
    t.deepEqual(runExport({ ...request, loop: undefined }), {
      ok: false,
      text: 'There is no loop to export yet. Record one in tPiano first: it is kept as you go.',
    })
    t.deepEqual(
      runExport({ ...request, loop: undefined, problem: "Couldn't open it" }),
      { ok: false, text: "Couldn't open it" }
    )
    const long = { ...LOOP, loopTicks: BAR_TICKS * 1024, tempo: 40 }
    t.deepEqual(runExport({ ...request, loop: long, file: 'long.wav' }), {
      ok: false,
      text: 'Too long for a WAV file: 103 minutes, and the most is 20. A .mid file has no limit',
    })
    t.true(runExport({ ...request, loop: long, file: 'long.mid' }).ok)
    const missing = runExport({ ...request, file: 'no/such/folder/a.wav' })
    t.false(missing.ok)
    t.true(
      missing.text.startsWith(
        `Couldn't write ${path.join(folder, 'no/such/folder/a.wav')}:`
      )
    )
    t.deepEqual(fs.readdirSync(folder), ['long.mid'])
  })
})

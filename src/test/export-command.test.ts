import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'ava'
import { SampledInstrument } from '@gfargo/tsoundkit/instrument'
import { sine } from '@gfargo/tsoundkit/testing'
import { decodeWav, readWavInfo } from '@gfargo/tsoundkit/wav'
import { DEFAULT_SAMPLE_RATE } from '../audio/output.js'
import { BUILT_IN_PIANO } from '../export.js'
import { runExport, type ExportRequest } from '../export-command.js'
import type { KeptLoop } from '../loop-file.js'
import { BAR_TICKS, PPQ } from '../looper.js'
import { readMidi } from './helpers.js'

const LOOP: KeptLoop = {
  tempo: 120,
  quantize: 'off',
  click: true,
  beatsPerBar: 4,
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
      text: `${file} already exists. Add --force to replace it.`,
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

test('writes a WAV played on the sample set, and MIDI with the piano for it', (t) => {
  withFolder((folder, request) => {
    const sampled = {
      name: 'hum',
      mode: 'pitched' as const,
      instrument: new SampledInstrument(
        [{ sound: sine(220, 0.5, DEFAULT_SAMPLE_RATE, 0.8), note: 57 }],
        { sampleRate: DEFAULT_SAMPLE_RATE }
      ),
    }
    const wav = runExport({
      ...request,
      file: 'hum.wav',
      sound: 'sampled',
      sampled,
    })
    const file = path.join(folder, 'hum.wav')
    t.deepEqual(wav, {
      ok: true,
      text: `Wrote the loop (1 bar, 2 notes at 120 bpm) on the sample set "hum" to ${file}`,
    })
    t.true(decodeWav(fs.readFileSync(file)).data.some((value) => value !== 0))
    const mid = runExport({
      ...request,
      file: 'hum.mid',
      sound: 'sampled',
      sampled,
    })
    t.true(mid.ok)
    // A MIDI file can't carry the samples: the piano's program stands in.
    const { events } = readMidi(fs.readFileSync(path.join(folder, 'hum.mid')))
    t.deepEqual(
      events.find((event) => event.bytes[0] === 0xc0)?.bytes,
      [0xc0, 0]
    )
  })
})

test('says when a WAV is played on the piano in place of a set it could not load', (t) => {
  withFolder((_folder, request) => {
    const pianoInstead = 'The sample set "hum" isn\'t there any more'
    const wav = runExport({ ...request, file: 'mine.wav', pianoInstead })
    t.true(wav.ok)
    t.is(
      wav.warning,
      'The sample set "hum" isn\'t there any more, so the WAV is played on the piano'
    )
    t.true(wav.text.includes('on the piano to'))
    // A MIDI file sounds the same either way.
    const mid = runExport({ ...request, file: 'mine.mid', pianoInstead })
    t.true(mid.ok)
    t.is(mid.warning, undefined)
  })
})

test('names every sound the loop was played on, and sets it could not load', (t) => {
  withFolder((folder, request) => {
    const loop: KeptLoop = {
      ...LOOP,
      layers: [
        [
          {
            midi: 60,
            tick: 0,
            length: PPQ,
            velocity: 96,
            sound: { name: 'pad' },
          },
        ],
        [
          {
            midi: 64,
            tick: PPQ * 2,
            length: PPQ,
            velocity: 120,
            sound: { name: 'sampled', set: 'hum', mode: 'pitched' },
          },
        ],
      ],
    }
    const setsMissing =
      'The sample set "hum" in the loop isn\'t there any more, so the piano plays its notes'
    const wav = runExport({
      ...request,
      loop,
      sound: 'organ',
      file: 'both.wav',
      setsMissing,
    })
    t.deepEqual(wav, {
      ok: true,
      text: `Wrote the loop (1 bar, 2 notes at 120 bpm) on the pad and the piano to ${path.join(folder, 'both.wav')}`,
      warning: setsMissing,
    })
    // Every note kept its sound, so a set the keys can't play doesn't matter.
    const kept = runExport({
      ...request,
      loop,
      file: 'kept.wav',
      pianoInstead: 'The sample set "gone" isn\'t there any more',
    })
    t.is(kept.warning, undefined)
  })
})

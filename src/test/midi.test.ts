import { Buffer } from 'node:buffer'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'ava'
import { BAR_TICKS, PPQ } from '../looper.js'
import { loopToMidi, writeNewFile } from '../midi.js'

/**
Read back the events of a type-0 file written by loopToMidi.
*/
const readMidi = (data: Uint8Array) => {
  const buffer = Buffer.from(data)
  const header = {
    tag: buffer.toString('latin1', 0, 4),
    format: buffer.readUInt16BE(8),
    tracks: buffer.readUInt16BE(10),
    division: buffer.readUInt16BE(12),
  }
  const length = buffer.readUInt32BE(18)
  const events: Array<{ tick: number; bytes: number[] }> = []
  let at = 22
  let tick = 0
  while (at < 22 + length) {
    let delta = 0
    let byte: number
    do {
      byte = buffer[at++]!
      delta = delta * 128 + (byte % 128)
    } while (byte >= 128)

    tick += delta
    const status = buffer[at]!
    let size = 3
    if (status === 0xff) {
      size = 3 + buffer[at + 2]!
    } else if (status >= 0xc0 && status < 0xe0) {
      size = 2
    }

    events.push({ tick, bytes: [...buffer.subarray(at, at + size)] })
    at += size
  }

  return { header, track: buffer.toString('latin1', 14, 18), events }
}

test('writes one pass of the loop as a type-0 file', (t) => {
  const midi = loopToMidi(
    [
      { midi: 60, tick: 0, length: PPQ, cycle: 0 },
      { midi: 64, tick: PPQ * 2, length: PPQ / 2, cycle: 1 },
    ],
    BAR_TICKS,
    120
  )
  const { header, track, events } = readMidi(midi)
  t.deepEqual(header, { tag: 'MThd', format: 0, tracks: 1, division: PPQ })
  t.is(track, 'MTrk')
  // 120 bpm is 500 000 microseconds a beat.
  t.deepEqual(
    events.find((event) => event.bytes[1] === 0x51)?.bytes,
    [0xff, 0x51, 3, 0x07, 0xa1, 0x20]
  )
  const notes = events.filter((event) => event.bytes[0]! < 0xa0)
  t.deepEqual(notes, [
    { tick: 0, bytes: [0x90, 60, 96] },
    { tick: PPQ, bytes: [0x80, 60, 0] },
    { tick: PPQ * 2, bytes: [0x90, 64, 96] },
    { tick: PPQ * 2.5, bytes: [0x80, 64, 0] },
  ])
  t.deepEqual(events.at(-1), { tick: BAR_TICKS, bytes: [0xff, 0x2f, 0] })
})

test('a note ringing past the end of the loop stops there', (t) => {
  const { events } = readMidi(
    loopToMidi(
      [{ midi: 67, tick: BAR_TICKS - PPQ, length: PPQ * 4, cycle: 0 }],
      BAR_TICKS,
      96
    )
  )
  const off = events.find((event) => event.bytes[0] === 0x80)
  t.is(off?.tick, BAR_TICKS)
  t.is(events.at(-1)?.tick, BAR_TICKS)
})

test('never writes over a file that is there', (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'tpiano-midi-'))
  try {
    fs.writeFileSync(path.join(directory, 'tpiano-loop.mid'), 'mine')
    const first = writeNewFile(
      directory,
      'tpiano-loop',
      '.mid',
      Buffer.from('a')
    )
    const second = writeNewFile(
      directory,
      'tpiano-loop',
      '.mid',
      Buffer.from('b')
    )
    t.is(path.basename(first), 'tpiano-loop-2.mid')
    t.is(path.basename(second), 'tpiano-loop-3.mid')
    t.is(
      fs.readFileSync(path.join(directory, 'tpiano-loop.mid'), 'utf8'),
      'mine'
    )
    t.is(fs.readFileSync(second, 'utf8'), 'b')
  } finally {
    fs.rmSync(directory, { recursive: true, force: true })
  }
})

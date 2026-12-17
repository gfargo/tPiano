import { Buffer } from 'node:buffer'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'ava'
import { decodeMidi } from '@gfargo/tsoundkit/midi'
import { BAR_TICKS, PPQ } from '../looper.js'
import { loopToMidi, writeNewFile } from '../midi.js'
import { readMidi } from './helpers.js'

test('writes one pass of the loop as a type-0 file', (t) => {
  const midi = loopToMidi(
    [
      { midi: 60, tick: 0, length: PPQ, velocity: 96, cycle: 0 },
      { midi: 64, tick: PPQ * 2, length: PPQ / 2, velocity: 96, cycle: 1 },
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

test('names the file and sets a piano on channel 1 before any note', (t) => {
  const { events } = readMidi(
    loopToMidi(
      [{ midi: 60, tick: 0, length: PPQ, velocity: 96, cycle: 0 }],
      BAR_TICKS,
      96
    )
  )
  const atStart = events.filter((event) => event.tick === 0)
  t.deepEqual(atStart.slice(0, 4), [
    {
      tick: 0,
      bytes: [0xff, 0x03, 6, ...Buffer.from('tPiano', 'latin1')],
    },
    // 96 bpm is 625 000 microseconds a beat.
    { tick: 0, bytes: [0xff, 0x51, 3, 0x09, 0x89, 0x68] },
    // 4/4.
    { tick: 0, bytes: [0xff, 0x58, 4, 4, 2, 24, 8] },
    // Acoustic Grand Piano on channel 1.
    { tick: 0, bytes: [0xc0, 0] },
  ])
  t.true(
    events
      .filter((event) => event.bytes[0]! >= 0x80 && event.bytes[0]! < 0xf0)
      .every((event) => event.bytes[0]! % 16 === 0),
    'every event is on channel 1'
  )
})

test('writes the same bytes as tPiano did before it used tSoundKit', (t) => {
  // Made by tPiano 0.7.0's own writer from these notes: a note held over
  // the end, one recorded in the loop's last moment, and a repeated note
  // that starts where the one before it ends.
  const midi = loopToMidi(
    [
      { midi: 60, tick: 0, length: PPQ, velocity: 96, cycle: 0 },
      { midi: 64, tick: PPQ * 2, length: PPQ / 2, velocity: 96, cycle: 1 },
      {
        midi: 67,
        tick: BAR_TICKS - 0.2,
        length: PPQ * 4,
        velocity: 96,
        cycle: 0,
      },
      { midi: 72, tick: PPQ, length: PPQ, velocity: 96, cycle: 0 },
      { midi: 72, tick: PPQ * 2, length: 10.4, velocity: 96, cycle: 0 },
    ],
    BAR_TICKS,
    117
  )
  t.is(
    Buffer.from(midi).toString('hex'),
    '4d546864000000060000000100604d54726b0000004900ff0306745069616e6f00ff510307d33500ff58040402180800c00000903c6060803c00009048606080480000904060009048600a80480026804000810f9043600180430000ff2f00'
  )
  const { events } = readMidi(midi)
  // The note in the last moment starts on the last tick and ends with the loop.
  t.deepEqual(
    events.filter((event) => event.bytes[1] === 67),
    [
      { tick: BAR_TICKS - 1, bytes: [0x90, 67, 96] },
      { tick: BAR_TICKS, bytes: [0x80, 67, 0] },
    ]
  )
  // The repeated note stops before it starts again.
  t.deepEqual(
    events
      .filter((event) => event.bytes[1] === 72 && event.tick === PPQ * 2)
      .map((event) => event.bytes[0]),
    [0x80, 0x90]
  )
})

test('a silent last bar keeps the loop its full length', (t) => {
  const { events } = readMidi(
    loopToMidi(
      [{ midi: 60, tick: 0, length: PPQ, velocity: 96, cycle: 0 }],
      BAR_TICKS * 2,
      96
    )
  )
  t.deepEqual(events.at(-1), { tick: BAR_TICKS * 2, bytes: [0xff, 0x2f, 0] })
})

test('a note ringing past the end of the loop stops there', (t) => {
  const { events } = readMidi(
    loopToMidi(
      [
        {
          midi: 67,
          tick: BAR_TICKS - PPQ,
          length: PPQ * 4,
          velocity: 96,
          cycle: 0,
        },
      ],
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

test('makes the folder it writes to when it is not there yet', (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'tpiano-midi-'))
  try {
    const folder = path.join(directory, 'exports', 'new')
    const file = writeNewFile(folder, 'tpiano-loop', '.mid', Buffer.from('a'))
    t.is(file, path.join(folder, 'tpiano-loop.mid'))
    t.is(fs.readFileSync(file, 'utf8'), 'a')
  } finally {
    fs.rmSync(directory, { recursive: true, force: true })
  }
})

test('writes how hard each note was struck as its velocity', (t) => {
  const { events } = readMidi(
    loopToMidi(
      [
        { midi: 60, tick: 0, length: PPQ, velocity: 120, cycle: 0 },
        { midi: 62, tick: PPQ, length: PPQ, velocity: 80, cycle: 0 },
      ],
      BAR_TICKS,
      96
    )
  )
  t.deepEqual(
    events
      .filter((event) => event.bytes[0] === 0x90)
      .map((event) => event.bytes.slice(1)),
    [
      [60, 120],
      [62, 80],
    ]
  )
})

test('a loop played with another sound is saved with its General MIDI program', (t) => {
  const { events } = readMidi(
    loopToMidi(
      [{ midi: 60, tick: 0, length: PPQ, velocity: 96, cycle: 0 }],
      BAR_TICKS,
      96,
      { selected: { name: 'organ' } }
    )
  )
  t.deepEqual(
    events.find((event) => event.bytes[0] === 0xc0)?.bytes,
    [0xc0, 16]
  )
})

test('each sound in the loop has a channel of its own, in the order first played', (t) => {
  const decoded = decodeMidi(
    loopToMidi(
      [
        {
          midi: 60,
          tick: 0,
          length: PPQ,
          velocity: 96,
          cycle: 0,
          sound: { name: 'pad' },
        },
        { midi: 64, tick: PPQ, length: PPQ, velocity: 96, cycle: 0 },
        {
          midi: 67,
          tick: PPQ * 2,
          length: PPQ,
          velocity: 96,
          cycle: 1,
          sound: { name: 'sampled', set: 'hum', mode: 'pitched' },
        },
        {
          midi: 72,
          tick: PPQ * 3,
          length: PPQ,
          velocity: 96,
          cycle: 1,
          sound: { name: 'pad' },
        },
      ],
      BAR_TICKS,
      120,
      { selected: { name: 'organ' } }
    )
  )
  // One track, like a take, with each sound on its own channel.
  t.is(decoded.format, 0)
  // The pad on channel 1, the organ the keys play for the note with no sound
  // of its own on channel 2, and the set on channel 3 as the piano.
  t.deepEqual(
    decoded.tracks.map((track) => [
      track.channel,
      track.program,
      track.notes.map((note) => note.note),
    ]),
    [
      [0, 89, [60, 72]],
      [1, 16, [64]],
      [2, 0, [67]],
    ]
  )
})

test('a loop in 3/4 is written in 3/4, and one in 4/4 in 4/4', (t) => {
  const notes = [{ midi: 60, tick: 0, length: PPQ, velocity: 96, cycle: 0 }]
  const waltz = decodeMidi(
    loopToMidi(notes, 2 * 3 * PPQ, 90, { beatsPerBar: 3 })
  )
  t.deepEqual(waltz.timeSignature, [3, 4])
  t.is(waltz.end, 2 * 3 * PPQ)
  t.deepEqual(
    decodeMidi(loopToMidi(notes, BAR_TICKS, 90)).timeSignature,
    [4, 4]
  )
})

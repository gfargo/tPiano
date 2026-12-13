import test from 'ava'
import { Take, TAKE_TICKS_PER_BEAT, takeToMidi } from '../take.js'
import { readMidi } from './helpers.js'

const clock = () => {
  const time = { now: 1000 }
  return { time, now: () => time.now }
}

test('a take starts at its first note and keeps when each note played', (t) => {
  const { time, now } = clock()
  const take = new Take(now)
  t.false(take.started)
  time.now = 5000
  take.noteOn(60, 80)
  t.true(take.started)
  time.now = 5250
  take.noteOn(64, 120)
  time.now = 5500
  take.noteOff(60)
  time.now = 6000
  take.noteOff(64)
  t.deepEqual(take.finish(), [
    { midi: 60, velocity: 80, start: 0, length: 500 },
    { midi: 64, velocity: 120, start: 250, length: 750 },
  ])
})

test('striking a sounding note again ends it first', (t) => {
  const { time, now } = clock()
  const take = new Take(now)
  take.noteOn(60, 80)
  time.now += 300
  take.noteOn(60, 120)
  time.now += 100
  take.noteOff(60)
  t.deepEqual(take.finish(), [
    { midi: 60, velocity: 80, start: 0, length: 300 },
    { midi: 60, velocity: 120, start: 300, length: 100 },
  ])
})

test('notes still sounding end when the take does', (t) => {
  const { time, now } = clock()
  const take = new Take(now)
  take.noteOn(48, 80)
  time.now += 2000
  take.noteOff(99)
  t.deepEqual(take.finish(), [
    { midi: 48, velocity: 80, start: 0, length: 2000 },
  ])
})

test('a take with nothing played has no notes', (t) => {
  t.deepEqual(new Take(clock().now).finish(), [])
})

test('writes a take as a type-0 file timed to the millisecond', (t) => {
  const { header, events } = readMidi(
    takeToMidi([
      { midi: 60, velocity: 80, start: 0, length: 500 },
      { midi: 67, velocity: 120, start: 1001, length: 0.2 },
    ])
  )
  t.deepEqual(header, {
    tag: 'MThd',
    format: 0,
    tracks: 1,
    division: TAKE_TICKS_PER_BEAT,
  })
  // 120 bpm is 500 000 microseconds a beat.
  t.deepEqual(
    events.find((event) => event.bytes[1] === 0x51)?.bytes,
    [0xff, 0x51, 3, 0x07, 0xa1, 0x20]
  )
  t.deepEqual(events.find((event) => event.bytes[0] === 0xc0)?.bytes, [0xc0, 0])
  // At 120 bpm and 480 ticks a beat, a millisecond is 0.96 ticks.
  t.deepEqual(
    events.filter((event) => event.bytes[0]! < 0xa0),
    [
      { tick: 0, bytes: [0x90, 60, 80] },
      { tick: 480, bytes: [0x80, 60, 0] },
      { tick: 961, bytes: [0x90, 67, 120] },
      // Every note lasts at least a tick.
      { tick: 962, bytes: [0x80, 67, 0] },
    ]
  )
})

test('a take at the loop tempo keeps its notes where they were played', (t) => {
  const { events } = readMidi(
    takeToMidi([{ midi: 60, velocity: 80, start: 1000, length: 625 }], 96)
  )
  // At 96 bpm a beat is 625 ms.
  t.deepEqual(
    events.filter((event) => event.bytes[0]! < 0xa0),
    [
      { tick: 768, bytes: [0x90, 60, 80] },
      { tick: 1248, bytes: [0x80, 60, 0] },
    ]
  )
})

test('a take played with another sound is saved with its General MIDI program', (t) => {
  const { events } = readMidi(
    takeToMidi([{ midi: 60, velocity: 80, start: 0, length: 500 }], 96, 89)
  )
  t.deepEqual(
    events.find((event) => event.bytes[0] === 0xc0)?.bytes,
    [0xc0, 89]
  )
})

test('a take keeps the sound each note was played on', (t) => {
  const { time, now } = clock()
  const take = new Take(now)
  take.noteOn(60, 80, 0)
  time.now += 500
  take.noteOff(60)
  take.noteOn(64, 80, 4)
  time.now += 500
  t.deepEqual(take.finish(), [
    { midi: 60, velocity: 80, start: 0, length: 500, program: 0 },
    { midi: 64, velocity: 80, start: 500, length: 500, program: 4 },
  ])
})

test('a take on several sounds gives each its own channel and program', (t) => {
  const { header, events } = readMidi(
    takeToMidi([
      { midi: 60, velocity: 80, start: 0, length: 500, program: 0 },
      { midi: 64, velocity: 80, start: 500, length: 500, program: 4 },
      { midi: 67, velocity: 80, start: 1000, length: 500, program: 0 },
    ])
  )
  t.like(header, { format: 0, tracks: 1 })
  t.deepEqual(
    events
      .filter((event) => event.bytes[0]! >= 0xc0 && event.bytes[0]! < 0xd0)
      .map(({ bytes }) => bytes),
    [
      [0xc0, 0],
      [0xc1, 4],
    ]
  )
  // The piano's notes on channel 1, the electric piano's on channel 2.
  t.deepEqual(
    events
      .filter((event) => event.bytes[0]! < 0xa0)
      .map(({ tick, bytes }) => [tick, bytes[0], bytes[1]]),
    [
      [0, 0x90, 60],
      [480, 0x80, 60],
      [480, 0x91, 64],
      [960, 0x81, 64],
      [960, 0x90, 67],
      [1440, 0x80, 67],
    ]
  )
})

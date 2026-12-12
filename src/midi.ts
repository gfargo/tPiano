import { Buffer } from 'node:buffer'
import fs from 'node:fs'
import path from 'node:path'
import { PPQ, type LoopNote } from './looper.js'

/**
Velocity for every note: the keyboard can't tell how hard a key was hit.
*/
const VELOCITY = 96

const variableLength = (value: number): number[] => {
  const bytes = [value & 0x7f]
  let rest = value >> 7
  while (rest > 0) {
    bytes.unshift((rest & 0x7f) | 0x80)
    rest >>= 7
  }

  return bytes
}

/**
One pass of the loop as a type-0 Standard MIDI File: a piano on channel 1,
the tempo, 4/4 time, and an end exactly one loop long so a DAW can loop it.
Notes that ring past the end are cut there.
*/
export const loopToMidi = (
  notes: readonly LoopNote[],
  loopTicks: number,
  tempo: number
): Uint8Array => {
  const microseconds = Math.round(60_000_000 / tempo)
  const name = [...Buffer.from('tPiano', 'utf8')]
  const events: Array<{ tick: number; order: number; bytes: number[] }> = [
    { tick: 0, order: 0, bytes: [0xff, 0x03, name.length, ...name] },
    {
      tick: 0,
      order: 0,
      bytes: [
        0xff,
        0x51,
        0x03,
        (microseconds >> 16) & 0xff,
        (microseconds >> 8) & 0xff,
        microseconds & 0xff,
      ],
    },
    { tick: 0, order: 0, bytes: [0xff, 0x58, 0x04, 4, 2, 24, 8] },
    // Acoustic Grand Piano.
    { tick: 0, order: 0, bytes: [0xc0, 0] },
  ]
  for (const note of notes) {
    const start = Math.min(Math.round(note.tick), loopTicks - 1)
    const end = Math.min(
      loopTicks,
      start + Math.max(1, Math.round(note.length))
    )
    events.push(
      { tick: start, order: 2, bytes: [0x90, note.midi & 0x7f, VELOCITY] },
      { tick: end, order: 1, bytes: [0x80, note.midi & 0x7f, 0] }
    )
  }

  events.sort((a, b) =>
    a.tick === b.tick ? a.order - b.order : a.tick - b.tick
  )
  events.push({ tick: loopTicks, order: 3, bytes: [0xff, 0x2f, 0x00] })
  const data: number[] = []
  let last = 0
  for (const event of events) {
    data.push(...variableLength(event.tick - last), ...event.bytes)
    last = event.tick
  }

  const header = Buffer.alloc(14)
  header.write('MThd', 0)
  header.writeUInt32BE(6, 4)
  header.writeUInt16BE(0, 8)
  header.writeUInt16BE(1, 10)
  header.writeUInt16BE(PPQ, 12)
  const trackHeader = Buffer.alloc(8)
  trackHeader.write('MTrk', 0)
  trackHeader.writeUInt32BE(data.length, 4)
  return Buffer.concat([header, trackHeader, Buffer.from(data)])
}

/**
Write `bytes` to `<name><extension>` in `directory`, or `<name>-2<extension>`
and so on when that is taken: never over a file that is already there. Returns the
path written.
*/
export const writeNewFile = (
  directory: string,
  name: string,
  extension: string,
  bytes: Uint8Array
): string => {
  for (let count = 1; ; count++) {
    const file = path.join(
      directory,
      `${name}${count === 1 ? '' : `-${count}`}${extension}`
    )
    try {
      fs.writeFileSync(file, bytes, { flag: 'wx' })
      return file
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') {
        throw error
      }
    }
  }
}

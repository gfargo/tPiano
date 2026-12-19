import { Buffer } from 'node:buffer'
import { saveSliceSet, type SliceKind } from '@gfargo/tsoundkit/slices'
import type { Clock, Sink, Timers } from '@gfargo/tsoundkit/stream'
import {
  retempo,
  type SyncChange,
  type SyncGrid,
  type SyncRole,
} from '@gfargo/tsoundkit/sync'
import type { NoteSound } from '../audio/note-sound.js'
import type { LoopEngine } from '../looper.js'
import type { BeatLink } from '../sync.js'

/**
A clock that only moves when a test says so, and timers that never fire on
their own: tests call `pump()` themselves.
*/
export class FakeTime {
  time = 0
  readonly clock: Clock = () => this.time
  readonly timers: Timers = {
    set: () => 0,
    clear() {
      // Nothing to clear.
    },
    repeat: () => 0,
    clearRepeat() {
      // Nothing to clear.
    },
  }
}

/**
A sink that keeps everything written to it, as stereo float frames.
*/
export class RecordingSink implements Sink {
  readonly left: number[] = []
  readonly right: number[] = []
  closed = false
  finished = false

  write(chunk: Uint8Array): boolean {
    const view = new DataView(chunk.buffer, chunk.byteOffset, chunk.byteLength)
    for (let offset = 0; offset + 3 < chunk.byteLength; offset += 4) {
      this.left.push(view.getInt16(offset, true) / 32_767)
      this.right.push(view.getInt16(offset + 2, true) / 32_767)
    }

    return true
  }

  onDrain(): void {
    // Never blocks.
  }

  close(): void {
    this.closed = true
  }

  finish(): void {
    this.finished = true
  }

  /**
  Left plus right: one level per frame, whatever the pan.
  */
  get mono(): number[] {
    return this.left.map((value, index) => value + this.right[index]!)
  }
}

/**
A loud sine wave: the worst case for clicks, since cutting it off anywhere
but a zero crossing jumps.
*/
export const sine = (
  frequency: number,
  seconds: number,
  sampleRate: number,
  level = 0.8
): Float32Array =>
  Float32Array.from(
    { length: Math.round(seconds * sampleRate) },
    (_, index) =>
      level * Math.sin((2 * Math.PI * frequency * index) / sampleRate)
  )

/**
The biggest jump between neighbouring samples: a click shows up as a jump
far bigger than the sound itself ever makes.
*/
export const biggestJump = (samples: ArrayLike<number>): number => {
  let biggest = 0
  for (let index = 1; index < samples.length; index++) {
    biggest = Math.max(biggest, Math.abs(samples[index]! - samples[index - 1]!))
  }

  return biggest
}

export type Scheduled = { midi: number; on: number; off: number }

/**
The fake engine's rate: at 60 bpm a tick is exactly 100 frames.
*/
const ENGINE_RATE = 9600

/**
A loop engine whose frames move only when a test renders them.
*/
export class FakeEngine implements LoopEngine {
  readonly sampleRate = ENGINE_RATE
  frame = 0
  onBlock: ((from: number, to: number) => void) | undefined
  notes: Scheduled[] = []
  /**
  How hard each scheduled note plays, in the order of `notes`.
  */
  velocities: number[] = []
  clicks: Array<{ frame: number; accent: boolean }> = []
  /**
  The sound each scheduled note plays on, in the order of `notes`.
  */
  sounds: Array<NoteSound | undefined> = []
  silenced = 0
  silencedNotes: number[] = []
  /**
  The sound of each note in `silencedNotes`.
  */
  silencedSounds: Array<NoteSound | undefined> = []

  // As tSoundKit's loop engine has it.
  // eslint-disable-next-line max-params
  scheduleNote(
    midi: number,
    on: number,
    off: number,
    velocity: number,
    sound?: NoteSound
  ): void {
    this.notes.push({ midi, on, off })
    this.velocities.push(velocity)
    this.sounds.push(sound)
  }

  scheduleClick(frame: number, accent: boolean): void {
    this.clicks.push({ frame, accent })
  }

  silenceLoop(): void {
    this.silenced++
  }

  silenceLoopNote(midi: number, sound?: NoteSound): void {
    this.silencedNotes.push(midi)
    this.silencedSounds.push(sound)
  }

  /**
  Render `frames` more frames, in blocks like the real output's.
  */
  advance(frames: number, block = 110): void {
    const end = this.frame + frames
    while (this.frame < end) {
      const to = Math.min(end, this.frame + block)
      this.onBlock?.(this.frame, to)
      this.frame = to
    }
  }

  /**
  Move on to an exact frame.
  */
  advanceTo(frame: number): void {
    this.advance(frame - this.frame)
  }

  notesFor(midi: number): Scheduled[] {
    return this.notes.filter((note) => note.midi === midi)
  }
}

/**
Where a fake link's clock is at frame 0, in seconds.
*/
export const LINK_START = 1000

/**
A link that keeps what it's told. As the leader, a tempo set here comes back
as a change from this app, as tSoundKit's does.
*/
export class FakeLink implements BeatLink {
  grid: SyncGrid
  now = LINK_START
  apps: string[]
  readonly tempos: number[] = []
  closed = false
  private readonly listeners = new Set<(change: SyncChange) => void>()

  constructor(
    public role: SyncRole,
    grid: Partial<SyncGrid> = {},
    apps: string[] = []
  ) {
    this.grid = {
      tempo: 60,
      beatsPerBar: 4,
      anchor: LINK_START + 0.53,
      ...grid,
    }
    this.apps = apps
  }

  setTempo(tempo: number): void {
    this.tempos.push(tempo)
    if (this.role === 'leader') {
      this.change(tempo, 'tpiano')
    }
  }

  onChange(listener: (change: SyncChange) => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  close(): void {
    this.closed = true
  }

  /**
  Apps joined or left, or this one took over.
  */
  announce(apps: string[], role: SyncRole = this.role): void {
    this.apps = apps
    this.role = role
    for (const listener of this.listeners) {
      listener({
        grid: this.grid,
        reason: role === 'leader' ? 'leader' : 'apps',
      })
    }
  }

  /**
  Another app changes the tempo at `time` on the link's clock.
  */
  change(tempo: number, app: string, time = LINK_START): void {
    this.grid = retempo(this.grid, tempo, time)
    for (const listener of this.listeners) {
      listener({ grid: this.grid, reason: 'tempo', app })
    }
  }
}

/**
Read back the events of a type-0 MIDI file, as tPiano writes them.
*/
export const readMidi = (data: Uint8Array) => {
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

export type TestSet = {
  /**
  Each slice's pitch in Hz, one slice each: a sine a third of a second
  long.
  */
  frequencies: readonly number[]
  kind?: SliceKind
  notes?: ReadonlyArray<number | undefined>
  level?: number
  /**
  Each slice's own level, in place of `level`.
  */
  levels?: readonly number[]
  sampleRate?: number
}

/**
Save a sample set of sines into `directory`, as tSampler would. Returns its
folder name.
*/
export const saveTestSet = (
  directory: string,
  name: string,
  {
    frequencies,
    kind,
    notes,
    level = 0.8,
    levels = [],
    sampleRate = 22_050,
  }: TestSet
): string => {
  const length = Math.round(sampleRate / 3)
  const data = new Float32Array(length * frequencies.length)
  for (const [index, frequency] of frequencies.entries()) {
    data.set(
      sine(frequency, 1 / 3, sampleRate, levels[index] ?? level),
      index * length
    )
  }

  const markers = frequencies.slice(1).map((_, index) => (index + 1) * length)
  return saveSliceSet(
    name,
    { data, sampleRate, trim: { start: 0, end: data.length }, markers },
    { directory, kind, notes }
  ).name
}

/**
The pitch of a sound from how often it crosses zero, in Hz.
*/
export const pitchOf = (samples: ArrayLike<number>, sampleRate: number) => {
  let crossings = 0
  for (let index = 1; index < samples.length; index++) {
    if (samples[index - 1]! < 0 !== samples[index]! < 0) {
      crossings++
    }
  }

  return (crossings / 2 / samples.length) * sampleRate
}

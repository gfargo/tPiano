import { Buffer } from 'node:buffer'
import type { ScheduledNote } from '@gfargo/tsoundkit/looper'
import { saveSliceSet, type SliceKind } from '@gfargo/tsoundkit/slices'
import type { SyncGrid, SyncRole } from '@gfargo/tsoundkit/sync'
import { FakeSyncLink, sine } from '@gfargo/tsoundkit/testing'
import type { NoteSound } from '../audio/note-sound.js'
import type { LoopEngine } from '../looper.js'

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

  /**
  A fake engine whose frames run at `sampleRate`: by default 9600, where a
  tick at 60 bpm is exactly 100 frames.
  */
  constructor(readonly sampleRate: number = ENGINE_RATE) {}

  // As tSoundKit's loop engine has it, in its object form.
  scheduleNote({
    midi,
    on,
    off,
    velocity,
    sound,
  }: ScheduledNote<NoteSound>): void {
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
A fake link as tPiano's tests have it: this app is `tpiano`, the clock stands
at `LINK_START` and the grid is 60 bpm in 4 with a bar a little after it,
unless `grid` says otherwise.
*/
export const fakeLink = (
  role: SyncRole,
  grid: Partial<SyncGrid> = {},
  apps: string[] = []
) =>
  new FakeSyncLink({
    role,
    grid: { tempo: 60, beatsPerBar: 4, anchor: LINK_START + 0.53, ...grid },
    apps,
    self: 'tpiano',
    now: LINK_START,
  })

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
The pitch of a sound from how often it crosses zero, in Hz: the half turns
from its first crossing to its last, so where the stretch starts and ends
doesn't count, at any rate.
*/
export const pitchOf = (samples: ArrayLike<number>, sampleRate: number) => {
  let crossings = 0
  let first = -1
  let last = -1
  for (let index = 1; index < samples.length; index++) {
    if (samples[index - 1]! < 0 === samples[index]! < 0) {
      continue
    }

    crossings++
    if (first < 0) {
      first = index
    }

    last = index
  }

  return crossings < 2 ? 0 : ((crossings - 1) / 2 / (last - first)) * sampleRate
}

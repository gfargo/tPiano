import fs from 'node:fs'
import path from 'node:path'
import { Limiter } from '@gfargo/tsoundkit/dsp'
import type { SampledInstrument } from '@gfargo/tsoundkit/instrument'
import { encodeWav, Pcm16Encoder, resample } from '@gfargo/tsoundkit/wav'
import { CHANNELS, Mixer } from './audio/mixer.js'
import {
  noteGain,
  panFor,
  RESTRIKE_FADE,
  SAMPLE_RATE,
  soundNote,
  type NoteSamples,
} from './audio/output.js'
import { PIANO_RATE, pianoNote } from './audio/piano.js'
import {
  playedSound,
  soundKey,
  type NoteSound,
  type SetLookup,
} from './audio/note-sound.js'
import { SOUND_RELEASES, type SoundName } from './audio/sounds.js'
import { MIN_LENGTH, PPQ } from './looper.js'

/**
A loop to write to a file: its notes, its length in ticks and its tempo.
*/
export type LoopToExport = {
  notes: ReadonlyArray<{
    midi: number
    tick: number
    length: number
    velocity: number
    sound?: NoteSound
  }>
  loopTicks: number
  tempo: number
}

/**
Where the piano's notes come from: its sample files.
*/
export type PianoSamples = Pick<NoteSamples, 'sound'>

/**
How a loop is rendered: the rate, the sample set the `sampled` sound
plays for notes without a sound of their own, the sample sets notes were
played on, each at its own rate (converted when that isn't the render's),
and how long notes take to die away, in seconds, in place of each sound's
own. A note on a set `sets` doesn't have plays on the piano.
*/
export type RenderOptions = {
  sampleRate?: number
  sampled?: SampledInstrument
  sets?: SetLookup
  release?: number
}

/**
The built-in piano, made in memory: what the sample files hold, rung out.
For when there are no sample files to hand.
*/
export const BUILT_IN_PIANO: PianoSamples = (() => {
  const made = new Map<string, Float32Array | undefined>()
  return {
    sound(midi, sampleRate) {
      const key = `${midi} ${sampleRate}`
      if (!made.has(key)) {
        const note = pianoNote(midi)
        made.set(
          key,
          note && sampleRate !== PIANO_RATE
            ? resample(note, PIANO_RATE, sampleRate)
            : note
        )
      }

      return made.get(key)
    },
  }
})()

/**
The longest WAV export, in seconds. The whole file is held in memory while
it's written, so a longer one could use more than a computer has.
*/
export const MAX_WAV_SECONDS = 20 * 60

/**
How long one pass of the loop plays, in seconds.
*/
export const loopSeconds = (
  loop: Pick<LoopToExport, 'loopTicks' | 'tempo'>
): number => ((loop.loopTicks / PPQ) * 60) / loop.tempo

/**
Why the loop is too long to write as a WAV file, or undefined.
*/
export const wavLengthProblem = (
  loop: Pick<LoopToExport, 'loopTicks' | 'tempo'>
): string | undefined => {
  const seconds = loopSeconds(loop)
  return seconds <= MAX_WAV_SECONDS
    ? undefined
    : `Too long for a WAV file: ${Math.ceil(seconds / 60)} minutes, and the most is ${MAX_WAV_SECONDS / 60}`
}

/**
Frames rendered between pauses: a few hundredths of a second's work, so the
app keeps playing and drawing while it exports.
*/
const SLICE_FRAMES = 4096

/**
Frames mixed at a time. The mixer hears of notes a block ahead, as in
playback, so a busy loop doesn't count against its voice cap all at once.
*/
const BLOCK_FRAMES = 512

/**
Render one pass of the loop, plus the ring of its last notes, a slice at a
time, yielding between slices. Each note is played as the loop plays it:
the same sound, level, pan and release. `sound` is for notes without a
sound of their own.
*/
function* renderSlices(
  loop: LoopToExport,
  sound: SoundName,
  samples: PianoSamples,
  {
    sampleRate = SAMPLE_RATE,
    sampled,
    sets = () => undefined,
    release: releaseSetting,
  }: RenderOptions
): Generator<void, Float32Array> {
  const framesPerTick = (sampleRate * 60) / (loop.tempo * PPQ)
  const queue: Array<{
    midi: number
    group: string
    on: number
    off: number
    velocity: number
    release: number
    samples: Float32Array
    loopFrom: number | undefined
  }> = []
  // The file lasts the loop, or until the last note has died away.
  let frames = Math.round(loop.loopTicks * framesPerTick)
  // Each key's note on each sound is made once, and the first time it comes
  // up it may be made from scratch: a pause after each, so playing goes on.
  const made = new Map<string, ReturnType<typeof soundNote>>()
  for (const { midi, tick, length, velocity, sound: own } of loop.notes) {
    const played = playedSound(own, { name: sound, sampled }, sets)
    // Notes on one sound cut each other off, as in the loop; notes on two
    // sounds both play.
    const group = `${own ? soundKey(own) : 'keys'} ${midi}`
    if (!made.has(group)) {
      made.set(
        group,
        soundNote(played.name, midi, sampleRate, {
          samples,
          sampled: played.sampled,
        })
      )
      yield
    }

    const note = made.get(group)
    if (!note) {
      continue
    }

    const release = releaseSetting ?? SOUND_RELEASES[played.name]
    const releaseFrames = Math.ceil(release * sampleRate)

    const on = Math.round(tick * framesPerTick)
    const off = Math.round(
      (tick + Math.max(length, MIN_LENGTH)) * framesPerTick
    )
    queue.push({
      midi,
      group,
      on,
      off,
      velocity,
      release,
      samples: note.samples,
      loopFrom: note.loopFrom,
    })
    const released = off + releaseFrames
    frames = Math.max(
      frames,
      note.loopFrom === undefined
        ? Math.min(on + note.samples.length, released)
        : released
    )
  }

  queue.sort((a, b) => a.on - b.on)
  const mixer = new Mixer(sampleRate)
  // Limit as playback does, and drop the limiter's look-ahead from the start
  // so the first note is still on frame 0.
  const limiter = new Limiter({ sampleRate, channels: CHANNELS })
  const { latency } = limiter
  const audio = new Float32Array(frames * CHANNELS)
  const total = frames + latency
  let next = 0
  for (let from = 0; from < total; from += SLICE_FRAMES) {
    const sliceEnd = Math.min(from + SLICE_FRAMES, total)
    for (let block = from; block < sliceEnd; block += BLOCK_FRAMES) {
      const count = Math.min(BLOCK_FRAMES, sliceEnd - block)
      while (next < queue.length && queue[next]!.on < block + count) {
        const note = queue[next++]!
        const voice = mixer.play(note.samples, note.on, {
          group: note.group,
          gain: noteGain(note.velocity),
          pan: panFor(note.midi),
          replaceFade: RESTRIKE_FADE,
          loopFrom: note.loopFrom,
        })
        if (voice) {
          mixer.releaseVoice(voice, note.off, note.release)
        }
      }

      const mixed = limiter.process(mixer.render(count))
      // The block is the audio from `latency` frames earlier.
      const skip = Math.min(count, Math.max(0, latency - block))
      audio.set(
        mixed.subarray(skip * CHANNELS),
        (block + skip - latency) * CHANNELS
      )
    }

    yield
  }

  return audio
}

/**
Render the loop, then encode it as a 16-bit WAV file a slice at a time,
yielding between slices.
*/
function* wavSlices(
  loop: LoopToExport,
  sound: SoundName,
  samples: PianoSamples,
  options: RenderOptions
): Generator<void, Uint8Array> {
  const { sampleRate = SAMPLE_RATE } = options
  const rendering = renderSlices(loop, sound, samples, options)
  let rendered = rendering.next()
  while (!rendered.done) {
    yield
    rendered = rendering.next()
  }

  const audio = rendered.value
  // An empty file's header, its sizes then set for the audio that follows.
  const header = encodeWav(new Float32Array(0), sampleRate, CHANNELS)
  const bytes = new Uint8Array(header.length + audio.length * 2)
  bytes.set(header)
  const view = new DataView(bytes.buffer)
  view.setUint32(4, bytes.length - 8, true)
  // The data chunk's size ends the header.
  view.setUint32(header.length - 4, audio.length * 2, true)
  // One encoder carries its dither on from slice to slice, so the file is
  // the same as `encodeWav` makes in one go.
  const encoder = new Pcm16Encoder()
  const step = SLICE_FRAMES * CHANNELS
  for (let from = 0; from < audio.length; from += step) {
    yield
    bytes.set(
      encoder.encode(audio.subarray(from, from + step)),
      header.length + from * 2
    )
  }

  return bytes
}

/**
Run a slice generator to its end at once.
*/
const finish = <T>(slices: Generator<void, T>): T => {
  for (;;) {
    const { done, value } = slices.next()
    if (done) {
      return value
    }
  }
}

/**
Wait for whatever else is due, such as drawing the screen and playing.
*/
const breathe = async () =>
  new Promise<void>((resolve) => {
    setImmediate(resolve)
  })

/**
One pass of the loop as interleaved stereo, plus the ring of its last notes,
at `sampleRate`: each note on its own sound, and on `sound` if it has none.
*/
export const renderLoop = (
  loop: LoopToExport,
  sound: SoundName,
  samples: PianoSamples,
  options: RenderOptions = {}
): Float32Array => finish(renderSlices(loop, sound, samples, options))

/**
One pass of the loop, plus the ring of its last notes, as a 16-bit stereo
WAV file.
*/
export const loopToWav = (
  loop: LoopToExport,
  sound: SoundName,
  samples: PianoSamples,
  options: RenderOptions = {}
): Uint8Array => finish(wavSlices(loop, sound, samples, options))

/**
`loopToWav` a second of audio at a time, letting the app draw and play in
between.
*/
export const loopToWavInSlices = async (
  loop: LoopToExport,
  sound: SoundName,
  samples: PianoSamples,
  {
    pause = breathe,
    ...options
  }: RenderOptions & { pause?: () => Promise<void> } = {}
): Promise<Uint8Array> => {
  const slices = wavSlices(loop, sound, samples, options)
  for (;;) {
    const { done, value } = slices.next()
    if (done) {
      return value
    }

    // eslint-disable-next-line no-await-in-loop -- one slice at a time
    await pause()
  }
}

export type ExportFormat = 'wav' | 'mid'

/**
The format a file name asks for, or undefined when tPiano can't write it.
*/
export const exportFormat = (file: string): ExportFormat | undefined => {
  const match = /\.(?<extension>wav|mid)$/iv.exec(file)
  return match?.groups?.['extension']?.toLowerCase() as ExportFormat | undefined
}

/**
The first of `base`, `base-2`, `base-3`, ... for which no file with any of
the `extensions` (with their dots) is in `directory` yet, so the MIDI and WAV
files of one save share a name and never write over another save's.
*/
export const freeBase = (
  directory: string,
  base: string,
  extensions: readonly string[],
  exists: (file: string) => boolean = fs.existsSync
): string => {
  const free = (candidate: string) =>
    extensions.every(
      (extension) => !exists(path.join(directory, `${candidate}${extension}`))
    )
  if (free(base)) {
    return base
  }

  let count = 2
  while (!free(`${base}-${count}`)) {
    count++
  }

  return `${base}-${count}`
}

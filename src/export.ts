import { Limiter } from '@gfargo/tsoundkit/dsp'
import type { SampledInstrument } from '@gfargo/tsoundkit/instrument'
import { resample } from '@gfargo/tsoundkit/wav'
import {
  finishSlices,
  wavInSlices,
  type SliceWork,
} from '@gfargo/tsoundkit/wav-export'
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
How long one pass of the loop plays, in seconds.
*/
export const loopSeconds = (
  loop: Pick<LoopToExport, 'loopTicks' | 'tempo'>
): number => ((loop.loopTicks / PPQ) * 60) / loop.tempo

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

@yields How far the render has got, from 0 to 1, once the notes are made.
*/
export function* renderSlices(
  loop: LoopToExport,
  sound: SoundName,
  samples: PianoSamples,
  {
    sampleRate = SAMPLE_RATE,
    sampled,
    sets = () => undefined,
    release: releaseSetting,
  }: RenderOptions
): SliceWork<Float32Array> {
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

    yield sliceEnd / total
  }

  return audio
}

/**
One pass of the loop as interleaved stereo, plus the ring of its last notes,
at `sampleRate`: each note on its own sound, and on `sound` if it has none.
*/
export const renderLoop = (
  loop: LoopToExport,
  sound: SoundName,
  samples: PianoSamples,
  options: RenderOptions = {}
): Float32Array => finishSlices(renderSlices(loop, sound, samples, options))

/**
One pass of the loop, plus the ring of its last notes, as a 16-bit stereo
WAV file.
*/
export const loopToWav = (
  loop: LoopToExport,
  sound: SoundName,
  samples: PianoSamples,
  options: RenderOptions = {}
): Uint8Array =>
  finishSlices(
    wavInSlices(renderSlices(loop, sound, samples, options), {
      sampleRate: options.sampleRate ?? SAMPLE_RATE,
      channels: CHANNELS,
      sliceFrames: SLICE_FRAMES,
    })
  )

/**
The file formats tPiano writes.
*/
export type ExportFormat = 'wav' | 'mid'

/**
The format a file name asks for, or undefined when tPiano can't write it.
*/
export const exportFormat = (file: string): ExportFormat | undefined => {
  const match = /\.(?<extension>wav|mid)$/iv.exec(file)
  return match?.groups?.['extension']?.toLowerCase() as ExportFormat | undefined
}

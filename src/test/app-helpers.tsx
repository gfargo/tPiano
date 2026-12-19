import { render } from 'ink-testing-library'
import React from 'react'
import type { SampledInstrument } from '@gfargo/tsoundkit/instrument'
import { eventually, kittyKey } from '@gfargo/tsoundkit/testing'
import { renderSized as renderSizedElement } from '@gfargo/tsoundkit/testing/ink'
import App, { type AppProps } from '../app.js'
import {
  DEFAULT_SAMPLE_RATE,
  type NoteOutput,
  type OutputEvents,
} from '../audio/output.js'
import type { SoundName } from '../audio/sounds.js'
import type { KeptLoop } from '../loop-file.js'
import { BAR_TICKS, type LoopEngine } from '../looper.js'
import { pitchOf } from './helpers.js'

/*
Rendering the app and the fake output its tests play into.
*/

/**
Whether the app is reading its keys yet. Ink listens on stdin once `useInput`
has started, in the same pass that starts the app's other effects, so a key
written before then would be lost.
*/
export const reading = async (stdin: {
  listenerCount(event: string): number
}) => eventually(() => stdin.listenerCount('readable') > 0)

/**
Show the app that the terminal reports key releases, as one with key events
does from its first key up, once it reads keys. Until the app has seen a
release or a repeat it takes presses as plain characters and lets each key go
about half a second after it was struck, so a test that holds a key for
longer than that, as a busy machine can, would see it let go on its own.
N is the pedal, which plays nothing by itself.
*/
export const reportReleases = async (stdin: {
  listenerCount(event: string): number
  write(data: string): void
}) => {
  if (!(await reading(stdin))) {
    return false
  }

  stdin.write(kittyKey('n')) // N down: the pedal
  stdin.write(kittyKey('n', 'release')) // N up
  return true
}

/**
Notices last a minute here: on a busy machine other tests can hold up the
event loop for longer than the usual 4 s, and a notice would fade before
the test looks. A test of fading passes its own `noticeMs`.
*/
export const renderApp = (props: AppProps = {}): ReturnType<typeof render> =>
  render(<App noticeMs={60_000} {...props} />)

export const recordingOutput = (
  kind: NoteOutput['kind'] = 'stream',
  loopEngine?: LoopEngine
) => {
  const events: string[] = []
  // How hard each note was struck, in the order of its "on" event.
  const velocities: Array<number | undefined> = []
  // Every sound the app set, in order.
  const sounds: SoundName[] = []
  // Every sample set the app gave it, by its lowest key, in order.
  const sampled: Array<number | undefined> = []
  // For each time the app got notes ready, the lowest key of the sample set
  // the output had then.
  const prepared: Array<number | undefined> = []
  // The notes the app got ready each time, in the order it asked for them.
  const preparedNotes: number[][] = []
  // Each set heard in the picker, by its pitch in Hz, and each stop.
  const previews: Array<number | 'stop'> = []
  // How loud each set heard in the picker peaks, in the same order.
  const previewPeaks: number[] = []
  let listener: OutputEvents = {}
  let listening = false
  const output: NoteOutput = {
    loopEngine,
    kind,
    name: kind === 'file' ? 'afplay' : 'sox',
    canDamp: kind !== 'file',
    // A file player has only the piano's own files.
    ...(kind !== 'file' && {
      setSound(sound: SoundName) {
        sounds.push(sound)
      },
      setSampled(instrument: SampledInstrument | undefined) {
        sampled.push(instrument?.lowest)
      },
      prepare(notes: readonly number[]) {
        prepared.push(sampled.at(-1))
        preparedNotes.push([...notes])
      },
      preview(sound: Float32Array | undefined) {
        previews.push(
          sound
            ? Math.round(pitchOf(sound, DEFAULT_SAMPLE_RATE) / 10) * 10
            : 'stop'
        )
        let loudest = 0
        for (const value of sound ?? []) {
          loudest = Math.max(loudest, Math.abs(value))
        }

        if (sound) {
          previewPeaks.push(loudest)
        }
      },
    }),
    listen(next) {
      listener = next
      listening = true
      return () => undefined
    },
    noteOn(midi, velocity) {
      events.push(`on ${midi}`)
      velocities.push(velocity)
    },
    noteOff(midi) {
      events.push(`off ${midi}`)
    },
    stopAll() {
      events.push('all off')
    },
    close() {
      // Nothing to close.
    },
  }
  return {
    events,
    velocities,
    sounds,
    sampled,
    prepared,
    preparedNotes,
    previews,
    previewPeaks,
    output,
    /**
    Whether the app has started listening to the output's events.
    */
    listening: () => listening,
    end(midi: number) {
      listener.noteEnd?.(midi)
    },
    problem(text: string) {
      listener.problem?.(text)
    },
    notice(text: string) {
      listener.notice?.(text)
    },
  }
}

/**
The app drawn in a window of a given size.
*/
export const renderSized = (props: AppProps, columns: number, rows: number) =>
  renderSizedElement(<App {...props} />, columns, rows)

/**
Whether the header shows the pedal down: it names the pedal only then.
*/
export const pedalDown = (frame = ''): boolean =>
  frame
    .split('\n')
    .some((line) => line.includes('octave') && line.includes('sustain'))

/**
A loop engine whose clock moves only when a test says so.
*/
export const fakeLoopEngine = (): LoopEngine & {
  advance(frames: number): void
  clicks: number
} => {
  const engine = {
    sampleRate: 9600,
    frame: 0,
    clicks: 0,
    onBlock: undefined as LoopEngine['onBlock'],
    scheduleNote() {
      // Not heard in these tests.
    },
    scheduleClick() {
      engine.clicks++
    },
    silenceLoop() {
      // Nothing to silence.
    },
    silenceLoopNote() {
      // Nothing to silence.
    },
    advance(frames: number) {
      engine.onBlock?.(engine.frame, engine.frame + frames)
      engine.frame += frames
    },
  }
  return engine
}

export const LAST_LOOP: KeptLoop = {
  tempo: 110,
  quantize: 'off',
  click: false,
  beatsPerBar: 4,
  loopTicks: BAR_TICKS * 2,
  layers: [
    [
      { midi: 60, tick: 0, length: 96, velocity: 80 },
      { midi: 64, tick: 192, length: 96, velocity: 80 },
    ],
    [{ midi: 67, tick: 384, length: 96, velocity: 80 }],
  ],
}

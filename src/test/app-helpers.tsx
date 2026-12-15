import { render } from 'ink-testing-library'
import React from 'react'
import type { SampledInstrument } from '@gfargo/tsoundkit/instrument'
import App, { type AppProps } from '../app.js'
import type { NoteOutput, OutputEvents } from '../audio/output.js'
import type { SoundName } from '../audio/sounds.js'
import type { LoopEngine } from '../looper.js'

/*
Rendering the app and the fake output its tests play into.
*/

export const delay = async (ms: number) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms)
  })

const POLL_MS = 10

/**
Whether `check` comes true within `ms`, counted as the time the test's own
timers asked for rather than by the clock. On a busy machine every timer
comes late, the app's own timers and renders with them: polls a few hundred
milliseconds apart can use up seconds of the clock before the app has had
its turn, so a deadline on the clock runs out first.
*/
export const eventually = async (
  check: () => boolean | undefined,
  ms = 2000
) => {
  for (let waited = 0; !check() && waited < ms; waited += POLL_MS) {
    // eslint-disable-next-line no-await-in-loop
    await delay(POLL_MS)
  }

  return check() === true
}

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
Space is the pedal, which plays nothing by itself.
*/
export const reportReleases = async (stdin: {
  listenerCount(event: string): number
  write(data: string): void
}) => {
  if (!(await reading(stdin))) {
    return false
  }

  stdin.write('\u{1B}[32u') // Space down
  stdin.write('\u{1B}[32;1:3u') // Space up
  return true
}

export const renderApp = (props: AppProps = {}): ReturnType<typeof render> =>
  render(<App {...props} />)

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

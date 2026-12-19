import test from 'ava'
import { fitHeader } from '@gfargo/tsoundkit/header'
import { pianoHeader } from '../app.js'
import type { NoteOutput } from '../audio/output.js'
import { renderSized } from './app-helpers.js'

const delay = async (ms: number) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms)
  })

const POLL_MS = 10

/**
Whether `check` comes true within `ms` of the test's own timers, as in the
app's tests.
*/
const eventually = async (check: () => boolean | undefined, ms = 2000) => {
  for (let waited = 0; !check() && waited < ms; waited += POLL_MS) {
    // eslint-disable-next-line no-await-in-loop
    await delay(POLL_MS)
  }

  return check() === true
}

/**
A streaming player that plays nothing, with every sound.
*/
const quietOutput = (): NoteOutput => ({
  kind: 'stream',
  name: 'sox',
  canDamp: true,
  setSound() {
    // Not heard in these tests.
  },
  listen: () => () => undefined,
  noteOn() {
    // Not heard.
  },
  noteOff() {
    // Not heard.
  },
  stopAll() {
    // Not heard.
  },
  close() {
    // Nothing to close.
  },
})

const STREAM = { kind: 'stream', name: 'sox' } as const
const STATE = {
  octave: 4,
  sustain: false,
  taking: 'off',
  sound: 'piano',
  muted: false,
  output: STREAM,
} as const

/**
The header's line at a width, as text.
*/
const line = (
  options: Partial<Parameters<typeof pianoHeader>[0]>,
  width: number
): string =>
  fitHeader(pianoHeader({ ...STATE, ...options }), width)
    .map((part) => part.text)
    .join('  ')

test('the header shows only what is unusual', (t) => {
  // A working player, the pedal up and the piano say nothing.
  t.is(line({}, 80), 'tPiano  octave 4')
  t.is(line({ sustain: true }, 80), 'tPiano  octave 4  sustain')
  t.is(line({ taking: 'waiting' }, 80), 'tPiano  octave 4  ○ take')
  t.is(line({ muted: true }, 80), 'tPiano  octave 4  muted')
  t.false(line({}, 80).includes('releases'))
})

test('the header never leaves out a sound problem', (t) => {
  const none = {
    kind: 'silent',
    name: 'none',
    soundState: { noPlayer: true },
  } as const
  const off = {
    kind: 'silent',
    name: 'off',
    soundState: { off: true },
  } as const
  t.is(line({ output: none }, 80), 'tPiano  octave 4  sound: no player')
  t.is(line({ output: off }, 80), 'tPiano  octave 4  sound: off')
  t.is(
    line(
      {
        output: {
          kind: 'file',
          name: 'afplay',
          soundState: { player: 'afplay', looseTiming: true },
        },
      },
      80
    ),
    'tPiano  octave 4  sound: afplay (loose timing)'
  )
  // The title goes, and then the problem takes its short form, before it
  // would be left out.
  t.is(
    line({ output: none, taking: 'recording' }, 30),
    'octave 4  ● take  no player'
  )
  // Off but muted, when tFx would still hear it; with no send, being muted
  // is no news.
  t.is(
    line({ output: off, muted: true, sends: true }, 80),
    'tPiano  octave 4  sound: off  muted'
  )
  t.is(line({ output: off, muted: true }, 80), 'tPiano  octave 4  sound: off')
})

test('the header says sound failed when every player tried did not start', (t) => {
  const failed = {
    kind: 'silent',
    name: 'none',
    soundState: { failed: true },
  } as const
  t.is(line({ output: failed }, 80), 'tPiano  octave 4  sound: failed')
})

test('the header names the player that gave up', (t) => {
  const gaveUp = {
    kind: 'stream',
    name: 'stopped',
    soundState: { player: 'sox', failed: true },
  } as const
  t.is(line({ output: gaveUp }, 80), 'tPiano  octave 4  sound: sox failed')
})

test('a narrow header shortens the sound, then drops the title', (t) => {
  const state = { taking: 'recording', sound: 'electric-piano' } as const
  // "tPiano  octave 4  ● take  electric piano" is 40.
  t.is(line(state, 40), 'tPiano  octave 4  ● take  electric piano')
  t.is(line(state, 39), 'tPiano  octave 4  ● take  e-piano')
  t.is(line(state, 32), 'octave 4  ● take  e-piano')
  // A sample set goes by its name, with "sampled" where it fits.
  const sampled = { sound: 'sampled', sampled: { name: 'hum' } } as const
  t.is(line(sampled, 80), 'tPiano  octave 4  hum (sampled)')
  t.is(line(sampled, 30), 'tPiano  octave 4  hum')
})

test('a tempo tPiano cannot play shows as out of time, and stays', (t) => {
  const drifting = {
    sync: {
      link: { role: 'follower', apps: ['tband', 'tpiano'] },
      inTime: false,
    },
  } as unknown as Partial<Parameters<typeof pianoHeader>[0]>
  t.is(line(drifting, 80), 'tPiano  octave 4  sync: out of time')
  t.is(line(drifting, 30), 'tPiano  octave 4  sync: drift')
})

test('the tFx link goes first, then the sync status', (t) => {
  const linked = {
    fx: { look: 'Dub', linked: true },
    sync: { link: { role: 'follower', apps: ['tband', 'tpiano'] } },
  } as unknown as Partial<Parameters<typeof pianoHeader>[0]>
  t.is(line(linked, 80), 'tPiano  octave 4  sync: following tband  → tFx Dub')
  t.is(line(linked, 46), 'tPiano  octave 4  sync: following tband  → tFx')
  t.is(line(linked, 44), 'tPiano  octave 4  sync: following tband')
  t.is(line(linked, 30), 'tPiano  octave 4  sync: follow')
  t.is(line(linked, 20), 'tPiano  octave 4')
})

test('at the smallest window the header shows the octave, pedal, take and sound', async (t) => {
  const { lastFrame, stdin, unmount } = renderSized(
    { output: quietOutput(), sound: 'electric-piano' },
    44,
    12
  )
  t.true(await eventually(() => stdin.listenerCount('readable') > 0))
  stdin.write('\u{1B}[99u') // C down: a take
  t.true(
    await eventually(() =>
      lastFrame()
        ?.split('\n', 1)[0]
        ?.includes('octave 4  ○ take  electric piano')
    )
  )
  unmount()
})

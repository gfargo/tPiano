import path from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'ava'
import { AudioStream } from '@gfargo/tsoundkit/stream'
import { FakeTime, RecordingSink } from '@gfargo/tsoundkit/testing'
import { Mixer } from '../audio/mixer.js'
import { LEAD, SAMPLE_RATE, StreamOutput } from '../audio/output.js'
import { SampleLibrary } from '../audio/samples.js'
import { ACCENT_VELOCITY } from '../notes.js'

/*
The piano as it is played, through the real mixer, the stream's limiter and
its 16-bit encoder, on a fake clock: what the player would be sent.
*/

const assets = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  'assets',
  'piano-sounds'
)

type Press = { at: number; notes: number[]; hold: number }

const play = (presses: Press[], seconds: number) => {
  const time = new FakeTime()
  const sink = new RecordingSink()
  const mixer = new Mixer(SAMPLE_RATE)
  const stream = new AudioStream({
    renderer: mixer,
    sampleRate: SAMPLE_RATE,
    name: 'test',
    sink,
    lead: LEAD,
    clock: time.clock,
    timers: time.timers,
  })
  const samples = new SampleLibrary(assets)
  const output = new StreamOutput({
    samples,
    mixer,
    stream,
    clock: time.clock,
  })
  const events = presses
    .flatMap(({ at, notes, hold }) => [
      { at, on: true, notes },
      { at: at + hold, on: false, notes },
    ])
    .toSorted((a, b) => a.at - b.at)
  // Each note is made before it is played, as the app gets the keys ready.
  for (const { notes } of presses) {
    for (const midi of notes) {
      samples.sound(midi, SAMPLE_RATE)
    }
  }

  let rendering = 0
  const step = 0.005
  for (let tick = 0; tick * step < seconds; tick++) {
    time.time = tick * step
    while (events.length > 0 && events[0]!.at <= time.time + 1e-9) {
      const { on, notes } = events.shift()!
      for (const midi of notes) {
        if (on) {
          output.noteOn(midi, ACCENT_VELOCITY)
        } else {
          output.noteOff(midi)
        }
      }
    }

    const started = performance.now()
    stream.pump()
    rendering += performance.now() - started
  }

  output.close()
  return { left: sink.left, rendering }
}

/**
Frames where the wave turns harder than anything around it: the second
difference more than six times its spread over the 20 ms around, and big
enough to hear. A note's own hammer is a sharp turn too, so the first 50 ms
after each strike are left out.
*/
const clicksIn = (samples: number[], strikes: number[]): number[] => {
  const turns = samples.map((value, index) =>
    index < 2
      ? 0
      : Math.abs(value - 2 * samples[index - 1]! + samples[index - 2]!)
  )
  const sums = [0]
  for (const turn of turns) {
    sums.push(sums.at(-1)! + turn * turn)
  }

  const window = Math.round(0.02 * SAMPLE_RATE)
  const hammer = Math.round(0.05 * SAMPLE_RATE)
  const clicks: number[] = []
  for (const [index, turn] of turns.entries()) {
    if (strikes.some((strike) => index >= strike && index < strike + hammer)) {
      continue
    }

    const from = Math.max(0, index - window)
    const to = Math.min(turns.length, index + window)
    const spread = Math.sqrt(
      (sums[to]! - sums[from]! - turn * turn) / (to - from - 1)
    )
    if (turn > 0.02 && turn > 6 * spread) {
      clicks.push(index)
    }
  }

  return clicks
}

const strikesOf = (presses: Press[]): number[] =>
  presses.map(({ at }) => Math.round((at + LEAD) * SAMPLE_RATE))

const TEN = [36, 43, 48, 52, 55, 60, 64, 67, 72, 76]

test('a held note plays out with no clicks', (t) => {
  const presses = [{ at: 0.1, notes: [60], hold: 10 }]
  const { left } = play(presses, 11)
  t.deepEqual(clicksIn(left, strikesOf(presses)), [])
})

test('a chord of ten struck hard is limited, never clipped', (t) => {
  const presses = [{ at: 0.1, notes: TEN, hold: 2 }]
  const { left } = play(presses, 3)
  const peak = Math.max(...left.map((value) => Math.abs(value)))
  // The limiter's ceiling, and well short of full scale.
  t.true(peak <= 0.9, `${peak}`)
  t.true(peak > 0.5, `${peak}`)
  t.deepEqual(clicksIn(left, strikesOf(presses)), [])
})

test('a chord struck again while it dies away has no clicks', (t) => {
  // Let go, then struck again inside the release, five times over.
  const presses = [0.1, 0.6, 1.1, 1.6, 2.1].map((at) => ({
    at,
    notes: TEN,
    hold: 0.4,
  }))
  const { left } = play(presses, 3.5)
  t.deepEqual(clicksIn(left, strikesOf(presses)), [])
})

test('mixing ten notes takes a small part of the time they play for', (t) => {
  const presses = [0.1, 0.6, 1.1, 1.6, 2.1].map((at) => ({
    at,
    notes: TEN,
    hold: 0.4,
  }))
  const seconds = 3.5
  const { rendering } = play(presses, seconds)
  // The stream renders every 5 ms; a render that took most of that would
  // leave the player short. Generous, for a slow CI machine.
  t.true(rendering / 1000 < seconds * 0.25, `${rendering} ms`)
})

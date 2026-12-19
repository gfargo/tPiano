import path from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'ava'
import { AudioStream } from '@gfargo/tsoundkit/stream'
import { FakeTime, RecordingSink } from '@gfargo/tsoundkit/testing'
import { Mixer } from '../audio/mixer.js'
import { LEAD, SAMPLE_RATES, StreamOutput } from '../audio/output.js'
import { SampleLibrary } from '../audio/samples.js'
import { ACCENT_VELOCITY } from '../notes.js'

/*
The piano as it is played, through the real mixer, the stream's limiter and
its 16-bit encoder, on a fake clock: what the player would be sent. Each
test runs at every rate the sampleRate setting takes.
*/

const assets = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  'assets',
  'piano-sounds'
)

type Press = { at: number; notes: number[]; hold: number }

const play = (presses: Press[], seconds: number, rate: number) => {
  const time = new FakeTime()
  const sink = new RecordingSink()
  const mixer = new Mixer(rate)
  const stream = new AudioStream({
    renderer: mixer,
    sampleRate: rate,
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
      samples.sound(midi, rate)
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
const clicksIn = (
  samples: number[],
  strikes: number[],
  rate: number
): number[] => {
  const turns = samples.map((value, index) =>
    index < 2
      ? 0
      : Math.abs(value - 2 * samples[index - 1]! + samples[index - 2]!)
  )
  const sums = [0]
  for (const turn of turns) {
    sums.push(sums.at(-1)! + turn * turn)
  }

  const window = Math.round(0.02 * rate)
  const hammer = Math.round(0.05 * rate)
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

const strikesOf = (presses: Press[], rate: number): number[] =>
  presses.map(({ at }) => Math.round((at + LEAD) * rate))

const TEN = [36, 43, 48, 52, 55, 60, 64, 67, 72, 76]

for (const rate of SAMPLE_RATES) {
  test(`the click check finds a note cut off, at ${rate} Hz`, (t) => {
    // A sine cut off at its peak, a quarter of a second in.
    const cut = Math.round((0.25 + 1 / 4 / 440) * rate)
    const samples = Array.from({ length: rate }, (_, index) =>
      index < cut ? 0.3 * Math.sin((2 * Math.PI * 440 * index) / rate) : 0
    )
    const at = clicksIn(samples, [], rate)
    t.true(at.length > 0)
    t.true(
      at.every((index) => Math.abs(index - cut) < 0.002 * rate),
      at.join(', ')
    )
  })

  test(`a held note plays out with no clicks, at ${rate} Hz`, (t) => {
    const presses = [{ at: 0.1, notes: [60], hold: 10 }]
    const { left } = play(presses, 11, rate)
    t.deepEqual(clicksIn(left, strikesOf(presses, rate), rate), [])
  })

  test(`a chord of ten struck hard is limited, never clipped, at ${rate} Hz`, (t) => {
    const presses = [{ at: 0.1, notes: TEN, hold: 2 }]
    const { left } = play(presses, 3, rate)
    const peak = Math.max(...left.map((value) => Math.abs(value)))
    // The limiter's ceiling, and well short of full scale.
    t.true(peak <= 0.9, `${peak}`)
    t.true(peak > 0.5, `${peak}`)
    t.deepEqual(clicksIn(left, strikesOf(presses, rate), rate), [])
  })

  test(`a chord struck again while it dies away has no clicks, at ${rate} Hz`, (t) => {
    // Let go, then struck again inside the release, five times over.
    const presses = [0.1, 0.6, 1.1, 1.6, 2.1].map((at) => ({
      at,
      notes: TEN,
      hold: 0.4,
    }))
    const { left } = play(presses, 3.5, rate)
    t.deepEqual(clicksIn(left, strikesOf(presses, rate), rate), [])
  })

  test(`mixing ten notes takes a small part of the time they play for, at ${rate} Hz`, (t) => {
    const presses = [0.1, 0.6, 1.1, 1.6, 2.1].map((at) => ({
      at,
      notes: TEN,
      hold: 0.4,
    }))
    const seconds = 3.5
    const { rendering } = play(presses, seconds, rate)
    // The stream renders every 5 ms; a render that took most of that would
    // leave the player short. Generous, for a slow CI machine.
    t.true(rendering / 1000 < seconds * 0.25, `${rendering} ms`)
  })
}

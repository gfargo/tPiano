import test from 'ava'
import { render } from 'ink-testing-library'
import React from 'react'
import type { CalibrationEngine } from '../audio/output.js'
import Calibrate, {
  CLICKS,
  type CalibrationResult,
} from '../components/calibrate.js'

const delay = async (ms: number) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms)
  })

const eventually = async (check: () => boolean | undefined, ms = 2000) => {
  const end = Date.now() + ms
  while (!check() && Date.now() < end) {
    // eslint-disable-next-line no-await-in-loop
    await delay(10)
  }

  return check() === true
}

/**
A clock that moves only when the test says so, and the clicks put on it.
*/
class FakeClock implements CalibrationEngine {
  time = 10
  get delay(): number {
    return 0.002
  }

  readonly clicks: Array<{ time: number; accent: boolean }> = []
  cancelled = 0

  now(): number {
    return this.time
  }

  clickAt(time: number, accent: boolean): void {
    this.clicks.push({ time, accent })
  }

  cancel(): void {
    this.cancelled++
  }
}

const setup = (
  engine: CalibrationEngine | undefined = new FakeClock(),
  { noEngine = false } = {}
) => {
  const saved: number[] = []
  const results: CalibrationResult[] = []
  const app = render(
    <Calibrate
      engine={noEngine ? undefined : engine}
      file="/config/tpiano/settings.json"
      tick={5}
      save={(latency) => {
        saved.push(latency)
        return undefined
      }}
      onDone={(result) => {
        results.push(result)
      }}
    />
  )
  return { ...app, saved, results }
}

/**
Tap Space on each counted click, `late` seconds after it.
*/
const tapAlong = async (
  clock: FakeClock,
  stdin: { write: (data: string) => void },
  late: (index: number) => number | undefined
) => {
  const counted = clock.clicks.slice(CLICKS.leadIn)
  for (const [index, click] of counted.entries()) {
    const gap = late(index)
    if (gap === undefined) {
      continue
    }

    clock.time = click.time + gap
    stdin.write(' ')
    // eslint-disable-next-line no-await-in-loop
    await delay(5)
  }

  clock.time = clock.clicks.at(-1)!.time + 1
}

test('plays a few bars of clicks, accented on the bar', async (t) => {
  const clock = new FakeClock()
  const { lastFrame, unmount } = setup(clock)
  t.true(await eventually(() => lastFrame()?.includes('Tap Space')))
  t.is(clock.clicks.length, CLICKS.leadIn + CLICKS.beats)
  t.deepEqual(
    clock.clicks.slice(0, 5).map((click) => click.accent),
    [true, false, false, false, true]
  )
  // Time to read the screen first.
  t.true(clock.clicks[0]!.time > clock.time + 1)
  t.true(lastFrame()?.includes('first 4 clicks are to find the beat'))
  unmount()
})

test('saves the typical gap between the clicks and the taps', async (t) => {
  const clock = new FakeClock()
  const { lastFrame, stdin, saved, results, unmount } = setup(clock)
  await delay(20)
  // About 80 ms late, a little uneven, with one stray tap left out.
  await tapAlong(clock, stdin, (index) =>
    index === 3 ? 0.4 : 0.08 + (index % 3) * 0.004
  )
  t.true(await eventually(() => lastFrame()?.includes('Latency 82 ms')))
  // Nothing is saved until Enter.
  t.deepEqual(saved, [])
  t.true(
    lastFrame()?.includes('Enter saves it to /config/tpiano/settings.json')
  )
  stdin.write('\r')
  // The time inside tPiano is taken off.
  t.true(await eventually(() => saved.length > 0))
  t.deepEqual(saved, [0.082])
  t.true(await eventually(() => results.length > 0))
  t.deepEqual(results, [
    { result: 'saved', latency: 0.082, problem: undefined },
  ])
  unmount()
})

test('Esc after measuring goes on without saving', async (t) => {
  const clock = new FakeClock()
  const { lastFrame, stdin, saved, results, unmount } = setup(clock)
  await delay(20)
  await tapAlong(clock, stdin, (index) => 0.08 + (index % 3) * 0.004)
  t.true(await eventually(() => lastFrame()?.includes('Latency ')))
  t.true(lastFrame()?.includes('Esc skips'))
  stdin.write('\u{1B}')
  t.true(await eventually(() => results.length > 0))
  t.deepEqual(results, [{ result: 'skipped' }])
  t.deepEqual(saved, [])
  unmount()
})

test('too few taps are named, and nothing is saved', async (t) => {
  const clock = new FakeClock()
  const { lastFrame, stdin, saved, results, unmount } = setup(clock)
  await delay(20)
  await tapAlong(clock, stdin, (index) => (index < 3 ? 0.08 : undefined))
  t.true(
    await eventually(() =>
      lastFrame()?.includes('Only 3 taps landed near a click')
    )
  )
  t.true(lastFrame()?.includes('Nothing was saved'))
  t.deepEqual(saved, [])
  stdin.write('\r')
  t.true(await eventually(() => results.length > 0))
  t.deepEqual(results, [{ result: 'skipped' }])
  unmount()
})

test('no taps at all says to tap Space', async (t) => {
  const clock = new FakeClock()
  const { lastFrame, unmount } = setup(clock)
  await delay(20)
  clock.time = clock.clicks.at(-1)!.time + 1
  t.true(await eventually(() => lastFrame()?.includes('No taps came in')))
  unmount()
})

test('R measures again with new clicks', async (t) => {
  const clock = new FakeClock()
  const { lastFrame, stdin, unmount } = setup(clock)
  await delay(20)
  clock.time = clock.clicks.at(-1)!.time + 1
  t.true(await eventually(() => lastFrame()?.includes('No taps came in')))
  stdin.write('r')
  t.true(await eventually(() => lastFrame()?.includes('Tap Space')))
  t.is(clock.clicks.length, 2 * (CLICKS.leadIn + CLICKS.beats))
  unmount()
})

test('two taps in one read count as two', async (t) => {
  const clock = new FakeClock()
  const { lastFrame, stdin, unmount } = setup(clock)
  t.true(await eventually(() => lastFrame()?.includes('0 taps')))
  stdin.write('  ') // Two taps before the next frame
  t.true(await eventually(() => lastFrame()?.includes('2 taps')))
  unmount()
})

test('Enter skips the check, and Ctrl+C quits', async (t) => {
  const clock = new FakeClock()
  const first = setup(clock)
  await delay(20)
  first.stdin.write('\r')
  t.true(await eventually(() => first.results.length > 0))
  t.deepEqual(first.results, [{ result: 'skipped' }])
  // The clicks still to come don't play on into tPiano.
  t.is(clock.cancelled, 1)
  first.unmount()
  const second = setup()
  await delay(20)
  second.stdin.write('\u{3}')
  t.true(await eventually(() => second.results.length > 0))
  t.deepEqual(second.results, [{ result: 'quit' }])
  second.unmount()
})

test('without a streaming player, it says the check needs one', async (t) => {
  const { lastFrame, unmount } = setup(undefined, { noEngine: true })
  t.true(
    await eventually(() =>
      lastFrame()?.includes('needs a player that streams audio')
    )
  )
  t.true(lastFrame()?.includes('Enter starts tPiano'))
  unmount()
})

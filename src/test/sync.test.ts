import test from 'ava'
import type { SyncGrid, SyncRole } from '@gfargo/tsoundkit/sync'
import type { FrameClock } from '../audio/output.js'
import { BAR_TICKS, Looper, PPQ } from '../looper.js'
import { LoopSync, syncStatus } from '../sync.js'
import { FakeEngine, FakeLink, LINK_START } from './helpers.js'

/**
The fake engine runs at 9600 frames a second: at 60 bpm a beat is 9600
frames and a bar 38 400.
*/
const RATE = 9600
const BEAT = PPQ * 100
const BAR = BAR_TICKS * 100
/**
Frame 0 is due at 1000 s on the link's clock and heard 70 ms later.
*/
const START = LINK_START
const DELAY = 0.07

const fakeClock = (): FrameClock => ({
  heardAt: (frame) => START + frame / RATE + DELAY,
  frameHeardAt: (time) => (time - START - DELAY) * RATE,
})

const setup = (
  role: SyncRole = 'leader',
  grid: Partial<SyncGrid> = {},
  tempo = 60
) => {
  const engine = new FakeEngine()
  const looper = new Looper(engine, { tempo })
  const link = new FakeLink(role, grid)
  const clock = fakeClock()
  const remote: Array<[number, string | undefined]> = []
  const sync = new LoopSync({
    link,
    clock,
    looper,
    onTempo(next, app) {
      remote.push([next, app])
    },
  })
  return { engine, looper, link, clock, sync, remote }
}

/**
Grid bars from `from` up to `to`, as times on the link's clock rounded to
the millisecond.
*/
const gridBars = (grid: SyncGrid, from: number, to: number): number[] => {
  const bar = (grid.beatsPerBar * 60) / grid.tempo
  const bars: number[] = []
  for (
    let time = grid.anchor + Math.ceil((from - grid.anchor) / bar) * bar;
    time < to;
    time += bar
  ) {
    bars.push(Math.round(time * 1000) / 1000)
  }

  return bars
}

/**
When the accented clicks are heard, rounded to the millisecond.
*/
const accentTimes = (engine: FakeEngine, clock: FrameClock): number[] =>
  engine.clicks
    .filter((click) => click.accent)
    .map((click) => Math.round(clock.heardAt(click.frame) * 1000) / 1000)

/**
Count in, play `midi` 3000 frames (0.31 s) after the grid's second bar, and
close a one-bar loop. Returns the frame the loop starts on.
*/
const recordOnGrid = (engine: FakeEngine, looper: Looper, midi = 60) => {
  looper.record()
  // The grid bar at 1000.53 s is heard from frame 4416.
  const loopStart = 4416 + BAR
  engine.advanceTo(loopStart + 3000)
  const handle = looper.noteStart(midi)
  engine.advance(1000)
  looper.noteEnd(handle)
  engine.advanceTo(loopStart + BAR - 500)
  looper.record()
  return loopStart
}

test('following, tPiano takes the grid tempo and passes nothing back', (t) => {
  const { looper, link } = setup('follower', { tempo: 123.4 }, 96)
  t.is(looper.tempo, 123.4)
  t.deepEqual(link.tempos, [])
})

test('the count-in waits for the grid bar, as heard after the latency', (t) => {
  const { engine, looper, link, clock } = setup()
  looper.record()
  t.is(looper.state, 'armed')
  engine.advance(3 * BAR)
  // The first bar after 1000.07 s, the time frame 0 is heard, plus the
  // lead: 1000.53 s, which is heard from frame (0.53 - 0.07) * 9600.
  t.is(engine.clicks[0]?.frame, 4416)
  t.true(engine.clicks[0]?.accent)
  t.is(engine.clicks[1]?.frame, 4416 + BEAT)
  t.deepEqual(
    accentTimes(engine, clock),
    gridBars(link.grid, START, clock.heardAt(engine.frame))
  )
})

test('the first note starts the loop on the nearest grid bar', (t) => {
  const { engine, looper } = setup()
  const loopStart = recordOnGrid(engine, looper)
  t.is(looper.loopTicks, BAR_TICKS)
  engine.advanceTo(loopStart + 3 * BAR)
  // Played 30 ticks into the bar, it plays back there on every pass.
  t.deepEqual(
    engine.notesFor(60).map((note) => note.on),
    [loopStart + BAR + 3000, loopStart + 2 * BAR + 3000]
  )
})

test('a first note played just before a grid bar starts the loop on it', (t) => {
  const { engine, looper } = setup()
  looper.record()
  const bar = 4416 + BAR
  engine.advanceTo(bar - 1000)
  const handle = looper.noteStart(60)
  engine.advance(500)
  looper.noteEnd(handle)
  engine.advanceTo(bar + BAR - 1500)
  looper.record()
  engine.advanceTo(bar + 3 * BAR)
  // Ten ticks early, it folds round to the end of the one-bar loop.
  t.deepEqual(
    engine.notesFor(60).map((note) => note.on),
    [bar + BAR - 1000, bar + 2 * BAR - 1000, bar + 3 * BAR - 1000]
  )
})

test('playing a loop again starts on the next grid bar', (t) => {
  const { engine, looper, clock, link } = setup()
  recordOnGrid(engine, looper)
  looper.playStop()
  t.is(looper.state, 'stopped')
  engine.advance(12_345)
  const from = engine.frame
  engine.notes = []
  looper.playStop()
  engine.advance(2 * BAR)
  const [next] = gridBars(
    link.grid,
    clock.heardAt(from) + 0.1,
    clock.heardAt(from) + 5
  )
  const first = engine.notesFor(60)[0]!
  t.is(Math.round(clock.heardAt(first.on - 3000) * 1000) / 1000, next!)
})

test("another app's tempo is taken without being passed back", (t) => {
  const { looper, link, remote } = setup('follower')
  link.change(72, 'tdrums')
  t.is(looper.tempo, 72)
  t.deepEqual(link.tempos, [])
  t.deepEqual(remote, [[72, 'tdrums']])
})

test('a tempo set here goes to the other apps once', (t) => {
  const leading = setup('leader')
  leading.looper.setTempo(100)
  // The leader hears its own change back, and leaves it.
  t.deepEqual(leading.link.tempos, [100])
  t.deepEqual(leading.remote, [])
  t.is(leading.looper.tempo, 100)

  const following = setup('follower')
  following.looper.tap(0)
  following.looper.tap(RATE / 2)
  t.deepEqual(following.link.tempos, [120])
})

test('the status says who leads and who else is playing', (t) => {
  t.is(
    syncStatus(new FakeLink('leader', {}, ['tpiano'])),
    'Sync: leading, no other apps yet'
  )
  t.is(
    syncStatus(new FakeLink('leader', {}, ['tpiano', 'tdrums', 'tband'])),
    'Sync: leading (tdrums, tband)'
  )
  t.is(
    syncStatus(new FakeLink('follower', {}, ['tdrums', 'tpiano'])),
    'Sync: following tdrums'
  )
})

test('let go of, the looper keeps its own time again', (t) => {
  const { looper, link, sync } = setup()
  sync.dispose()
  t.is(looper.grid, undefined)
  looper.setTempo(80)
  t.deepEqual(link.tempos, [])
})

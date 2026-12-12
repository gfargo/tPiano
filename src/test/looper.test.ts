import test from 'ava'
import { BAR_TICKS, Looper, PPQ, type LoopEngine } from '../looper.js'

/**
At 9600 frames a second and 60 bpm, a tick is exactly 100 frames, a beat
9600 and a bar 38 400, which keeps the expected frames easy to read.
*/
const RATE = 9600
const TICK = 100
const BEAT = PPQ * TICK
const BAR = BAR_TICKS * TICK

type Scheduled = { midi: number; on: number; off: number }

class FakeEngine implements LoopEngine {
  readonly sampleRate = RATE
  frame = 0
  onBlock: ((from: number, to: number) => void) | undefined
  notes: Scheduled[] = []
  clicks: Array<{ frame: number; accent: boolean }> = []
  silenced = 0

  scheduleNote(midi: number, on: number, off: number): void {
    this.notes.push({ midi, on, off })
  }

  scheduleClick(frame: number, accent: boolean): void {
    this.clicks.push({ frame, accent })
  }

  silenceLoop(): void {
    this.silenced++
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

const newLooper = () => {
  const engine = new FakeEngine()
  const looper = new Looper(engine)
  looper.setTempo(60)
  return { engine, looper }
}

/**
Count in, play `midi` on the first beat for `held` frames, and close a
one-bar loop a little before the bar ends. Returns the loop's first frame.
*/
const recordOneBar = (
  engine: FakeEngine,
  looper: Looper,
  midi = 60,
  held = 1000
): number => {
  looper.record()
  // The count-in starts 10 ms (96 frames) after Enter.
  const firstBeat = engine.frame + 96
  engine.advanceTo(firstBeat + BEAT + 200)
  const handle = looper.noteStart(midi)
  const loopStart = firstBeat + BEAT
  engine.advance(held)
  looper.noteEnd(handle)
  engine.advanceTo(loopStart + BAR - 500)
  looper.record()
  return loopStart
}

test('starts with the tempo, grid and click it is given', (t) => {
  const looper = new Looper(new FakeEngine(), {
    tempo: 300,
    quantize: '1/8',
    metronome: false,
  })
  t.is(looper.tempo, 240)
  t.is(looper.quantize, '1/8')
  t.false(looper.metronome)
  const plain = new Looper(new FakeEngine())
  t.is(plain.tempo, 96)
  t.is(plain.quantize, 'off')
  t.true(plain.metronome)
})

test('counts in with a click on every beat, accented on the bar', (t) => {
  const { engine, looper } = newLooper()
  looper.record()
  t.is(looper.state, 'armed')
  engine.advance(5 * BEAT)
  t.deepEqual(
    engine.clicks.map((click) => click.frame - 96),
    [0, BEAT, 2 * BEAT, 3 * BEAT, 4 * BEAT]
  )
  t.deepEqual(
    engine.clicks.map((click) => click.accent),
    [true, false, false, false, true]
  )
})

test('the first note starts the loop on the click it was played near', (t) => {
  const { engine, looper } = newLooper()
  const loopStart = recordOneBar(engine, looper)
  t.is(looper.loopTicks, BAR_TICKS)
  // Enter closes the first loop and keeps recording on top.
  t.is(looper.state, 'overdub')
  t.is(looper.layerCount, 1)
  engine.advanceTo(loopStart + 2 * BAR)
  // Played 2 ticks after the click, held for 10 ticks.
  t.deepEqual(engine.notesFor(60), [
    { midi: 60, on: loopStart + BAR + 200, off: loopStart + BAR + 1200 },
  ])
})

test('a note played well away from a click starts the loop on the note', (t) => {
  const { engine, looper } = newLooper()
  looper.record()
  const firstBeat = engine.frame + 96
  const played = firstBeat + BEAT + BEAT / 2
  engine.advanceTo(played)
  const handle = looper.noteStart(62)
  engine.advance(500)
  looper.noteEnd(handle)
  engine.advanceTo(played + 2 * BAR + 300)
  looper.record()
  t.is(looper.loopTicks, 2 * BAR_TICKS)
  engine.advanceTo(played + 5 * BAR)
  // Enter came 3 ticks late, so the first repeat is played at once.
  t.deepEqual(
    engine.notesFor(62).map((note) => note.on - played),
    [2 * BAR + 300, 4 * BAR]
  )
})

test('the loop keeps repeating', (t) => {
  const { engine, looper } = newLooper()
  const loopStart = recordOneBar(engine, looper)
  engine.advanceTo(loopStart + 4 * BAR)
  t.deepEqual(
    engine.notesFor(60).map((note) => note.on - loopStart),
    [BAR + 200, 2 * BAR + 200, 3 * BAR + 200]
  )
})

test('an overdubbed note plays from the next pass, not twice in its own', (t) => {
  const { engine, looper } = newLooper()
  const loopStart = recordOneBar(engine, looper)
  engine.advanceTo(loopStart + BAR + 2 * BEAT)
  const handle = looper.noteStart(64)
  engine.advance(BEAT)
  looper.noteEnd(handle)
  engine.advanceTo(loopStart + 2 * BAR)
  t.deepEqual(engine.notesFor(64), [])
  // The pass ended, so the overdub became a layer of its own.
  t.is(looper.layerCount, 2)
  engine.advanceTo(loopStart + 3 * BAR)
  t.deepEqual(engine.notesFor(64), [
    {
      midi: 64,
      on: loopStart + 2 * BAR + 2 * BEAT,
      off: loopStart + 2 * BAR + 3 * BEAT,
    },
  ])
})

test('Enter stops overdubbing and the loop plays on', (t) => {
  const { engine, looper } = newLooper()
  const loopStart = recordOneBar(engine, looper)
  engine.advanceTo(loopStart + BAR + BEAT)
  looper.record()
  t.is(looper.state, 'playing')
  t.is(looper.noteStart(67), undefined)
  engine.advanceTo(loopStart + 3 * BAR)
  t.deepEqual(engine.notesFor(67), [])
  t.is(engine.notesFor(60).length, 2)
})

test('a note held past the end of the pass still gets a length', (t) => {
  const { engine, looper } = newLooper()
  const loopStart = recordOneBar(engine, looper)
  engine.advanceTo(loopStart + BAR + 3 * BEAT)
  const handle = looper.noteStart(65)
  engine.advanceTo(loopStart + 2 * BAR + BEAT)
  looper.noteEnd(handle)
  engine.advanceTo(loopStart + 4 * BAR)
  const played = engine.notesFor(65)
  t.true(played.length > 0)
  t.is(played[0]!.off - played[0]!.on, 2 * BEAT)
})

test('undo takes away the newest layer and silences the loop', (t) => {
  const { engine, looper } = newLooper()
  const loopStart = recordOneBar(engine, looper)
  engine.advanceTo(loopStart + BAR + BEAT)
  looper.noteStart(64)
  engine.advanceTo(loopStart + 2 * BAR + BEAT)
  t.is(looper.layerCount, 2)
  const { silenced } = engine
  t.true(looper.undo())
  t.is(looper.layerCount, 1)
  t.is(engine.silenced, silenced + 1)
  engine.notes = []
  engine.advanceTo(loopStart + 4 * BAR)
  // Only the first layer is left.
  t.deepEqual(
    engine.notes.map((note) => note.midi),
    [60]
  )
  t.true(looper.undo())
  t.false(looper.undo())
})

test('undo keeps a note held from an earlier layer, so it still ends', (t) => {
  const { engine, looper } = newLooper()
  const loopStart = recordOneBar(engine, looper)
  // Held across the end of the pass: its layer closes while the key is down.
  engine.advanceTo(loopStart + BAR + 3 * BEAT)
  const held = looper.noteStart(65)
  engine.advanceTo(loopStart + 2 * BAR + BEAT / 2)
  // Something played on the new pass, then thrown away.
  looper.noteStart(67)
  t.true(looper.undo())
  engine.advanceTo(loopStart + 2 * BAR + BEAT)
  looper.noteEnd(held)
  engine.notes = []
  engine.advanceTo(loopStart + 4 * BAR)
  const played = engine.notesFor(65)
  t.true(played.length > 0)
  // Two beats long, not the whole loop.
  t.is(played[0]!.off - played[0]!.on, 2 * BEAT)
  t.deepEqual(engine.notesFor(67), [])
})

test('snaps notes to the grid when asked', (t) => {
  const { engine, looper } = newLooper()
  const loopStart = recordOneBar(engine, looper)
  looper.cycleQuantize() // 1/4
  t.is(looper.quantize, '1/4')
  engine.advanceTo(loopStart + BAR + BEAT + 30 * TICK)
  looper.noteEnd(looper.noteStart(70))
  engine.advanceTo(loopStart + BAR + 2 * BEAT + 70 * TICK)
  looper.noteEnd(looper.noteStart(72))
  engine.advanceTo(loopStart + 3 * BAR)
  t.deepEqual(
    engine.notesFor(70).map((note) => note.on - loopStart),
    [2 * BAR + BEAT]
  )
  t.deepEqual(
    engine.notesFor(72).map((note) => note.on - loopStart),
    [2 * BAR + 3 * BEAT]
  )
})

test('changing the tempo keeps the loop in its place', (t) => {
  const { engine, looper } = newLooper()
  const loopStart = recordOneBar(engine, looper)
  engine.advanceTo(loopStart + BAR + BAR / 4)
  const before = looper.position()
  looper.setTempo(120)
  t.is(looper.tempo, 120)
  t.true(Math.abs(looper.position() - before) < 1e-9)
  engine.clicks = []
  engine.advance(BEAT)
  // Twice as fast: two clicks in what was one beat.
  t.is(engine.clicks.length, 2)
  looper.setTempo(500)
  t.is(looper.tempo, 240)
})

test('Tab stops the loop and plays it again from the top', (t) => {
  const { engine, looper } = newLooper()
  recordOneBar(engine, looper)
  looper.playStop()
  t.is(looper.state, 'stopped')
  engine.notes = []
  engine.advance(3 * BAR)
  t.deepEqual(engine.notes, [])
  const top = engine.frame + 96
  looper.playStop()
  t.is(looper.state, 'playing')
  engine.advance(BAR)
  t.deepEqual(
    engine.notes.map((note) => note.on - top),
    [200]
  )
})

test('Tab during the first take keeps it, closed to whole bars', (t) => {
  const { engine, looper } = newLooper()
  looper.record()
  engine.advance(BEAT + 200)
  const handle = looper.noteStart(60)
  engine.advance(BEAT)
  looper.noteEnd(handle)
  // 1.6 bars in: Enter would close at 2 bars, and so does Tab.
  engine.advance(Math.round(1.6 * BAR) - BEAT)
  t.is(looper.closingBars(), 2)
  looper.playStop()
  t.is(looper.state, 'stopped')
  t.true(looper.hasLoop)
  t.is(looper.bars, 2)
  t.is(looper.layerCount, 1)
})

test('the first take closes to the nearest bar, at least one', (t) => {
  const { engine, looper } = newLooper()
  looper.record()
  engine.advance(BEAT + 200)
  looper.noteStart(60)
  engine.advance(BEAT)
  t.is(looper.closingBars(), 1)
  engine.advance(BAR)
  t.is(looper.closingBars(), 1)
  engine.advance(BAR / 2)
  t.is(looper.closingBars(), 2)
})

test('stopping before a note is played keeps nothing', (t) => {
  const { engine, looper } = newLooper()
  looper.record()
  engine.advance(BEAT * 3)
  looper.playStop()
  t.is(looper.state, 'stopped')
  t.false(looper.hasLoop)
})

test('stopping a first take whose notes were undone keeps nothing', (t) => {
  const { engine, looper } = newLooper()
  looper.record()
  engine.advance(BEAT + 200)
  const handle = looper.noteStart(60)
  engine.advance(BEAT)
  looper.noteEnd(handle)
  t.true(looper.undo())
  looper.playStop()
  t.is(looper.state, 'stopped')
  t.false(looper.hasLoop)
  t.is(looper.layerCount, 0)
})

test('with sound muted the loop keeps time but plays nothing', (t) => {
  const { engine, looper } = newLooper()
  const loopStart = recordOneBar(engine, looper)
  looper.setMuted(true)
  engine.notes = []
  engine.clicks = []
  engine.advanceTo(loopStart + 3 * BAR + BEAT)
  t.deepEqual(engine.notes, [])
  t.deepEqual(engine.clicks, [])
  t.is(looper.beatAt().beat, 2)
  looper.setMuted(false)
  engine.advanceTo(loopStart + 5 * BAR)
  t.is(engine.notesFor(60).length, 1)
})

test('the click can be turned off for playback but always counts in', (t) => {
  const { engine, looper } = newLooper()
  looper.toggleMetronome()
  looper.record()
  engine.advance(2 * BEAT)
  t.is(engine.clicks.length, 2)
  const loopStart = engine.frame
  looper.noteEnd(looper.noteStart(60))
  engine.clicks = []
  engine.advanceTo(loopStart + 2 * BEAT)
  t.deepEqual(engine.clicks, [])
})

test('clearing forgets the loop', (t) => {
  const { engine, looper } = newLooper()
  recordOneBar(engine, looper)
  looper.clear()
  t.is(looper.state, 'stopped')
  t.false(looper.hasLoop)
  t.is(looper.layerCount, 0)
  // Enter counts in again for a new first loop.
  looper.record()
  t.is(looper.state, 'armed')
})

test('tells listeners when something changes', (t) => {
  const { looper } = newLooper()
  let calls = 0
  const stop = looper.listen(() => {
    calls++
  })
  looper.record()
  looper.toggleMetronome()
  stop()
  looper.record()
  t.is(calls, 2)
})

test('closing the loop a moment late still plays the top of the next pass', (t) => {
  const { engine, looper } = newLooper()
  looper.record()
  const loopStart = engine.frame + 96 + BEAT
  engine.advanceTo(loopStart)
  const handle = looper.noteStart(60)
  engine.advance(1000)
  looper.noteEnd(handle)
  // Enter comes 10 ticks after the bar ended: the note's time has passed.
  engine.advanceTo(loopStart + BAR + 10 * TICK)
  looper.record()
  t.is(looper.loopTicks, BAR_TICKS)
  engine.advanceTo(loopStart + 3 * BAR)
  t.deepEqual(engine.notesFor(60), [
    // Played at once, ending where it would have.
    { midi: 60, on: loopStart + BAR + 10 * TICK, off: loopStart + BAR + 1000 },
    { midi: 60, on: loopStart + 2 * BAR, off: loopStart + 2 * BAR + 1000 },
  ])
})

test('no catching up when a note was played live after the bar ended', (t) => {
  const { engine, looper } = newLooper()
  looper.record()
  const loopStart = engine.frame + 96 + BEAT
  engine.advanceTo(loopStart)
  looper.noteEnd(looper.noteStart(60))
  engine.advanceTo(loopStart + BAR + 2 * TICK)
  looper.noteEnd(looper.noteStart(60))
  engine.advanceTo(loopStart + BAR + 10 * TICK)
  looper.record()
  engine.advanceTo(loopStart + 2 * BAR - 1)
  t.deepEqual(engine.notesFor(60), [])
})

test('closing the loop well past the bar waits for the next pass', (t) => {
  const { engine, looper } = newLooper()
  looper.record()
  const loopStart = engine.frame + 96 + BEAT
  engine.advanceTo(loopStart)
  looper.noteEnd(looper.noteStart(60))
  engine.advanceTo(loopStart + BAR + BEAT)
  looper.record()
  engine.advanceTo(loopStart + 2 * BAR)
  t.deepEqual(engine.notesFor(60), [])
})

test('a first note played just before the click is caught up too', (t) => {
  const { engine, looper } = newLooper()
  looper.record()
  const loopStart = engine.frame + 96 + BEAT
  // A hair early: the loop still starts on the click.
  engine.advanceTo(loopStart - 2 * TICK)
  const handle = looper.noteStart(60)
  engine.advance(1000)
  looper.noteEnd(handle)
  engine.advanceTo(loopStart + BAR + 5 * TICK)
  looper.record()
  engine.advanceTo(loopStart + 2 * BAR)
  t.deepEqual(
    engine.notesFor(60).map((note) => note.on - loopStart),
    [BAR + 5 * TICK, 2 * BAR - 2 * TICK]
  )
})

test('tapping sets the tempo from the average of the last taps', (t) => {
  const { engine, looper } = newLooper()
  t.is(looper.tap(), undefined)
  t.is(looper.tempo, 60)
  // Half a second apart: 120 bpm.
  for (let index = 0; index < 4; index++) {
    engine.advance(RATE / 2)
    t.is(looper.tap(), 120)
  }

  // A long pause starts the count again.
  engine.advance(RATE * 3)
  t.is(looper.tap(), undefined)
  engine.advance(RATE)
  t.is(looper.tap(), 60)
})

test('tapped tempos stay in range and keep the loop in place', (t) => {
  const { engine, looper } = newLooper()
  const loopStart = recordOneBar(engine, looper)
  engine.advanceTo(loopStart + BAR / 2)
  looper.tap()
  engine.advance(RATE / 10)
  const before = looper.position()
  t.is(looper.tap(), 240)
  t.is(looper.position(), before)
  t.is(looper.state, 'overdub')
})

test('lists every note of the loop, a held one with its length so far', (t) => {
  const { engine, looper } = newLooper()
  recordOneBar(engine, looper)
  const handle = looper.noteStart(64)
  engine.advance(BEAT)
  const notes = looper.notes()
  t.deepEqual(
    notes.map((note) => note.midi),
    [60, 64]
  )
  t.true(notes[1]!.length >= PPQ - 2 && notes[1]!.length <= PPQ + 2)
  looper.noteEnd(handle)
})

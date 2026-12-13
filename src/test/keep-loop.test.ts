import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'ava'
import type { SaveTimers } from '@gfargo/tsoundkit/autosave'
import { keepLoop } from '../keep-loop.js'
import { parseLoop, serializeLoop } from '../loop-file.js'
import { BAR_TICKS, Looper, PPQ } from '../looper.js'
import { FakeEngine } from './helpers.js'

const TICK = 100
const BEAT = PPQ * TICK
const BAR = BAR_TICKS * TICK

/**
Timers that fire only when a test says so.
*/
const manualTimers = () => {
  let waiting: (() => void) | undefined
  const timers: SaveTimers = {
    set(callback) {
      waiting = callback
      return 1
    },
    clear() {
      waiting = undefined
    },
  }
  return {
    timers,
    get pending() {
      return waiting !== undefined
    },
    fire() {
      const callback = waiting
      waiting = undefined
      callback?.()
    },
  }
}

const setUp = (t: { teardown: (function_: () => void) => void }) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'tpiano-keep-'))
  t.teardown(() => {
    fs.rmSync(folder, { recursive: true, force: true })
  })
  const engine = new FakeEngine()
  const looper = new Looper(engine, {})
  looper.setTempo(60)
  return { file: path.join(folder, 'tpiano', 'loop.json'), engine, looper }
}

const recordOneBar = (engine: FakeEngine, looper: Looper) => {
  looper.record()
  const firstBeat = engine.frame + 96
  engine.advanceTo(firstBeat + BEAT + 200)
  const handle = looper.noteStart(60)
  engine.advance(1000)
  looper.noteEnd(handle)
  engine.advanceTo(firstBeat + BEAT + BAR - 500)
  looper.record()
}

test('writes nothing while nothing is recorded', (t) => {
  const { file, engine, looper } = setUp(t)
  const time = manualTimers()
  const keeper = keepLoop({ looper, file, timers: time.timers })
  looper.record()
  engine.advance(BEAT * 2)
  looper.toggleMetronome()
  time.fire()
  t.is(keeper.close(), undefined)
  t.false(fs.existsSync(file))
})

test('saves a moment after the loop changes, and on close', (t) => {
  const { file, engine, looper } = setUp(t)
  const time = manualTimers()
  const saves: number[] = []
  const keeper = keepLoop({
    looper,
    file,
    timers: time.timers,
    onSave(_file, count) {
      saves.push(count)
    },
  })
  recordOneBar(engine, looper)
  t.true(time.pending)
  t.false(fs.existsSync(file))
  time.fire()
  const first = parseLoop(fs.readFileSync(file, 'utf8'))
  t.is(first.tempo, 60)
  t.is(first.loopTicks, BAR_TICKS)
  t.deepEqual(
    first.layers.flat().map(({ midi }) => midi),
    [60]
  )
  // The tempo, grid and click are part of what's kept.
  looper.setTempo(100)
  looper.cycleQuantize()
  looper.toggleMetronome()
  t.is(keeper.close(), file)
  const last = parseLoop(fs.readFileSync(file, 'utf8'))
  t.is(last.tempo, 100)
  t.is(last.quantize, '1/4')
  t.false(last.click)
  t.deepEqual(saves, [1, 2])
})

test('opening a kept loop and changing nothing writes nothing', (t) => {
  const { file, looper } = setUp(t)
  const loop = {
    tempo: 60,
    quantize: 'off' as const,
    click: true,
    loopTicks: BAR_TICKS,
    layers: [[{ midi: 62, tick: 96, length: 48, velocity: 80 }]],
  }
  const text = serializeLoop(loop)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, text)
  const before = fs.statSync(file).mtimeMs
  const time = manualTimers()
  const keeper = keepLoop({ looper, file, saved: text, timers: time.timers })
  looper.open(loop)
  looper.play()
  looper.stop()
  time.fire()
  t.is(keeper.close(), undefined)
  t.is(fs.statSync(file).mtimeMs, before)
})

test('a failed save is reported and tried again on close', (t) => {
  const { file, engine, looper } = setUp(t)
  // A file where the folder should be.
  fs.mkdirSync(path.dirname(path.dirname(file)), { recursive: true })
  fs.writeFileSync(path.dirname(file), '')
  const time = manualTimers()
  const errors: string[] = []
  const keeper = keepLoop({
    looper,
    file,
    timers: time.timers,
    onError(error) {
      errors.push(error.message)
    },
  })
  recordOneBar(engine, looper)
  time.fire()
  t.is(errors.length, 1)
  t.is(keeper.close(), undefined)
  t.is(errors.length, 2)
})

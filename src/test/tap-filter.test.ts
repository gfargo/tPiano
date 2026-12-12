import test from 'ava'
import type { TrackerTimers } from '@gfargo/tsoundkit/key-tracker'
import { TapFilter } from '../tap-filter.js'

const setup = () => {
  let time = 1000
  const pending = new Map<number, { at: number; callback: () => void }>()
  let nextId = 1
  const timers: TrackerTimers = {
    set(callback, ms) {
      const id = nextId++
      pending.set(id, { at: time + ms, callback })
      return id
    },
    clear(handle) {
      pending.delete(handle as number)
    },
  }
  const filter = new TapFilter({ now: () => time, timers })
  let acted = 0
  const tap = () => {
    filter.tap('x', () => {
      acted++
    })
  }

  const advance = (ms: number) => {
    time += ms
    for (const [id, timer] of pending) {
      if (timer.at > time) {
        continue
      }

      pending.delete(id)
      timer.callback()
    }
  }

  return { tap, advance, acted: () => acted }
}

test('a first tap acts at once', (t) => {
  const { tap, acted } = setup()
  tap()
  t.is(acted(), 1)
})

test('holding a key acts once, whatever the repeat delay', (t) => {
  const { tap, advance, acted } = setup()
  tap()
  advance(500)
  tap() // The first auto-repeat looks like a tap at first.
  for (let index = 0; index < 10; index++) {
    advance(33)
    tap()
  }

  advance(1000)
  t.is(acted(), 1)
})

test('quick taps each act', (t) => {
  const { tap, advance, acted } = setup()
  tap()
  advance(300)
  tap()
  advance(300)
  tap()
  advance(300)
  t.is(acted(), 3)
})

test('a slow tap acts at once', (t) => {
  const { tap, advance, acted } = setup()
  tap()
  advance(800)
  tap()
  t.is(acted(), 2)
})

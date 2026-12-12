import type { TrackerTimers } from '@gfargo/tsoundkit/key-tracker'

/**
Where the terminal reports no key releases, holding a key down sends the
same character over and over: a first repeat after the OS delay (a few
hundred ms), then a quick, steady stream. Keys that act once per press, like
the pedal toggle or the octave keys, use this to tell taps from that repeat.

Characters under `repeatMs` apart are auto-repeat and do nothing. One that
comes less than `firstRepeatMs` after the last could be the first repeat, so
it waits `repeatMs` and acts only if no quick repeat follows. Anything later
acts at once.
*/
export class TapFilter {
  private readonly last = new Map<string, number>()
  private readonly pending = new Map<string, unknown>()
  private readonly now: () => number
  private readonly timers: TrackerTimers
  private readonly repeatMs: number
  private readonly firstRepeatMs: number

  constructor({
    now = () => Date.now(),
    timers = {
      set: (callback, ms) => setTimeout(callback, ms),
      clear(handle) {
        clearTimeout(handle as NodeJS.Timeout)
      },
    },
    repeatMs = 150,
    firstRepeatMs = 600,
  }: {
    now?: () => number
    timers?: TrackerTimers
    repeatMs?: number
    firstRepeatMs?: number
  } = {}) {
    this.now = now
    this.timers = timers
    this.repeatMs = repeatMs
    this.firstRepeatMs = firstRepeatMs
  }

  /**
  `key` was typed: run `act` now, a moment later, or not at all.
  */
  tap(key: string, act: () => void): void {
    const time = this.now()
    const gap = time - (this.last.get(key) ?? -Infinity)
    this.last.set(key, time)
    this.cancel(key)
    if (gap < this.repeatMs) {
      return
    }

    if (gap < this.firstRepeatMs) {
      this.pending.set(
        key,
        this.timers.set(() => {
          this.pending.delete(key)
          act()
        }, this.repeatMs)
      )
      return
    }

    act()
  }

  dispose(): void {
    for (const key of this.pending.keys()) {
      this.cancel(key)
    }
  }

  private cancel(key: string): void {
    const handle = this.pending.get(key)
    if (handle === undefined) {
      return
    }

    this.timers.clear(handle)
    this.pending.delete(key)
  }
}

import {
  barSeconds,
  nextBarAt,
  type SyncFollower,
  type SyncPort,
} from '@gfargo/tsoundkit/sync'
import type { FrameClock } from './audio/output.js'
import type { Looper, LoopGrid } from './looper.js'

/**
The name tPiano goes by among the apps playing in time.
*/
export const SYNC_APP = 'tpiano'

/**
What tPiano needs from tSoundKit's link to the other apps, so tests can pass
a fake one.
*/
export type BeatLink = SyncPort

export type LoopSyncOptions = {
  link: BeatLink
  /**
  When the output's frames are heard, on the link's clock.
  */
  clock: FrameClock
  looper: Looper
  /**
  Takes the grid's tempo for the looper, passes the looper's own tempo on to
  the other apps, and says who changed what. Made on the same link and looper
  first.
  */
  follower: SyncFollower
}

/**
Keeps the looper on the shared beat grid: it starts on the grid's bars,
stays on them, and shares its tempo with the other apps.
*/
export class LoopSync implements LoopGrid {
  private readonly link: BeatLink
  private readonly clock: FrameClock
  private readonly looper: Looper

  constructor({ link, clock, looper, follower }: LoopSyncOptions) {
    this.link = link
    this.clock = clock
    this.looper = looper
    looper.grid = this
    looper.onTempo = (tempo) => {
      follower.tempoChanged(tempo)
    }
  }

  get beatsPerBar(): number {
    return this.link.grid.beatsPerBar
  }

  barAfter(frame: number, lead: number): number {
    const { grid } = this.link
    return this.clock.frameHeardAt(
      nextBarAt(grid, this.clock.heardAt(frame), lead)
    )
  }

  nearest(frame: number, unit: 'bar' | 'beat'): number {
    const { grid } = this.link
    const length = unit === 'bar' ? barSeconds(grid) : 60 / grid.tempo
    const time = this.clock.heardAt(frame)
    const line =
      grid.anchor + Math.round((time - grid.anchor) / length) * length
    return this.clock.frameHeardAt(line)
  }

  /**
  Stop keeping the looper on the grid. The link stays open for whoever owns it.
  */
  dispose(): void {
    if (this.looper.grid !== this) {
      return
    }

    this.looper.grid = undefined
    this.looper.onTempo = undefined
  }
}

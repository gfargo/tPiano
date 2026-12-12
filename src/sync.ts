import {
  barSeconds,
  nextBarAt,
  type SyncChange,
  type SyncGrid,
  type SyncRole,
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
export type BeatLink = {
  readonly grid: SyncGrid
  readonly role: SyncRole
  /**
  Every app linked, this one included. To a follower the leader comes first.
  */
  readonly apps: readonly string[]
  setTempo(tempo: number): void
  onChange(listener: (change: SyncChange) => void): () => void
  close(): void
}

/**
One line on how tPiano is linked: who leads, and who else is playing.
*/
export const syncStatus = (link: BeatLink): string => {
  if (link.role === 'leader') {
    const others = link.apps.slice(1)
    return others.length > 0
      ? `Sync: leading (${others.join(', ')})`
      : 'Sync: leading, no other apps yet'
  }

  const leader = link.apps[0]
  return leader === undefined ? 'Sync: following' : `Sync: following ${leader}`
}

export type LoopSyncOptions = {
  link: BeatLink
  /**
  When the output's frames are heard, on the link's clock.
  */
  clock: FrameClock
  looper: Looper
  /**
  Another app changed the tempo.
  */
  onTempo?: (tempo: number, app: string | undefined) => void
}

/**
Keeps the looper on the shared beat grid: it starts on the grid's bars,
stays on them, and shares its tempo with the other apps.
*/
export class LoopSync implements LoopGrid {
  private readonly link: BeatLink
  private readonly clock: FrameClock
  private readonly looper: Looper
  private readonly stopListening: () => void

  constructor({ link, clock, looper, onTempo }: LoopSyncOptions) {
    this.link = link
    this.clock = clock
    this.looper = looper
    // Leading, the grid has tPiano's own tempo; following, it has the
    // leader's, which tPiano takes.
    looper.followTempo(link.grid.tempo)
    looper.grid = this
    looper.onTempo = (tempo) => {
      link.setTempo(tempo)
    }

    this.stopListening = link.onChange(({ grid, reason, app }) => {
      // A change already made here comes back from the leader: leave it.
      if (reason !== 'tempo' || grid.tempo === looper.tempo) {
        return
      }

      looper.followTempo(grid.tempo)
      onTempo?.(grid.tempo, app)
    })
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
  Stop following the grid. The link stays open for whoever owns it.
  */
  dispose(): void {
    this.stopListening()
    if (this.looper.grid !== this) {
      return
    }

    this.looper.grid = undefined
    this.looper.onTempo = undefined
  }
}

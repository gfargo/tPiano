import type { SyncChange, SyncGrid, SyncRole } from '@gfargo/tsoundkit/sync'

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

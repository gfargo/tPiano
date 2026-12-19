import type { SyncPort } from '@gfargo/tsoundkit/sync'

/**
The name tPiano goes by among the apps playing in time.
*/
export const SYNC_APP = 'tpiano'

/**
What tPiano needs from tSoundKit's link to the other apps, so tests can pass
a fake one.
*/
export type BeatLink = SyncPort

/**
Keeps the looper on the shared beat grid: tSoundKit's, given tPiano's
`SyncFollower` so that it follows the tempo.
*/
export { LoopSync, type LoopSyncOptions } from '@gfargo/tsoundkit/looper'

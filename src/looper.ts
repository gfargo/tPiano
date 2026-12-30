import {
  Looper as KitLooper,
  type BringBack as KitBringBack,
  type HeldNote as KitHeldNote,
  type Layer as KitLayer,
  type LoopEngine as KitLoopEngine,
  type LoopNote as KitLoopNote,
  type NoteUndo as KitNoteUndo,
} from '@gfargo/tsoundkit/looper'
import type { NoteSound } from './audio/note-sound.js'

/**
The loop recorder: tSoundKit's, with each note keeping the sound it was
played on (one of tPiano's sounds, or a sample set), so V and I change what
the keys play from then on and never the notes already in the loop.
*/

export {
  BAR_TICKS,
  barTicksFor,
  BEATS_PER_BAR,
  MAX_BEATS_PER_BAR,
  MAX_TEMPO,
  MIN_BEATS_PER_BAR,
  MIN_LENGTH,
  MIN_TEMPO,
  PPQ,
  QUANTIZE_STEPS,
  quantizeTicks,
  type LoopGrid,
  type LooperState,
  type LoopSettings,
  type Quantize,
  type SnapLoop,
} from '@gfargo/tsoundkit/looper'

export class Looper extends KitLooper<NoteSound> {}

/**
How many loops there are, on the keys 1 to 4.
*/
export const LOOPS = 4

export type LoopNote = KitLoopNote<NoteSound>
export type Layer = KitLayer<NoteSound>
export type HeldNote = KitHeldNote<NoteSound>
export type LoopEngine = KitLoopEngine<NoteSound>
export type NoteUndo = KitNoteUndo<NoteSound>
export type BringBack = KitBringBack<NoteSound>

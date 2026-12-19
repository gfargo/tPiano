import {
  keepLoop as keepKitLoop,
  type KeepLoopOptions as KitKeepLoopOptions,
} from '@gfargo/tsoundkit/loop-file'
import type { NoteSound } from './audio/note-sound.js'
import { TPIANO_LOOPS } from './loop-file.js'

export { lockLoop, type LoopLock } from '@gfargo/tsoundkit/loop-file'

export type KeepLoopOptions = Omit<KitKeepLoopOptions<NoteSound>, 'format'>

/**
Keep the loop between sessions in tPiano's loop file: tSoundKit's
`keepLoop`, which saves it a moment after each change and once more on
`close()`, keeps a first take still being recorded on quit, as Space does,
and keeps a cleared loop in the file until Backspace can no longer take the
clear back.
*/
export const keepLoop = (options: KeepLoopOptions) =>
  keepKitLoop({ ...options, format: TPIANO_LOOPS })

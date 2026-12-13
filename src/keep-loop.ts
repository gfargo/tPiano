import { Autosaver, type SaveTimers } from '@gfargo/tsoundkit/autosave'
import { serializeLoop } from './loop-file.js'
import type { Looper } from './looper.js'

export type KeepLoopOptions = {
  looper: Looper
  /**
  Where the loop is kept.
  */
  file: string
  /**
  What the file holds already, so opening it and changing nothing doesn't
  write it again.
  */
  saved?: string
  /**
  How long after a change to save, in milliseconds. Default 1000.
  */
  delay?: number
  onSave?: (file: string, saves: number) => void
  onError?: (error: Error) => void
  timers?: SaveTimers
}

/**
Keep the loop between sessions: save it a moment after each change, and
once more on `close()`. Nothing is written until a loop is closed and has
notes, so starting and quitting without recording leaves the last loop as
it was.
*/
export const keepLoop = ({
  looper,
  file,
  saved,
  delay,
  onSave,
  onError,
  timers,
}: KeepLoopOptions): { close: () => string | undefined; saver: Autosaver } => {
  const saver = new Autosaver({
    file,
    content() {
      const loop = looper.kept()
      return loop === undefined ? undefined : serializeLoop(loop)
    },
    delay,
    saved,
    onSave,
    onError(error) {
      onError?.(error)
    },
    timers,
  })
  const stopListening = looper.listen(() => {
    saver.change()
  })
  return {
    close() {
      stopListening()
      return saver.close()
    },
    saver,
  }
}

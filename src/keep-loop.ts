import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { Autosaver, type SaveTimers } from '@gfargo/tsoundkit/autosave'
import { backupPath, serializeLoop } from './loop-file.js'
import { MAX_TEMPO, MIN_TEMPO, type Looper } from './looper.js'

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
  The file is there but isn't a loop: copy it aside before the first save
  writes over it.
  */
  broken?: boolean
  /**
  How long after a change to save, in milliseconds. Default 1000.
  */
  delay?: number
  onSave?: (file: string, saves: number) => void
  onError?: (error: Error) => void
  timers?: SaveTimers
}

/**
A loop with no notes, kept once the loop that was there is cleared or taken
back to nothing, so it isn't offered again. It keeps the tempo, grid, click
and beats to a bar.
*/
const emptied = (looper: Looper): string => {
  const tempo = Math.round(looper.tempo)
  return serializeLoop({
    tempo: Math.min(MAX_TEMPO, Math.max(MIN_TEMPO, tempo)),
    quantize: looper.quantize,
    click: looper.metronome,
    beatsPerBar: looper.beatsPerBar,
    loopTicks: looper.barTicks,
    layers: [],
  })
}

/**
Keep the loop between sessions: save it a moment after each change, and
once more on `close()`. Nothing is written until a loop is closed and has
notes, so starting and quitting without recording leaves the last loop as
it was. A first take still being recorded on `close()` is closed to whole
bars and kept, as Space keeps it. Once there has been a loop, clearing it
keeps an empty one, so the old loop isn't offered again, but only once the
clear can no longer be taken back with Backspace, or on `close()`: until
then the file keeps the loop that was cleared.
*/
export const keepLoop = ({
  looper,
  file,
  saved,
  broken = false,
  delay,
  onSave,
  onError,
  timers,
}: KeepLoopOptions): { close: () => string | undefined; saver: Autosaver } => {
  let hadLoop = looper.kept() !== undefined
  let copyFirst = broken
  let closing = false
  const saver = new Autosaver({
    file,
    content() {
      const loop = looper.kept()
      let text: string | undefined
      if (loop !== undefined) {
        text = serializeLoop(loop)
      } else if (!closing && looper.canTakeBackClear) {
        // Backspace can still bring the cleared loop back: keep it.
        return undefined
      } else if (hadLoop) {
        text = emptied(looper)
      }

      if (text !== undefined && copyFirst) {
        // Throws, and so writes nothing, if the copy fails.
        copyAside(file)
        copyFirst = false
      }

      return text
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
    hadLoop ||= looper.kept() !== undefined
    saver.change()
  })
  return {
    close() {
      stopListening()
      closing = true
      // Quitting keeps a first take still being recorded, as Space does.
      if (looper.state === 'first') {
        looper.stopKeepingTake()
      }

      return saver.close()
    },
    saver,
  }
}

/**
Copy a file that isn't a loop to its backup, unless it has gone.
*/
const copyAside = (file: string): void => {
  try {
    fs.copyFileSync(file, backupPath(file))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw error
    }
  }
}

/**
Holding the kept loop, or why not: another tPiano holds it.
*/
export type LoopLock =
  { held: true; release: () => void } | { held: false; by: number }

/**
Whether a process is running. One that can't be signalled for lack of
permission is running too.
*/
const isRunning = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

const readHolder = (lock: string): number | undefined => {
  try {
    const pid = Number(fs.readFileSync(lock, 'utf8').trim())
    return Number.isSafeInteger(pid) && pid > 0 ? pid : undefined
  } catch {
    return undefined
  }
}

const NO_LOCK: LoopLock = {
  held: true,
  release() {
    // Nothing was locked.
  },
}

/**
Take the kept loop for this tPiano, so two of them don't write over each
other's loop: a lock file beside it holds the process id. A lock left by a
tPiano that is no longer running is taken over. Where no lock can be
written at all, the loop is kept anyway, and saving it says what's wrong.
*/
export const lockLoop = (
  file: string,
  { pid = process.pid, running = isRunning } = {}
): LoopLock => {
  const lock = `${file}.lock`
  try {
    fs.mkdirSync(path.dirname(lock), { recursive: true })
  } catch {
    return NO_LOCK
  }

  // Twice: once more after clearing a lock that nobody holds.
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      fs.writeFileSync(lock, `${pid}\n`, { flag: 'wx' })
      return {
        held: true,
        release() {
          if (readHolder(lock) === pid) {
            fs.rmSync(lock, { force: true })
          }
        },
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') {
        return NO_LOCK
      }
    }

    const holder = readHolder(lock)
    if (holder !== undefined && holder !== pid && running(holder)) {
      return { held: false, by: holder }
    }

    fs.rmSync(lock, { force: true })
  }

  return NO_LOCK
}

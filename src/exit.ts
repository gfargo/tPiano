import process from 'node:process'

/**
How long the process has to end on its own, once tPiano has closed
everything, before it is made to.
*/
export const FORCED_EXIT_MS = 2000

export type EndOptions = {
  /**
  For tests: where the status is set.
  */
  target?: { exitCode?: typeof process.exitCode }
  /**
  For tests: how the process is made to end when it doesn't on its own.
  */
  exit?: (code: number) => void
  ms?: number
}

/**
End the process with `code` the way a program ends when it reaches its end,
once nothing is left running, rather than with `process.exit()` at once.

`process.exit()` can hang for good on Node 24 and 26 (until 26.15.1): it
waits for V8's own background threads to stop, and one of them may be
waiting for the main thread to collect garbage, which it no longer does
(nodejs/node#64274). It is likeliest just after a lot of work, such as notes
made on the note threads and moved to the main thread: a few exits in a
hundred in a busy process. A process that ends on its own takes the isolate
down first, which frees that thread.

Should something still be running after `ms`, such as a player that hasn't
let go, the process is made to end then, with the same status. The timer
doesn't keep the process alive itself.
*/
export const endProcess = (
  code: number,
  {
    target = process,
    // eslint-disable-next-line unicorn/no-process-exit -- the fallback
    exit = (status) => process.exit(status),
    ms = FORCED_EXIT_MS,
  }: EndOptions = {}
): void => {
  target.exitCode = code
  setTimeout(() => {
    exit(code)
  }, ms).unref()
}

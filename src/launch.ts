/**
Flags that print something and exit, so they work without a terminal. The
CLI only treats them so when they come alone.
*/
const PRINT_ONLY = new Set(['--help', '--version'])

/**
Why tPiano can't start with these command-line words and streams, or
nothing when it can. The piano draws on the screen and reads single key
presses, so it needs a terminal on both stdin and stdout; `--help` and
`--version` only print.
*/
export const launchProblem = ({
  words,
  stdinIsTerminal,
  stdoutIsTerminal,
}: {
  words: readonly string[]
  stdinIsTerminal: boolean
  stdoutIsTerminal: boolean
}): string | undefined => {
  if (words.length === 1 && PRINT_ONLY.has(words[0]!)) {
    return undefined
  }

  return stdinIsTerminal && stdoutIsTerminal
    ? undefined
    : 'tpiano needs an interactive terminal'
}

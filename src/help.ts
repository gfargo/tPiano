import type { AppHelpOptions } from '@gfargo/tsoundkit/app-help'
import { KEY_RELEASE_TEXT } from '@gfargo/tsoundkit/ink'
import type { InputMode } from '@gfargo/tsoundkit/key-tracker'
import { ROLL_LEGEND } from '@gfargo/tsoundkit/piano-roll'
import type { Quantize } from '@gfargo/tsoundkit/quantize'
import { helpSections } from './keys.js'
import { ROOMY_ROWS } from './roll-layout.js'

/**
How the pedal works, which depends on whether key releases are reported.
*/
export const pedalText: Record<InputMode, string> = {
  unknown: 'sustain pedal',
  native: 'sustain pedal (hold it down)',
  estimated: 'sustain pedal (tap it on, tap again to let go)',
}

/**
In time with other apps, under the help's keys.
*/
const SYNC_NOTE =
  'In time with other apps (--sync): the loop starts on their next bar, counting down the beats, and a tempo change goes to all of them.'

/**
What the piano roll's marks mean, under the help's keys: tSoundKit's, so it
names the marks the roll draws.
*/
export { ROLL_LEGEND } from '@gfargo/tsoundkit/piano-roll'

type HelpOptions = {
  readonly quantize: Quantize | undefined
  readonly mode: InputMode
  /**
  Playing in time with other apps, from --sync.
  */
  readonly synced: boolean
  /**
  Problems still standing, such as one from the start that was put away
  with Esc, so they can be found again.
  */
  readonly problems?: readonly string[]
  readonly width: number
  /**
  The window's height.
  */
  readonly height: number
}

/**
The help for the room between the header and the status line, for
`useHelp`: its sections, size and notes. How key releases are read is noted
only where they are estimated: elsewhere they work as they should.
*/
export const helpFor = ({
  quantize,
  mode,
  synced,
  problems = [],
  width,
  height,
}: HelpOptions): Omit<AppHelpOptions, 'sections'> & {
  readonly sections: ReturnType<typeof helpSections>
} => ({
  sections: helpSections({ quantize, pedal: pedalText[mode] }),
  width,
  height: helpHeight(height),
  problems,
  notes: [
    ROLL_LEGEND,
    ...(synced ? [SYNC_NOTE] : []),
    ...(mode === 'estimated' ? [KEY_RELEASE_TEXT.estimated] : []),
  ],
})

/**
How many rows the help has: the window less the header, the status line,
the footer and, in a roomy window, the blank rows around them.
*/
export const helpHeight = (height: number): number =>
  height - 3 - (height >= ROOMY_ROWS ? 3 : 0)

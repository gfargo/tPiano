import type { Key } from 'ink'
import {
  KEY_RELEASE_TEXT,
  layoutHelp,
  type HelpPageKeys,
} from '@gfargo/tsoundkit/ink'
import type { InputMode } from '@gfargo/tsoundkit/key-tracker'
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

const HELP_FOOTER = '? or Esc closes help'

/**
The footer when the help runs to more than one page. ↑ ↓ still move the
octave while the help is open, so its pages turn on Page Up and Page Down.
*/
const HELP_PAGES_FOOTER = 'PgDn PgUp turn pages  ? or Esc closes help'

/**
The keys the help's page line names, back then on: the ones that turn its
pages, not the ↑ ↓ it would name by default.
*/
export const HELP_PAGE_KEYS: HelpPageKeys = ['PgUp', 'PgDn']

/**
In time with other apps, under the help's keys.
*/
const SYNC_NOTE =
  'In time with other apps (--sync): the loop starts on their next bar, counting down the beats, and a tempo change goes to all of them.'

type HelpOptions = {
  readonly quantize: Quantize | undefined
  readonly mode: InputMode
  /**
  Playing in time with other apps, from --sync.
  */
  readonly synced: boolean
  readonly width: number
  /**
  The window's height.
  */
  readonly height: number
}

/**
The help screen's sections, size and notes for the room between the header
and the status line, and how many pages it takes there.
*/
export const helpFor = ({
  quantize,
  mode,
  synced,
  width,
  height,
}: HelpOptions) => {
  const help = {
    sections: helpSections({ quantize, pedal: pedalText[mode] }),
    width,
    height: helpHeight(height),
    notes: synced ? [SYNC_NOTE] : [],
  }
  const { pages } = layoutHelp(help.sections, {
    ...help,
    notes: [...help.notes, KEY_RELEASE_TEXT[mode]],
  })
  return { help, pages: pages.length }
}

/**
The footer under the help: how to turn its pages, if it has more than one,
and how to close it.
*/
export const helpFooter = (pages: number): string =>
  pages > 1 ? HELP_PAGES_FOOTER : HELP_FOOTER

/**
How many rows the help has: the window less the header, the status line,
the footer and, in a roomy window, the blank rows around them.
*/
export const helpHeight = (height: number): number =>
  height - 3 - (height >= ROOMY_ROWS ? 3 : 0)

/**
Which way a key turns the help's pages: Page Up back, Page Down on. ↑ ↓ are
left to the octave, which they move with the help open as without it.
*/
export const helpPageKey = (key: Key): -1 | 0 | 1 =>
  key.eventType === 'release' ? 0 : key.pageUp ? -1 : key.pageDown ? 1 : 0

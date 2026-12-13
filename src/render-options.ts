import type { RenderOptions } from 'ink'
import { KITTY_KEYBOARD } from '@gfargo/tsoundkit/keys'

/**
How tPiano draws on the terminal.
*/
export const RENDER_OPTIONS: RenderOptions = {
  alternateScreen: true,
  kittyKeyboard: KITTY_KEYBOARD,
  // Rewrite only the lines that changed. While a loop plays the screen is
  // drawn ten times a second, but only the playhead and the loop line move.
  incrementalRendering: true,
}

import { keyboardWidth } from './components/keyboard.js'

/**
Where the piano roll goes: `auto` picks for the window, `below` and
`beside` the keyboard, or `off` for the loop's lanes as before.
*/
export type RollSetting = 'auto' | 'below' | 'beside' | 'off'

export const ROLL_SETTINGS: readonly RollSetting[] = [
  'auto',
  'below',
  'beside',
  'off',
]

export const isRollSetting = (value: string): value is RollSetting =>
  (ROLL_SETTINGS as readonly string[]).includes(value)

/**
The setting R moves on to.
*/
export const nextRollSetting = (setting: RollSetting): RollSetting =>
  ROLL_SETTINGS[(ROLL_SETTINGS.indexOf(setting) + 1) % ROLL_SETTINGS.length]!

/**
The setting Shift+Tab moves back to.
*/
export const previousRollSetting = (setting: RollSetting): RollSetting =>
  ROLL_SETTINGS[
    (ROLL_SETTINGS.indexOf(setting) + ROLL_SETTINGS.length - 1) %
      ROLL_SETTINGS.length
  ]!

/**
What the window has room for under or beside the keyboard.
- `beside`: the roll right of the keyboard, `width` columns and at most
  `height` rows, with `octaves` octaves of keys.
- `below`: the roll under the loop line, `width` columns and at most
  `height` rows.
- `alone`: the roll in the place of the keyboard, while the loop's notes are
  edited in a window with room for only one of them.
- `lanes`: the loop's lanes under the loop line, up to `rows` rows (none
  when `rows` is 0).
*/
export type RollPlacement =
  | { kind: 'beside'; width: number; height: number; octaves: number }
  | { kind: 'below'; width: number; height: number }
  | { kind: 'alone'; width: number; height: number }
  | { kind: 'lanes'; rows: number }

/**
From this height up, blank rows pad the screen and frame the keyboard.
*/
export const ROOMY_ROWS = 16
/**
Most rows the loop's lanes take, one per octave (or run of octaves).
*/
export const MAX_LOOP_LANES = 3
/**
Columns between the keyboard and a roll beside it.
*/
export const ROLL_GAP = 2
/**
Rows the keyboard takes: its keys and the octave names under them.
*/
export const KEYBOARD_ROWS = 6

/**
The smallest roll beside the keyboard that `auto` picks: a few bars of
eighths, and the note names.
*/
const AUTO_BESIDE_COLUMNS = 32
/**
The smallest roll below the keyboard that `auto` picks: the bar numbers
and four rows of notes.
*/
const AUTO_BELOW_ROWS = 5
/**
The smallest roll asked for with R or --roll: below it, the lanes show.
*/
const BESIDE_COLUMNS = 20
const BELOW_ROWS = 3

export type RollSpace = {
  setting: RollSetting
  /**
  Columns inside the screen's padding.
  */
  width: number
  /**
  The window's rows.
  */
  height: number
  /**
  Octaves the keyboard would show with no roll beside it.
  */
  octaves: number
  /**
  The loop's notes are being edited, so a roll always shows.
  */
  editing?: boolean
}

/**
Rows between the header and the status line, keeping one blank row above
the status line.
*/
const middleRows = (height: number): number => {
  const roomy = height >= ROOMY_ROWS
  return (
    height -
    (roomy ? 2 : 0) - // Padding
    1 - // Header
    2 - // Status line and footer
    1 // A blank row above the status line
  )
}

/**
Columns a roll beside a keyboard of `octaves` octaves gets. The keyboard's
edge strip always has its column kept, so the roll never moves when it
shows.
*/
const besideColumns = (width: number, octaves: number): number =>
  width - (keyboardWidth(octaves) + 1) - ROLL_GAP

/**
Where the roll goes in a window, for its setting: `auto` picks beside when
the keyboard and a useful roll fit across, below when there's room under
it, and the loop's lanes when space is short. A roll asked for that doesn't
fit falls back the same way: beside to below to the lanes. Editing, it takes
the keyboard's place rather than leave the lanes.
*/
export const placeRoll = (space: RollSpace): RollPlacement => {
  if (space.editing !== true) {
    return placeFor(space)
  }

  const { setting, width, height } = space
  const placement = placeFor({
    ...space,
    setting: setting === 'off' ? 'auto' : setting,
  })
  return placement.kind === 'lanes'
    ? { kind: 'alone', width, height: middleRows(height) }
    : placement
}

const placeFor = ({
  setting,
  width,
  height,
  octaves,
}: RollSpace): RollPlacement => {
  const roomy = height >= ROOMY_ROWS
  const keyboardRows = KEYBOARD_ROWS + (roomy ? 2 : 0)
  const middle = middleRows(height)
  // Under the keyboard, what's playing and the loop line.
  const belowRows = middle - keyboardRows - 2
  const lanes: RollPlacement = {
    kind: 'lanes',
    rows: Math.max(0, Math.min(MAX_LOOP_LANES, belowRows)),
  }
  const below: RollPlacement = { kind: 'below', width, height: belowRows }
  const beside = (shown: number): RollPlacement => ({
    kind: 'beside',
    width: besideColumns(width, shown),
    // It lines up with the top of the keyboard.
    height: middle - (roomy ? 1 : 0),
    octaves: shown,
  })

  switch (setting) {
    case 'off': {
      return lanes
    }

    case 'auto': {
      if (besideColumns(width, octaves) >= AUTO_BESIDE_COLUMNS) {
        return beside(octaves)
      }

      return belowRows >= AUTO_BELOW_ROWS ? below : lanes
    }

    case 'beside': {
      // Fewer octaves make room for it.
      for (let shown = octaves; shown >= 1; shown--) {
        if (besideColumns(width, shown) >= BESIDE_COLUMNS) {
          return beside(shown)
        }
      }

      return belowRows >= BELOW_ROWS ? below : lanes
    }

    case 'below': {
      return belowRows >= BELOW_ROWS ? below : lanes
    }
  }
}

import React from 'react'
import { inScale, type Scale } from '@gfargo/tsoundkit/scales'
import { noColor } from '@gfargo/tsoundkit/terminal'
import { Box, Text } from '@gfargo/tsoundkit/ink'
import {
  isBlackKey,
  isInRange,
  keyForMidi,
  midiFor,
  noteName,
  octaveOf,
} from '../notes.js'
import { noteKeys } from '../layout.js'
import { ink, paper } from '../theme.js'

/**
Width of one white key, including its left border.
*/
export const WHITE_KEY_WIDTH = 5
const BLACK_ROWS = 3
const WHITE_ROWS = 2

export type KeyState = 'idle' | 'down' | 'ringing'

type Cell = {
  char: string
  color?: string
  backgroundColor?: string
  bold?: boolean
  inverse?: boolean
}

export type KeyboardProps = {
  /**
  Leftmost octave on screen (its C is the first key).
  */
  startOctave: number
  /**
  Number of full octaves to draw. A closing C is always added.
  */
  octaves: number
  /**
  Octave the computer keys are mapped to, for the key labels.
  */
  playOctave: number
  stateOf: (midi: number) => KeyState
  /**
  The scale what is played is kept to. A key outside it shows a dot in place of
  its letter: it plays the nearest one in it.
  */
  scale?: Scale | undefined
  showLabels?: boolean
  /**
  Draw without colors: black keys in inverse video, and a held or ringing
  key filled with a shade, so the keyboard still reads with `NO_COLOR`.
  Defaults to whether `NO_COLOR` is set.
  */
  monochrome?: boolean
}

/**
Fill for a pressed (▒) or ringing (░) key when there are no colors.
*/
const SHADE: Record<KeyState, string | undefined> = {
  idle: undefined,
  down: '▒',
  ringing: '░',
}

/**
Fill for a key past the piano's 88, which plays nothing, when there are no
colors to grey it out.
*/
const OUT_OF_RANGE = '·'
const OUT_OF_SCALE = '•'

/**
What fills a key without colors: a shade while it's held or ringing, dots
when it's out of reach. Nothing with colors.
*/
const fillOf = (
  monochrome: boolean,
  state: KeyState,
  inRange: boolean
): string | undefined =>
  monochrome ? (inRange ? SHADE[state] : OUT_OF_RANGE) : undefined

/**
Terminal columns needed to draw the given number of octaves.
*/
export const keyboardWidth = (octaves: number): number =>
  (octaves * 7 + 1) * WHITE_KEY_WIDTH + 1

/**
The most octaves, at least one, whose drawing fits in `columns`.
*/
export const octavesThatFit = (columns: number, most: number): number => {
  let octaves = 1
  while (octaves < most && keyboardWidth(octaves + 1) <= columns) {
    octaves++
  }

  return octaves
}

/**
The octaves to show after ← (-1) or → (+1), from the octaves asked for and
the most the window fits. A key that can't change what's shown leaves the
choice alone, so a narrow window doesn't lower it.
*/
export const stepOctaves = (
  wanted: number,
  most: number,
  step: 1 | -1
): number => {
  const next = Math.max(1, Math.min(wanted, most)) + step
  return next < 1 || next > most ? wanted : next
}

const whiteBackground = (state: KeyState, inRange: boolean): string => {
  if (!inRange) {
    return 'gray'
  }

  if (state === 'down') {
    return 'cyan'
  }

  if (state === 'ringing') {
    return 'cyanBright'
  }

  return 'white'
}

const blackBackground = (state: KeyState, inRange: boolean): string => {
  if (!inRange) {
    return 'gray'
  }

  if (state === 'down') {
    return 'blue'
  }

  if (state === 'ringing') {
    return 'blueBright'
  }

  return 'black'
}

/**
Highest note drawn: the closing C after the last octave.
*/
const lastDrawn = (startOctave: number, octaves: number): number =>
  midiFor('C', startOctave + octaves)

/**
Notes the computer keys play that lie past the right edge of the drawn
keyboard, lowest first. A narrow window shows one octave, so L, ; and '
(and O, P), or the keys in their places, can play notes that aren't on
screen.
*/
export const notesPastEdge = (
  startOctave: number,
  octaves: number,
  playOctave: number
): number[] =>
  Object.values(noteKeys())
    .map((offset) => midiFor('C', playOctave) + offset)
    .filter((midi) => midi > lastDrawn(startOctave, octaves) && isInRange(midi))
    .toSorted((a, b) => a - b)

/**
The one-column strip right of the keys when some playable notes are past the
edge: a dim › at rest, a bright ▸ while one of them is held or ringing.
*/
const edgeCell = (lit: boolean): Cell =>
  lit ? { char: '▸', color: 'cyan', bold: true } : { char: '›', color: 'gray' }

/**
Builds the keyboard as rows of styled cells. Exported for tests.
*/
export const layoutKeyboard = ({
  startOctave,
  octaves,
  playOctave,
  stateOf,
  scale,
  showLabels = true,
  monochrome = noColor,
}: KeyboardProps): Cell[][] => {
  const whites: number[] = []
  for (
    let midi = midiFor('C', startOctave);
    whites.length < octaves * 7 + 1;
    midi++
  ) {
    if (!isBlackKey(midi)) {
      whites.push(midi)
    }
  }

  const width = whites.length * WHITE_KEY_WIDTH + 1
  // One character: the key that plays this note, or a space.
  // Outside the scale, a dot.
  const label = (midi: number) => {
    if (scale && !inScale(midi, scale)) {
      return OUT_OF_SCALE
    }

    return showLabels
      ? (keyForMidi(midi, playOctave)?.toUpperCase() ?? ' ')
      : ' '
  }

  // Black keys sit on the border between two white keys, three cells wide.
  const blackAt = new Map<number, number>()
  for (const [index, white] of whites.entries()) {
    const black = white + 1
    if (index === whites.length - 1 || !isBlackKey(black)) {
      continue
    }

    const center = (index + 1) * WHITE_KEY_WIDTH
    for (let column = center - 1; column <= center + 1; column++) {
      blackAt.set(column, black)
    }
  }

  const rows: Cell[][] = []
  for (let row = 0; row < BLACK_ROWS + WHITE_ROWS; row++) {
    const cells: Cell[] = []
    for (let column = 0; column < width; column++) {
      const black = row < BLACK_ROWS ? blackAt.get(column) : undefined
      if (black !== undefined) {
        const state = stateOf(black)
        const isCenter =
          blackAt.get(column - 1) === black && blackAt.get(column + 1) === black
        const text = isCenter && row === BLACK_ROWS - 1 ? label(black) : ' '
        const shade = fillOf(monochrome, state, isInRange(black))
        cells.push({
          char: shade !== undefined && text === ' ' ? shade : text,
          color: 'whiteBright',
          backgroundColor: blackBackground(state, isInRange(black)),
          bold: state === 'down',
          inverse: monochrome && shade === undefined,
        })
        continue
      }

      if (column % WHITE_KEY_WIDTH === 0) {
        cells.push({ char: '│', color: 'gray', backgroundColor: 'white' })
        continue
      }

      const white = whites[Math.floor(column / WHITE_KEY_WIDTH)]!
      const state = stateOf(white)
      const isLabelCell =
        row === BLACK_ROWS + WHITE_ROWS - 1 && column % WHITE_KEY_WIDTH === 2
      const shade = fillOf(monochrome, state, isInRange(white))
      cells.push({
        // A key out of reach has no letter to play it.
        char:
          isLabelCell && shade !== OUT_OF_RANGE ? label(white) : (shade ?? ' '),
        color: 'black',
        backgroundColor: whiteBackground(state, isInRange(white)),
        bold: state === 'down',
      })
    }

    rows.push(cells)
  }

  // Octave markers under each C.
  const markers: Cell[] = Array.from({ length: width }, () => ({ char: ' ' }))
  for (const [index, white] of whites.entries()) {
    if (noteName(white) !== 'C') {
      continue
    }

    const text = `C${octaveOf(white)}`
    for (const [offset, char] of [...text].entries()) {
      const column = index * WHITE_KEY_WIDTH + 1 + offset
      if (column >= width) {
        continue
      }

      const isPlayOctave = octaveOf(white) === playOctave
      markers[column] = {
        char,
        color: isPlayOctave ? 'yellow' : 'gray',
        bold: isPlayOctave,
      }
    }
  }

  rows.push(markers)
  addEdgeStrip(rows, notesPastEdge(startOctave, octaves, playOctave), stateOf)
  return rows
}

/**
Adds the edge strip to the key rows when some playable notes are past the
right edge.
*/
const addEdgeStrip = (
  rows: Cell[][],
  pastEdge: number[],
  stateOf: (midi: number) => KeyState
): void => {
  if (pastEdge.length === 0) {
    return
  }

  const lit = pastEdge.some((midi) => stateOf(midi) !== 'idle')
  for (const [index, row] of rows.entries()) {
    row.push(index < BLACK_ROWS + WHITE_ROWS ? edgeCell(lit) : { char: ' ' })
  }
}

const sameStyle = (a: Cell, b: Cell) =>
  a.color === b.color &&
  a.backgroundColor === b.backgroundColor &&
  a.bold === b.bold &&
  a.inverse === b.inverse

/**
A cell's colours in the current theme. Text on a key keeps the key's own
colours, white and black, in either theme; text on the terminal's own
background, like the octave markers, follows the theme.
*/
export const cellColors = ({
  color,
  backgroundColor,
}: Pick<Cell, 'color' | 'backgroundColor'>): {
  color?: string
  backgroundColor?: string
} =>
  backgroundColor === undefined
    ? { color: ink(color) }
    : {
        color,
        // Only a key out of reach changes, from grey to pale: the keys keep
        // their own white, black and lit colours.
        backgroundColor:
          backgroundColor === 'gray' ? paper(backgroundColor) : backgroundColor,
      }

function Row({ cells }: { readonly cells: Cell[] }) {
  const runs: Cell[] = []
  for (const cell of cells) {
    const last = runs.at(-1)
    if (last && sameStyle(last, cell)) {
      last.char += cell.char
    } else {
      runs.push({ ...cell })
    }
  }

  return (
    <Text wrap="truncate">
      {runs.map((run, index) => (
        <Text
          key={index}
          bold={run.bold}
          inverse={run.inverse}
          {...cellColors(run)}
        >
          {run.char}
        </Text>
      ))}
    </Text>
  )
}

export default function Keyboard(props: KeyboardProps) {
  const rows = layoutKeyboard(props)
  return (
    <Box flexDirection="column">
      {rows.map((cells, index) => (
        <Row key={index} cells={cells} />
      ))}
    </Box>
  )
}

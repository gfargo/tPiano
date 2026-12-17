import React from 'react'
import { Box, Text } from '@gfargo/tsoundkit/ink'
import { textWidth } from '../fit.js'
import {
  barTicksFor,
  BEATS_PER_BAR,
  PPQ,
  quantizeTicks,
  type LoopNote,
  type Quantize,
} from '../looper.js'
import {
  HIGHEST_MIDI,
  isAccent,
  PLAIN_VELOCITY,
  isBlackKey,
  LOWEST_MIDI,
  noteLabel,
} from '../notes.js'
import { ink } from '../theme.js'

/**
A note as the roll draws it: its pitch, where it starts, how long it is,
whether it is in the newest layer, and how hard it was struck (louder notes
start with a diamond).
*/
export type RollNote = Pick<LoopNote, 'midi' | 'tick' | 'length'> &
  Partial<Pick<LoopNote, 'velocity'>> & {
    newest: boolean
  }

export type PianoRollProps = {
  readonly notes: readonly RollNote[]
  /**
  Loop length in ticks, whole bars, or 0 before there is a loop.
  */
  readonly loopTicks: number
  /**
  Where the loop is, 0-1, or undefined when it isn't playing.
  */
  readonly position: number | undefined
  /**
  Recording on this pass: the playhead shows red.
  */
  readonly recording?: boolean
  /**
  The snap grid: its lines show between the beats.
  */
  readonly quantize?: Quantize
  /**
  Notes the player is holding, or the pedal is keeping, right now: their
  names light up.
  */
  readonly held?: ReadonlySet<number>
  /**
  Columns to draw in.
  */
  readonly width: number
  /**
  Rows to draw in, the bar numbers included.
  */
  readonly height: number
  /**
  A line for an empty roll, such as how to record a loop, or ways to say it
  from longest to shortest: the longest that fits is drawn, and none when
  none fits, rather than one cut off mid-word.
  */
  readonly hint?: string | readonly string[]
  /**
  How hard a plain key strikes: notes struck harder are drawn as accents.
  */
  readonly plainVelocity?: number
  /**
  Beats to a bar of the loop: where the bar lines go. Default 4.
  */
  readonly beatsPerBar?: number
}

type Cell = {
  char: string
  color?: string
  bold?: boolean
  dim?: boolean
  inverse?: boolean
}

/**
A row of the roll: the notes from `low` to `high`, one note unless the roll
is too short for every note the loop uses.
*/
export type PitchRow = { low: number; high: number }

/**
Columns for a row's name, such as "C#4+ ".
*/
export const ROLL_LABEL_WIDTH = 5
/**
Cells per bar to try for `beatsPerBar` beats, finest first: a whole number
of cells per beat, then two cells or one to a bar.
*/
const cellsPerBarFor = (beatsPerBar: number): number[] => [
  ...new Set([
    ...[16, 12, 8, 6, 4, 3, 2, 1].map((cells) => cells * beatsPerBar),
    2,
    1,
  ]),
]

/**
Cells per bar for `bars` bars in `columns` columns: the finest that fits and,
with a snap grid of `lines` lines a bar, lines up with it, so notes on the
grid sit evenly apart. Undefined when not even one cell a bar fits.
*/
const cellsPerBar = (
  bars: number,
  columns: number,
  lines: number,
  beatsPerBar: number
): number | undefined => {
  const fitting = cellsPerBarFor(beatsPerBar).filter(
    (cells) => bars * cells <= columns
  )
  return (
    fitting.find(
      (cells) => lines === 0 || cells % lines === 0 || lines % cells === 0
    ) ?? fitting[0]
  )
}

const NEWEST_START = '●'
const NEWEST_HOLD = '━'
const OLDER_START = '•'
const NEWEST_ACCENT = '◆'
const OLDER_ACCENT = '♦'
const OLDER_HOLD = '─'
const BAR = '│'
const BEAT = '┊'
const SNAP = '·'
const PLAYHEAD = '┃'
const PLAYHEAD_MARK = '▼'

const EPSILON = 1e-9

/**
The rows for `notes` in at most `rows` rows, highest first: every note from
a semitone below the lowest to one above the highest where they fit, then
only the notes the loop uses, then neighbouring notes sharing a row.
*/
export const pitchRows = (
  notes: ReadonlyArray<Pick<RollNote, 'midi'>>,
  rows: number
): PitchRow[] => {
  if (notes.length === 0 || rows < 1) {
    return []
  }

  const pitches = [...new Set(notes.map((note) => note.midi))].toSorted(
    (a, b) => b - a
  )
  const highest = pitches[0]!
  const lowest = pitches.at(-1)!
  for (const room of [1, 0]) {
    const top = Math.min(HIGHEST_MIDI, highest + room)
    const bottom = Math.max(LOWEST_MIDI, lowest - room)
    if (top - bottom + 1 <= rows) {
      return Array.from({ length: top - bottom + 1 }, (_, index) => ({
        low: top - index,
        high: top - index,
      }))
    }
  }

  const count = Math.min(rows, pitches.length)
  const groups: PitchRow[] = []
  for (let index = 0; index < count; index++) {
    const from = Math.round((index * pitches.length) / count)
    const to = Math.round(((index + 1) * pitches.length) / count)
    const group = pitches.slice(from, to)
    groups.push({ low: group.at(-1)!, high: group[0]! })
  }

  return groups
}

/**
Rows a roll of `notes` needs, its bar numbers included, in at most `most`
rows. An empty roll takes `empty` rows.
*/
export const rollHeight = (
  notes: ReadonlyArray<Pick<RollNote, 'midi'>>,
  most: number,
  empty: number
): number =>
  notes.length === 0
    ? Math.min(most, empty)
    : Math.min(most, 1 + pitchRows(notes, most - 1).length)

/**
Whether a line every `step` ticks falls in the cell from `start` to `end`.
*/
const lineIn = (start: number, end: number, step: number): boolean =>
  Math.ceil(start / step - EPSILON) * step < end - EPSILON

/**
What an empty cell shows: a bar line, a beat line, a snap line or nothing.
*/
const gridCell = (
  cell: number,
  { ticksPerCell, barTicks }: Pick<Grid, 'ticksPerCell' | 'barTicks'>,
  snap: number
): Cell => {
  const start = cell * ticksPerCell
  const end = start + ticksPerCell
  const line: Cell = { char: ' ', color: 'gray', dim: true }
  if (lineIn(start, end, barTicks)) {
    return { ...line, char: BAR }
  }

  // Beat and snap lines show only when they don't fill every cell.
  if (PPQ >= 2 * ticksPerCell - EPSILON && lineIn(start, end, PPQ)) {
    return { ...line, char: BEAT }
  }

  if (
    snap > 0 &&
    snap < PPQ &&
    snap >= 2 * ticksPerCell - EPSILON &&
    lineIn(start, end, snap)
  ) {
    return { ...line, char: SNAP }
  }

  return line
}

/**
How strongly a cell is drawn: 1 an older note held, 2 a newest-layer note
held, 3 an older note starting, 4 an older accent starting, 5 a newest-layer
note starting, 6 a newest-layer accent starting. A start shows over a held
note, an accent over a plain start, and the newest layer over older ones.
*/
const strength = (start: boolean, newest: boolean, accent: boolean): number =>
  start ? 3 + (newest ? 2 : 0) + (accent ? 1 : 0) : newest ? 2 : 1

const startChar = (newest: boolean, accent: boolean): string => {
  if (newest) {
    return accent ? NEWEST_ACCENT : NEWEST_START
  }

  return accent ? OLDER_ACCENT : OLDER_START
}

const noteCell = (mark: number, lit: boolean): Cell => {
  const newest = mark === 2 || mark >= 5
  const start = mark >= 3
  const accent = mark === 4 || mark === 6
  const char = start
    ? startChar(newest, accent)
    : newest
      ? NEWEST_HOLD
      : OLDER_HOLD
  return {
    char,
    color: newest ? 'yellow' : 'cyan',
    bold: newest || lit,
    inverse: lit,
  }
}

/**
Which cells a note covers, from its start, wrapping round the loop's end.
*/
const noteCells = (
  note: RollNote,
  loopTicks: number,
  cells: number,
  ticksPerCell: number
): number[] => {
  const first = Math.min(cells - 1, Math.floor(note.tick / ticksPerCell))
  const end = Math.ceil(
    (note.tick + Math.min(note.length, loopTicks)) / ticksPerCell - EPSILON
  )
  const count = Math.min(cells, Math.max(1, end - first))
  return Array.from({ length: count }, (_, index) => (first + index) % cells)
}

/**
Whether the loop is playing `note` at `tick`.
*/
const sounding = (note: RollNote, tick: number, loopTicks: number): boolean => {
  const since = (((tick - note.tick) % loopTicks) + loopTicks) % loopTicks
  return since < Math.min(note.length, loopTicks)
}

/**
A row's name: its note, with + when higher notes share the row.
*/
const rowLabel = (row: PitchRow): string =>
  `${noteLabel(row.low)}${row.high > row.low ? '+' : ''}`

/**
How the loop spreads over the roll's columns.
*/
type Grid = {
  loopTicks: number
  bars: number
  /**
  Ticks in a bar.
  */
  barTicks: number
  cells: number
  ticksPerCell: number
  playhead: number | undefined
  playColor: string
  /**
  Notes struck harder than this are drawn as accents.
  */
  plainVelocity: number
}

/**
The bar numbers where they fit, and ▼ over the playhead.
*/
const headerRow = ({
  bars,
  barTicks,
  cells,
  ticksPerCell,
  playhead,
  playColor,
}: Grid): Cell[] => {
  const header: Cell[] = Array.from(
    { length: ROLL_LABEL_WIDTH + cells },
    () => ({ char: ' ', color: 'gray', dim: true })
  )
  let free = 0
  for (let bar = 0; bar < bars; bar++) {
    const cell = Math.ceil((bar * barTicks) / ticksPerCell - EPSILON)
    const number = String(bar + 1)
    if (cell < free || cell + number.length > cells) {
      continue
    }

    for (const [offset, char] of [...number].entries()) {
      header[ROLL_LABEL_WIDTH + cell + offset]!.char = char
    }

    free = cell + number.length + 1
  }

  if (playhead !== undefined) {
    header[ROLL_LABEL_WIDTH + playhead] = {
      char: PLAYHEAD_MARK,
      color: playColor,
      bold: true,
    }
  }

  return header
}

/**
Rows of empty grid, with the hint along the middle one.
*/
const emptyRows = (
  grid: readonly Cell[],
  rows: number,
  hint: string | readonly string[] | undefined
): Cell[][] => {
  const empty = Array.from({ length: rows }, (): Cell[] => [
    { char: ' '.repeat(ROLL_LABEL_WIDTH) },
    ...grid.map((cell) => ({ ...cell })),
  ])
  const hints = typeof hint === 'string' ? [hint] : (hint ?? [])
  const shown = hints.find(
    (text) => text !== '' && textWidth(` ${text} `) <= grid.length
  )
  if (shown !== undefined) {
    const row = empty[Math.floor((rows - 1) / 2)]!
    for (const [offset, char] of [...` ${shown} `].entries()) {
      row[1 + offset] = { char }
    }
  }

  return empty
}

/**
What each cell of each row shows: how strongly a note is drawn there (0 for
none), and whether the loop is playing that note now.
*/
const markNotes = (
  notes: readonly RollNote[],
  rows: readonly PitchRow[],
  { loopTicks, cells, ticksPerCell, playhead, plainVelocity }: Grid,
  position: number | undefined
): { marks: number[][]; lit: boolean[][] } => {
  const tick =
    playhead === undefined || position === undefined
      ? undefined
      : position * loopTicks
  const marks = rows.map(() => Array.from({ length: cells }, () => 0))
  const lit = rows.map(() => Array.from({ length: cells }, () => false))
  for (const note of notes) {
    const row = rows.findIndex(
      ({ low, high }) => note.midi >= low && note.midi <= high
    )
    if (row === -1) {
      continue
    }

    const playing = tick !== undefined && sounding(note, tick, loopTicks)
    for (const [index, cell] of noteCells(
      note,
      loopTicks,
      cells,
      ticksPerCell
    ).entries()) {
      marks[row]![cell] = Math.max(
        marks[row]![cell]!,
        strength(
          index === 0,
          note.newest,
          note.velocity !== undefined && isAccent(note.velocity, plainVelocity)
        )
      )
      lit[row]![cell] ||= playing
    }
  }

  return { marks, lit }
}

/**
A row's name, lit while one of its notes is held.
*/
const labelCells = (row: PitchRow, held: ReadonlySet<number>): Cell[] => {
  const isHeld = [...held].some((midi) => midi >= row.low && midi <= row.high)
  const sharp = row.low === row.high && isBlackKey(row.low)
  const name = rowLabel(row)
  return [
    isHeld
      ? { char: name, color: 'cyan', bold: true, inverse: true }
      : { char: name, color: 'gray', dim: sharp },
    { char: ' '.repeat(ROLL_LABEL_WIDTH - name.length) },
  ]
}

/**
Builds the roll as rows of styled cells, the bar numbers first. Exported for
tests.
*/
export const layoutPianoRoll = ({
  notes,
  loopTicks,
  position,
  recording = false,
  quantize = 'off',
  held = new Set(),
  width,
  height,
  hint,
  plainVelocity = PLAIN_VELOCITY,
  beatsPerBar = BEATS_PER_BAR,
}: PianoRollProps): Cell[][] => {
  const columns = width - ROLL_LABEL_WIDTH
  if (columns < 4 || height < 2) {
    return []
  }

  // Before there is a loop, an empty bar.
  const barTicks = barTicksFor(beatsPerBar)
  const loop = loopTicks > 0 ? loopTicks : barTicks
  const bars = Math.max(1, Math.round(loop / barTicks))
  const snap = quantizeTicks(quantize)
  const perBar = cellsPerBar(
    bars,
    columns,
    snap > 0 ? barTicks / snap : 0,
    beatsPerBar
  )
  const cells = perBar === undefined ? columns : bars * perBar
  const shape: Grid = {
    loopTicks: loop,
    bars,
    barTicks,
    cells,
    ticksPerCell: loop / cells,
    playhead:
      position === undefined || loopTicks <= 0
        ? undefined
        : Math.min(cells - 1, Math.max(0, Math.floor(position * cells))),
    playColor: recording ? 'red' : 'green',
    plainVelocity,
  }
  const grid = Array.from({ length: cells }, (_, cell) =>
    cell === shape.playhead
      ? { char: PLAYHEAD, color: shape.playColor, bold: true }
      : gridCell(cell, shape, snap)
  )
  const header = headerRow(shape)
  const rows = loopTicks > 0 ? pitchRows(notes, height - 1) : []
  if (rows.length === 0) {
    return [header, ...emptyRows(grid, height - 1, hint)]
  }

  const { marks, lit } = markNotes(notes, rows, shape, position)
  return [
    header,
    ...rows.map((row, index): Cell[] => [
      ...labelCells(row, held),
      ...marks[index]!.map((mark, cell) =>
        mark === 0 ? { ...grid[cell]! } : noteCell(mark, lit[index]![cell]!)
      ),
    ]),
  ]
}

const sameStyle = (a: Cell, b: Cell) =>
  a.color === b.color &&
  a.bold === b.bold &&
  a.dim === b.dim &&
  a.inverse === b.inverse

/**
The loop on a time grid, a row per note: bar numbers along the top, `│` at
each bar, `┊` at each beat and `·` on the snap grid. A note of the newest
layer, the one Delete takes back, starts with ● and holds with ━; an older
note with • and ─. A louder note starts with ◆, or ♦ in an older layer.
Notes the loop is playing show in inverse video, and the
names of notes being held light up. The playhead is ▼ and ┃, red while
recording.
*/
export default function PianoRoll(props: PianoRollProps) {
  const rows = layoutPianoRoll(props)
  return (
    <Box flexDirection="column" flexShrink={0}>
      {rows.map((cells, index) => {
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
          <Text key={index} wrap="truncate">
            {runs.map((run, runIndex) => (
              <Text
                key={runIndex}
                bold={run.bold}
                dimColor={run.dim}
                inverse={run.inverse}
                color={ink(run.color)}
              >
                {run.char}
              </Text>
            ))}
          </Text>
        )
      })}
    </Box>
  )
}

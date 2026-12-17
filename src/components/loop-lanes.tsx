import React from 'react'
import { Box, Text } from '@gfargo/tsoundkit/ink'
import { barTicksFor, BEATS_PER_BAR, type LoopNote } from '../looper.js'
import { octaveOf } from '../notes.js'
import { ink } from '../theme.js'

/**
A note as the lanes draw it: its pitch, where it starts, and whether it is
in the newest layer.
*/
export type LaneNote = Pick<LoopNote, 'midi' | 'tick'> & {
  newest: boolean
}

export type LoopLanesProps = {
  notes: readonly LaneNote[]
  /**
  Loop length in ticks, whole bars.
  */
  loopTicks: number
  /**
  Where the loop is, 0-1, or undefined when it isn't playing.
  */
  position: number | undefined
  /**
  Recording on this pass: the playhead shows red.
  */
  recording?: boolean
  /**
  Columns to draw in.
  */
  width: number
  /**
  Most rows to use. Notes are split into lanes by octave, highest on top.
  */
  lanes: number
  /**
  Beats to a bar of the loop. Default 4.
  */
  beatsPerBar?: number
}

type Cell = {
  char: string
  color?: string
  bold?: boolean
  dim?: boolean
  inverse?: boolean
}

/**
Columns for the lane's label, such as "C4 ".
*/
const LABEL_WIDTH = 3
/**
Cells per bar to try for `beatsPerBar` beats, finest first: one cell is a
1/32 note at most, then two cells or one to a bar.
*/
const cellsPerBarFor = (beatsPerBar: number): number[] => [
  ...new Set([...[8, 4, 2, 1].map((cells) => cells * beatsPerBar), 2, 1]),
]

const NEWEST_START = '●'
const OLDER_START = '•'
const BEAT = '·'
const BAR = '│'

/**
How the grid fits in `columns`: cells per bar and whether bars get a
separator. A loop too long for even one cell and a separator per bar loses
the separators and spreads its cells across the width.
*/
const fitGrid = (
  bars: number,
  columns: number,
  beatsPerBar: number
): { cells: number; perBar: number | undefined } => {
  const perBar = cellsPerBarFor(beatsPerBar).find(
    (cells) => bars * (cells + 1) + 1 <= columns
  )
  return perBar === undefined
    ? { cells: Math.max(1, columns), perBar: undefined }
    : { cells: bars * perBar, perBar }
}

/**
Groups the octaves that have notes into at most `lanes` lanes, highest
first. Each lane holds a run of neighbouring octaves.
*/
const laneOctaves = (notes: readonly LaneNote[], lanes: number): number[][] => {
  const octaves = [
    ...new Set(notes.map((note) => octaveOf(note.midi))),
  ].toSorted((a, b) => b - a)
  if (octaves.length === 0) {
    return [[]]
  }

  const count = Math.max(1, Math.min(lanes, octaves.length))
  const groups: number[][] = []
  for (let index = 0; index < count; index++) {
    const from = Math.round((index * octaves.length) / count)
    const to = Math.round(((index + 1) * octaves.length) / count)
    groups.push(octaves.slice(from, to))
  }

  return groups
}

/**
What each cell of one lane holds: 2 where a note of the newest layer
starts, 1 where an older note starts, 0 where none does.
*/
const laneMarks = (
  notes: readonly LaneNote[],
  cells: number,
  ticksPerCell: number
): number[] => {
  const marks: number[] = Array.from({ length: cells }, () => 0)
  for (const note of notes) {
    const cell = Math.min(cells - 1, Math.floor(note.tick / ticksPerCell))
    marks[cell] = Math.max(marks[cell]!, note.newest ? 2 : 1)
  }

  return marks
}

const markCell = (mark: number, isBeat: boolean): Cell => {
  if (mark === 0) {
    return isBeat ? { char: BEAT, color: 'gray', dim: true } : { char: ' ' }
  }

  return mark === 2
    ? { char: NEWEST_START, color: 'yellow', bold: true }
    : { char: OLDER_START, color: 'cyan' }
}

/**
Builds the lanes as rows of styled cells. Exported for tests.
*/
export const layoutLoopLanes = ({
  notes,
  loopTicks,
  position,
  recording = false,
  width,
  lanes,
  beatsPerBar = BEATS_PER_BAR,
}: LoopLanesProps): Cell[][] => {
  if (loopTicks <= 0 || lanes < 1 || width <= LABEL_WIDTH + 2) {
    return []
  }

  const bars = Math.max(1, Math.round(loopTicks / barTicksFor(beatsPerBar)))
  const { cells, perBar } = fitGrid(bars, width - LABEL_WIDTH, beatsPerBar)
  const ticksPerCell = loopTicks / cells
  const cellsPerBeat = perBar === undefined ? 1 : perBar / beatsPerBar
  const playhead =
    position === undefined
      ? undefined
      : Math.min(cells - 1, Math.max(0, Math.floor(position * cells)))

  return laneOctaves(notes, lanes).map((octaves) => {
    const inLane = notes.filter((note) => octaves.includes(octaveOf(note.midi)))
    const marks = laneMarks(inLane, cells, ticksPerCell)
    const lowest = octaves.at(-1)
    const label = lowest === undefined ? '' : `C${lowest}`
    const row: Cell[] = [
      { char: label.padEnd(LABEL_WIDTH), color: 'gray', dim: true },
    ]
    const separator: Cell = { char: BAR, color: 'gray', dim: true }
    for (const [cell, mark] of marks.entries()) {
      if (perBar !== undefined && cell % perBar === 0) {
        row.push({ ...separator })
      }

      const isBeat = cellsPerBeat < 1 || cell % cellsPerBeat === 0
      const drawn = markCell(mark, isBeat)
      row.push(
        cell === playhead
          ? {
              ...drawn,
              dim: false,
              inverse: true,
              color: recording ? 'red' : 'green',
            }
          : drawn
      )
    }

    if (perBar !== undefined) {
      row.push({ ...separator })
    }

    return row
  })
}

const sameStyle = (a: Cell, b: Cell) =>
  a.color === b.color &&
  a.bold === b.bold &&
  a.dim === b.dim &&
  a.inverse === b.inverse

/**
The loop's notes under the loop line, one lane per octave (or run of
octaves): a mark where each note starts, a dot on each beat, bar separators,
and the playhead in inverse video. The newest layer, which
Delete takes back, is drawn with ● and older layers with •.
*/
export default function LoopLanes(props: LoopLanesProps) {
  const rows = layoutLoopLanes(props)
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

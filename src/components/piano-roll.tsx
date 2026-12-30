import React from 'react'
import {
  layoutRoll,
  PianoRoll as Roll,
  rollHeight as kitRollHeight,
  rollRows,
  type RollCell,
  type RollLayout,
  type RollLook,
  type RollRow,
} from '@gfargo/tsoundkit/piano-roll'
import type { LoopNote, Quantize } from '../looper.js'
import {
  HIGHEST_MIDI,
  isAccent,
  isBlackKey,
  LOWEST_MIDI,
  noteLabel,
  PLAIN_VELOCITY,
} from '../notes.js'

/**
A note as the roll draws it: its pitch, where it starts, how long it is,
whether it is in the newest layer, and how hard it was struck (louder notes
start with a diamond).
*/
export type RollNote = Pick<LoopNote, 'midi' | 'tick' | 'length'> &
  Partial<Pick<LoopNote, 'velocity'>> & {
    newest: boolean
    /**
    The one being edited.
    */
    picked?: boolean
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

/**
A row of the roll: the notes from `low` to `high`, one note unless the roll
is too short for every note the loop uses.
*/
export type PitchRow = RollRow

/**
Columns for a row's name, such as "C#4+ ".
*/
export const ROLL_LABEL_WIDTH = 5

const PIANO = { lowest: LOWEST_MIDI, highest: HIGHEST_MIDI }

/**
The roll as tPiano draws it: gray grid lines, the playhead down the rows, the newest
layer in yellow and older ones in cyan, and sharps dimmed.
*/
const LOOK: RollLook = {
  labelWidth: ROLL_LABEL_WIDTH,
  gridColor: 'gray',
  playheadLine: true,
  noteColor: { newest: 'yellow', older: 'cyan' },
  labelColor: 'gray',
  heldColor: 'cyan',
}

const rowsOf = (notes: ReadonlyArray<Pick<RollNote, 'midi'>>) =>
  notes.map((note) => ({ row: note.midi }))

/**
The rows for `notes` in at most `rows` rows, highest first: every note from
a semitone below the lowest to one above the highest where they fit, then
only the notes the loop uses, then neighbouring notes sharing a row.
*/
export const pitchRows = (
  notes: ReadonlyArray<Pick<RollNote, 'midi'>>,
  rows: number
): PitchRow[] => rollRows(rowsOf(notes), rows, PIANO)

/**
Rows a roll of `notes` needs, its bar numbers included, in at most `most`
rows. An empty roll takes `empty` rows.
*/
export const rollHeight = (
  notes: ReadonlyArray<Pick<RollNote, 'midi'>>,
  most: number,
  empty: number
): number => kitRollHeight(rowsOf(notes), most, empty, PIANO)

const layout = ({
  notes,
  plainVelocity = PLAIN_VELOCITY,
  ...props
}: PianoRollProps): RollLayout => ({
  ...LOOK,
  ...props,
  notes: notes.map((note) => ({
    row: note.midi,
    tick: note.tick,
    length: note.length,
    newest: note.newest,
    ...(note.picked === true && { picked: true }),
    accent:
      note.velocity !== undefined && isAccent(note.velocity, plainVelocity),
  })),
  span: PIANO,
  label: (row) => `${noteLabel(row.low)}${row.high > row.low ? '+' : ''}`,
  labelDim: (row) => row.low === row.high && isBlackKey(row.low),
})

/**
Builds the roll as rows of styled cells, the bar numbers first. Exported for
tests.
*/
export const layoutPianoRoll = (props: PianoRollProps): RollCell[][] =>
  layoutRoll(layout(props))

/**
The loop on a time grid, a row per note, drawn by tSoundKit's roll: bar
numbers along the top, `│` at each bar, `┊` at each beat and `·` on the
snap grid, ● and ━ for the newest layer, • and ─ for older ones, ◆ or ♦
for a louder note. The playhead is ▼ and ┃, red while recording.
*/
export default function PianoRoll(props: PianoRollProps) {
  return <Roll {...layout(props)} />
}

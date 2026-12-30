import React from 'react'
import { Box } from '@gfargo/tsoundkit/ink'
import type { NoteEditing } from '../note-editing.js'
import type { Looper } from '../looper.js'
import { KEYBOARD_ROWS, ROLL_GAP, type RollPlacement } from '../roll-layout.js'
import LoopLanes from './loop-lanes.js'
import PianoRoll, { rollHeight } from './piano-roll.js'

/*
Where the loop goes around the keyboard: its piano roll beside or below the
keys, or its lanes under the loop line, as the roll setting and the window
allow.
*/

/**
Rows an empty roll takes below the keyboard: the bar numbers and a few
rows of grid, with a hint.
*/
const EMPTY_ROLL_ROWS = 4

type Editor = NonNullable<NoteEditing['editor']>

type LanesProps = {
  readonly looper: Looper
  readonly width: number
  readonly rows: number
}

/**
The loop's notes under the loop line, once there is a loop and room.
*/
function Lanes({ looper, width, rows }: LanesProps) {
  if (!looper.hasLoop || rows < 1) {
    return null
  }

  return (
    <LoopLanes
      notes={looper.drawnNotes()}
      loopTicks={looper.loopTicks}
      position={looper.running ? looper.position() : undefined}
      recording={looper.recordingNow}
      width={width}
      lanes={rows}
      beatsPerBar={looper.beatsPerBar}
    />
  )
}

/**
Octaves the keyboard draws: a roll beside it can take some.
*/
export const keyboardOctaves = (
  looper: Looper | undefined,
  placement: RollPlacement,
  shown: number
): number => (looper && placement.kind === 'beside' ? placement.octaves : shown)

type PlayAreaProps = {
  readonly looper: Looper | undefined
  /**
  Says which note is being edited, to stand out on the roll.
  */
  readonly editor?: Editor | undefined
  readonly placement: RollPlacement
  /**
  The keys, what's playing and the loop line.
  */
  readonly keyboard: React.ReactNode
  readonly keyboardColumns: number
  readonly held: ReadonlySet<number>
  readonly width: number
  readonly roomy: boolean
  readonly plainVelocity: number
}

/**
The keyboard, with the loop's roll beside or below it, or its lanes under
the loop line.
*/
export default function PlayArea({
  looper,
  editor,
  placement,
  keyboard,
  keyboardColumns,
  held,
  width,
  roomy,
  plainVelocity,
}: PlayAreaProps) {
  if (!looper) {
    return (
      <Box flexDirection="column" flexGrow={1}>
        {keyboard}
      </Box>
    )
  }

  switch (placement.kind) {
    case 'beside': {
      return (
        <Box flexDirection="column" flexGrow={1}>
          <Box flexShrink={0}>
            <Box flexDirection="column" flexShrink={0} width={keyboardColumns}>
              {keyboard}
            </Box>
            <Box marginLeft={ROLL_GAP} marginTop={roomy ? 1 : 0}>
              <Roll
                plainVelocity={plainVelocity}
                looper={looper}
                editor={editor}
                held={held}
                width={placement.width}
                height={placement.height}
                emptyHeight={KEYBOARD_ROWS}
              />
            </Box>
          </Box>
        </Box>
      )
    }

    case 'below': {
      return (
        <Box flexDirection="column" flexGrow={1}>
          {keyboard}
          <Roll
            plainVelocity={plainVelocity}
            looper={looper}
            editor={editor}
            held={held}
            width={placement.width}
            height={placement.height}
            emptyHeight={EMPTY_ROLL_ROWS}
          />
        </Box>
      )
    }

    case 'alone': {
      return (
        <Box flexDirection="column" flexGrow={1} marginTop={roomy ? 1 : 0}>
          <Roll
            plainVelocity={plainVelocity}
            looper={looper}
            editor={editor}
            held={held}
            width={placement.width}
            height={placement.height - (roomy ? 1 : 0)}
            emptyHeight={EMPTY_ROLL_ROWS}
          />
        </Box>
      )
    }

    case 'lanes': {
      return (
        <Box flexDirection="column" flexGrow={1}>
          {keyboard}
          <Lanes looper={looper} width={width} rows={placement.rows} />
        </Box>
      )
    }
  }
}

type RollProps = {
  readonly looper: Looper
  readonly editor: Editor | undefined
  readonly held: ReadonlySet<number>
  readonly width: number
  /**
  Most rows the roll can take.
  */
  readonly height: number
  /**
  Rows it takes while there's nothing to draw.
  */
  readonly emptyHeight: number
  readonly plainVelocity: number
}

/**
The loop on a piano roll, beside or below the keyboard. An empty roll is an
empty grid: the loop line under the keys says what Enter does.
*/
function Roll({
  looper,
  editor,
  held,
  width,
  height,
  emptyHeight,
  plainVelocity,
}: RollProps) {
  const drawn = looper.hasLoop ? looper.drawnNotes() : []
  const notes = editor?.active
    ? drawn.map((note) => ({ ...note, picked: editor.isPicked(note) }))
    : drawn
  return (
    <PianoRoll
      notes={notes}
      loopTicks={looper.loopTicks}
      position={looper.running ? looper.position() : undefined}
      recording={looper.recordingNow}
      quantize={looper.quantize}
      held={held}
      width={width}
      height={rollHeight(notes, height, emptyHeight)}
      plainVelocity={plainVelocity}
      beatsPerBar={looper.beatsPerBar}
    />
  )
}

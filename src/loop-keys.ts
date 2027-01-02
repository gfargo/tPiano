import type { JamButton } from '@gfargo/tsoundkit/jam'
import { actionKeyLabel, type SharedAction } from '@gfargo/tsoundkit/keymap'
import { SNAP_GRID } from '@gfargo/tsoundkit/looper'
import type { Quantize } from '@gfargo/tsoundkit/quantize'
import {
  capturedText,
  doubledAgainText,
  undoubledText,
} from '@gfargo/tsoundkit/loop-text'
import { clearedMessage, unclearedMessage } from '@gfargo/tsoundkit/undo'
import { KEYS } from './keys.js'
import type { Looper } from './looper.js'
import { noteLabel } from './notes.js'

/*
What the loop keys do to the looper, and what they tell the player.
*/

/**
Take back the newest note, or with --undo 0 the newest layer. Returns what
to tell the player, if anything.
*/
const undoLast = (looper: Looper): string | undefined => {
  if (looper.undoNotes === 0 && !looper.canTakeBackClear) {
    return looper.undoLayer() ? undefined : 'Nothing to undo'
  }

  const undone = looper.undoNote()
  switch (undone.result) {
    case 'undone': {
      return `Took back ${noteLabel(undone.note.midi)}`
    }

    case 'unsnapped': {
      return `Put ${notesText(undone.moved)} back where you played them`
    }

    case 'unedited': {
      return `Put ${noteLabel(undone.note.midi)} back as it was`
    }

    case 'unremoved': {
      return `Brought back ${noteLabel(undone.note.midi)}`
    }

    case 'undoubled': {
      return undoubledText(undone.bars)
    }

    case 'uncleared': {
      return unclearedMessage('the loop')
    }

    case 'used-up': {
      return `${actionKeyLabel(KEYS, 'takeBackNote', { first: true })} takes back the last ${looper.undoNotes} notes; ${actionKeyLabel(KEYS, 'takeBackLayer', { first: true })} takes back a whole layer`
    }

    case 'nothing': {
      return 'Nothing to undo'
    }
  }
}

const notesText = (count: number): string =>
  count === 1 ? '1 note' : `${count} notes`

/**
Snap the notes already in the loop to its grid. Returns what to tell the
player.
*/
export const snapLoopNow = (looper: Looper): string => {
  const snapped = looper.snapLoop()
  switch (snapped.result) {
    case 'snapped': {
      const undo =
        looper.undoNotes > 0
          ? `; ${actionKeyLabel(KEYS, 'takeBackNote', { first: true })} puts them back`
          : ''
      return `Snapped ${notesText(snapped.moved)} to ${snapped.quantize}${undo}`
    }

    case 'on-grid': {
      return `Every note is on the ${looper.quantize} grid already`
    }

    case 'grid-off': {
      return 'Pick a grid with 8 first, then * snaps the loop to it'
    }

    case 'no-loop': {
      return 'Nothing to snap yet'
    }
  }
}

const gridText = (quantize: Quantize): string =>
  quantize === 'off' ? 'Snap off' : `Snap to ${quantize} notes`

/**
Keep the grid moved on to, and add what went wrong when it couldn't be kept.
*/
const keepGrid = (
  text: string,
  quantize: Quantize,
  keepQuantize: LoopKeyOptions['keepQuantize']
): string => {
  const problem = keepQuantize?.(quantize)
  return problem === undefined ? text : `${text}. ${problem}`
}

/**
Quantise on a controller: it snaps the notes in the loop. Before there are any
it moves on to the next grid, as 8 does.
*/
const pressQuantize = (
  looper: Looper,
  keepQuantize: LoopKeyOptions['keepQuantize']
): string => {
  const pressed = looper.pressQuantize()
  switch (pressed.result) {
    case 'snapped': {
      const undo = looper.undoNotes > 0 ? '; Undo puts them back' : ''
      return `Snapped ${notesText(pressed.moved)} to ${pressed.quantize}${undo}`
    }

    case 'grid': {
      return keepGrid(
        gridText(pressed.quantize),
        pressed.quantize,
        keepQuantize
      )
    }

    case 'on-grid': {
      const grid = looper.quantize === 'off' ? SNAP_GRID : looper.quantize
      return `Every note is on the ${grid} grid already: hold Quantise for the next grid`
    }

    case 'grid-off':
    case 'no-loop': {
      return 'Nothing to snap yet'
    }
  }
}

/**
Quantise held on a controller: the next grid. Straight after a snap the loop
is snapped to that one instead.
*/
export const holdQuantize = (
  looper: Looper,
  keepQuantize?: LoopKeyOptions['keepQuantize']
): string => {
  const { quantize, moved } = looper.holdQuantize()
  const text =
    moved === undefined
      ? gridText(quantize)
      : quantize === 'off'
        ? 'Snap off: the notes are back where you played them'
        : moved === 0
          ? `Every note is on the ${quantize} grid already`
          : `Snapped ${notesText(moved)} to ${quantize}`
  return keepGrid(text, quantize, keepQuantize)
}

/**
Bring back the note or layer taken back last. Returns what to tell the
player.
*/
const bringBackLast = (looper: Looper): string => {
  const back = looper.bringBack()
  switch (back.result) {
    case 'note': {
      return `Brought back ${noteLabel(back.note.midi)}`
    }

    case 'layer': {
      return 'Brought back a layer'
    }

    case 'snapped': {
      return `Snapped ${notesText(back.moved)} again`
    }

    case 'edited': {
      return `Changed ${noteLabel(back.note.midi)} again`
    }

    case 'removed': {
      return `Removed ${noteLabel(back.note.midi)} again`
    }

    case 'doubled': {
      return doubledAgainText(back.bars)
    }

    case 'cleared': {
      return clearedMessage('the loop')
    }

    case 'nothing': {
      return 'Nothing to bring back'
    }
  }
}

const armedText = (looper: Looper): string | undefined =>
  looper.state === 'armed' ? 'Play a note to start recording' : undefined

/**
Do what a loop button on a MIDI controller asks. They do what the keys do,
but Play only plays, Stop only stops, and Record that ends the first take
doesn't go on recording. Returns what to tell the player.
*/
export const pressLoopButton = (
  looper: Looper,
  button: Exclude<
    JamButton,
    'mute' | 'previous' | 'next' | 'previousTrack' | 'nextTrack'
  >,
  options: Omit<LoopKeyOptions, 'bigStep'> = {}
): string | undefined => {
  switch (button) {
    case 'play': {
      if (!looper.running) {
        looper.play()
      }

      return armedText(looper)
    }

    case 'stop': {
      if (looper.running) {
        looper.stopKeepingTake()
      }

      return undefined
    }

    case 'restart': {
      if (looper.running) {
        looper.stopKeepingTake()
      }

      looper.play()
      return armedText(looper)
    }

    case 'loop': {
      if (looper.closeTake()) {
        return undefined
      }

      return looper.state === 'armed'
        ? 'Play a note to start recording'
        : 'No loop yet: Record starts one'
    }

    case 'undo': {
      const bars = looper.undoDouble()
      if (bars !== undefined) {
        return undoubledText(bars)
      }

      const unsnapped = looper.undoSnap()
      if (unsnapped !== undefined) {
        return `Put ${notesText(unsnapped)} back where you played ${unsnapped === 1 ? 'it' : 'them'}`
      }

      const problem = actOnLoop(looper, 'takeBackLayer', {
        ...options,
        bigStep: false,
      })
      return looper.hasLoop && looper.notes().length === 0
        ? 'The loop is empty: hold Undo to clear its length too'
        : (problem ?? 'Took back the last layer')
    }

    case 'record': {
      // The first take ends here. The key goes on overdubbing, but someone
      // at the controller may be about to play over the loop.
      if (looper.state === 'first') {
        looper.closeTake()
        return 'Loop closed: Record adds to it'
      }

      return actOnLoop(looper, button, { ...options, bigStep: false })
    }

    case 'capture': {
      return capturedText(looper.capture())
    }

    case 'quantize': {
      return pressQuantize(looper, options.keepQuantize)
    }

    case 'click': {
      return actOnLoop(looper, button, { ...options, bigStep: false })
    }
  }
}

type LoopKeyOptions = {
  /**
  Shift was held: the tempo keys move by 5.
  */
  bigStep: boolean
  /**
  Keeps the grid 8 moved on to. Returns why it couldn't, if it couldn't.
  */
  keepQuantize?: (quantize: Quantize) => string | undefined
}

/**
Do what a loop key asks: Enter records, Space plays or stops, Backspace takes
back the last note (or a clear), Delete, Shift+Backspace or Alt+Backspace
the last layer, Ctrl+Y brings back what they took, - and = change the tempo,
0 taps it, 5 the click, 8 the grid. Returns what to tell the player. The app
handles \\, which asks before it clears, and 9, which saves the loop.
*/
export const actOnLoop = (
  looper: Looper,
  action: SharedAction,
  { bigStep, keepQuantize }: LoopKeyOptions
): string | undefined => {
  switch (action) {
    case 'record': {
      looper.record()
      break
    }

    case 'playStop': {
      looper.playStop()
      break
    }

    case 'takeBackNote': {
      return undoLast(looper)
    }

    case 'takeBackLayer': {
      // A clear comes back with Delete too, as it is all the layers.
      if (looper.canTakeBackClear) {
        return undoLast(looper)
      }

      return looper.undoLayer() ? undefined : 'Nothing to undo'
    }

    case 'bringBack': {
      return bringBackLast(looper)
    }

    case 'tempoDown':
    case 'tempoUp': {
      const step = (bigStep ? 5 : 1) * (action === 'tempoUp' ? 1 : -1)
      looper.setTempo(looper.tempo + step)
      break
    }

    case 'tapTempo': {
      const tempo = looper.tap()
      return tempo === undefined
        ? 'Tap 0 again to set the tempo'
        : `Tempo ${tempo} bpm`
    }

    case 'click': {
      looper.toggleMetronome()
      break
    }

    case 'quantize': {
      const quantize = looper.cycleQuantize()
      return keepGrid(gridText(quantize), quantize, keepQuantize)
    }

    case 'clear':
    case 'exportMidi':
    case 'snapLoop':
    case 'sampleSets':
    case 'help':
    case 'silence':
    case 'suspend':
    case 'quit': {
      // The app handles \\ and 9 itself (and quits on Ctrl+C before a key
      // gets here); the rest aren't loop keys.
      break
    }
  }

  return undefined
}

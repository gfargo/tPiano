import process from 'node:process'
import { useApp, useInput, useWindowSize, type Key } from 'ink'
import React, {
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from 'react'
import { Box, Text } from '@gfargo/tsoundkit/ink'
import { KeyTracker, type InputMode } from '@gfargo/tsoundkit/key-tracker'
import { CannotSuspendError, suspendToShell } from '@gfargo/tsoundkit/terminal'
import { installHint, SilentOutput, type NoteOutput } from './audio/output.js'
import LoopLanes from './components/loop-lanes.js'
import LoopLine, { loopView } from './components/loop-line.js'
import Keyboard, {
  notesPastEdge,
  octavesThatFit,
  type KeyState,
} from './components/keyboard.js'
import { Looper, type HeldNote, type LoopSettings } from './looper.js'
import {
  clampOctave,
  isInRange,
  MAX_OCTAVE,
  midiForKey,
  noteLabel,
} from './notes.js'
import { loopToMidi, writeNewFile } from './midi.js'
import { LoopSync, syncStatus, type BeatLink } from './sync.js'
import { TapFilter } from './tap-filter.js'

export type AppProps = {
  readonly initialOctave?: number
  readonly initialOctaves?: number
  readonly output?: NoteOutput
  readonly muted?: boolean
  /**
  The loop's tempo, grid and click to start with.
  */
  readonly loop?: LoopSettings
  /**
  Where the 9 key saves the loop as MIDI. Defaults to the current directory.
  */
  readonly exportDirectory?: string
  /**
  A line to show under the keyboard until something else needs the space,
  e.g. how to get faster sound.
  */
  readonly notice?: string
  /**
  The link to other apps playing in time, from --sync.
  */
  readonly sync?: BeatLink
}

const PEDAL = ' '
const NO_SOUND = new SilentOutput()
const MAX_DISPLAY_OCTAVES = 4
/**
Most rows the loop's lanes take, one per octave (or run of octaves).
*/
const MAX_LOOP_LANES = 3

/**
Smallest window tPiano draws in: one octave of keys, the status line and the
footer. Below it, a message asks for a bigger window.
*/
export const MIN_COLUMNS = 44
export const MIN_ROWS = 12
/**
From this height up, blank rows pad the screen and frame the keyboard.
*/
const ROOMY_ROWS = 16

/**
How the pedal works, which depends on whether key releases are reported.
*/
const pedalText: Record<InputMode, string> = {
  unknown: 'sustain pedal',
  native: 'sustain pedal (hold it down)',
  estimated: 'sustain pedal (tap it on, tap again to let go)',
}

const modeText: Record<InputMode, string> = {
  unknown: 'waiting for the first key',
  native: 'reported by your terminal',
  estimated:
    "estimated (this terminal doesn't report key releases, so a held note may sound twice)",
}

const HELP: Array<[string, string]> = [
  ["A S D F G H J K L ; '", 'play notes'],
  ['W E T Y U O P', 'play the sharps'],
  ['Space', 'sustain pedal'],
  ['Z X  or  ↓ ↑', 'octave down / up'],
  ['← →', 'show fewer / more octaves'],
  ['Enter', 'loop: record, close the loop, overdub'],
  ['Tab', 'loop: play / stop (stopping the first take keeps it)'],
  ['Backspace', 'loop: take back the last note (Delete: the last layer)'],
  ['\\', 'loop: clear (press twice)'],
  ['- =  0', 'loop tempo (Shift: ±5), or tap it on 0'],
  ['5  8  9', 'loop click on / off, snap to a grid, save as MIDI'],
  ['M', 'mute'],
  ['Esc', 'all notes off, or close this help'],
  ['?', 'show or hide this help'],
  ['Ctrl+Z', 'suspend (type fg to come back)'],
  ['Ctrl+C', 'quit'],
]

const FOOTER = "A–' play  W–P sharps  Space pedal  Z X octave  ? help"
const NARROW_FOOTER = 'Space pedal  Z X octave  ? help'

/**
No notes sounding, typed so the mirror can take any set later.
*/
const noNotes: ReadonlySet<number> = new Set()

export default function App({
  initialOctave = 4,
  initialOctaves = 2,
  output = NO_SOUND,
  muted: initiallyMuted = false,
  loop: loopSettings,
  exportDirectory,
  // A blank line keeps the footer still when there is nothing to say.
  notice = ' ',
  sync,
}: AppProps) {
  const hasSound = output.kind !== 'silent'
  const { columns, rows } = useWindowSize()
  const { suspendTerminal } = useApp()

  const [octave, setOctave] = useState(() => clampOctave(initialOctave))
  const [octaves, setOctaves] = useState(initialOctaves)
  const [down, setDown] = useState<ReadonlyMap<string, number>>(() => new Map())
  const [sounding, setSounding] = useState<ReadonlySet<number>>(() => new Set())
  const [sustain, setSustain] = useState(false)
  const [muted, setMuted] = useState(initiallyMuted || !hasSound)
  const [mode, setMode] = useState<InputMode>('unknown')
  const [showHelp, setShowHelp] = useState(false)
  const [error, setError] = useState<string | undefined>()
  const [message, setMessage] = useState<string | undefined>()
  const [confirmClear, setConfirmClear] = useState(false)
  // Bumped to redraw when the loop changes or moves on.
  const [, redraw] = useReducer((count: number) => count + 1, 0)

  const looper = useMemo(
    () =>
      output.loopEngine
        ? new Looper(output.loopEngine, loopSettings)
        : undefined,
    // The settings only matter when the looper is made.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [output]
  )
  const looperRunning = looper?.running === true

  // Mutable mirrors of state for the input callbacks, which run outside render.
  // Tells taps from auto-repeat where the terminal reports no releases.
  const tapFilter = useMemo(() => new TapFilter(), [])
  const liveRef = useRef({
    octave,
    sustain,
    muted,
    down: new Map<string, number>(),
    sounding: noNotes,
    // Notes being recorded into the loop, by key, until they stop sounding.
    recorded: new Map<number, HeldNote>(),
  })
  useEffect(() => {
    liveRef.current.octave = octave
    liveRef.current.sustain = sustain
    liveRef.current.muted = muted
  }, [octave, sustain, muted])

  // Keep the mirror current at once, so a key event that lands before the
  // next render already sees the change.
  const changeSustain = useCallback((on: boolean) => {
    liveRef.current.sustain = on
    setSustain(on)
  }, [])

  // The mirror changes at once and the state follows, so the input callbacks
  // never act on notes from inside a state updater.
  const changeSounding = useCallback((next: ReadonlySet<number>) => {
    liveRef.current.sounding = next
    setSounding(next)
  }, [])

  // A note stops being recorded when it stops sounding.
  const endRecorded = useCallback(
    (midi: number) => {
      const handle = liveRef.current.recorded.get(midi)
      if (!handle) {
        return
      }

      liveRef.current.recorded.delete(midi)
      looper?.noteEnd(handle)
    },
    [looper]
  )

  const endAllRecorded = useCallback(() => {
    for (const midi of liveRef.current.recorded.keys()) {
      endRecorded(midi)
    }
  }, [endRecorded])

  useEffect(
    () =>
      output.listen({
        noteEnd(midi) {
          endRecorded(midi)
          changeSounding(without(liveRef.current.sounding, midi))
        },
        problem(problem) {
          // Newer than any message, so it takes the line.
          setMessage(undefined)
          setError(problem)
        },
        // Sound moved to another player: the header shows its name.
        notice: setMessage,
      }),
    [output, endRecorded, changeSounding]
  )

  useEffect(() => {
    if (!looper) {
      return undefined
    }

    // Started with --mute, the loop and its click are muted too.
    looper.setMuted(liveRef.current.muted)
    const stopListening = looper.listen(() => {
      redraw()
    })
    return () => {
      stopListening()
      looper.dispose()
    }
  }, [looper])

  // In time with other apps: the loop starts and stays on the shared beat
  // grid, and the tempo goes both ways.
  useEffect(() => {
    if (!sync) {
      return undefined
    }

    const stopListening = sync.onChange(({ reason }) => {
      // Who leads and who's playing show on the status line.
      if (reason !== 'tempo') {
        redraw()
      }
    })
    const loopSync =
      looper && output.frameClock
        ? new LoopSync({
            link: sync,
            clock: output.frameClock,
            looper,
            onTempo(tempo, app = 'Another app') {
              setMessage(`${app} set the tempo to ${Math.round(tempo)} bpm`)
            },
          })
        : undefined
    return () => {
      stopListening()
      loopSync?.dispose()
    }
  }, [sync, looper, output])

  // Redraw while the loop runs, so its position moves.
  useEffect(() => {
    if (!looperRunning) {
      return undefined
    }

    const timer = setInterval(() => {
      redraw()
    }, 100)
    return () => {
      clearInterval(timer)
    }
  }, [looperRunning])

  const startNote = useCallback(
    (midi: number) => {
      changeSounding(new Set(liveRef.current.sounding).add(midi))
      if (liveRef.current.muted) {
        return
      }

      // Striking a ringing key again ends the note it replaces.
      endRecorded(midi)
      output.noteOn(midi)
      const handle = looper?.noteStart(midi)
      if (handle) {
        liveRef.current.recorded.set(midi, handle)
      }
    },
    [output, looper, endRecorded, changeSounding]
  )

  const stopNote = useCallback(
    (midi: number) => {
      output.noteOff(midi)
      endRecorded(midi)
      changeSounding(without(liveRef.current.sounding, midi))
    },
    [output, endRecorded, changeSounding]
  )

  const stopUnheldNotes = useCallback(() => {
    const held = new Set(liveRef.current.down.values())
    const kept = new Set<number>()
    for (const midi of liveRef.current.sounding) {
      if (held.has(midi)) {
        kept.add(midi)
      } else {
        output.noteOff(midi)
        endRecorded(midi)
      }
    }

    changeSounding(kept)
  }, [output, endRecorded, changeSounding])

  // Space where the terminal reports no key releases.
  const togglePedal = useCallback(() => {
    if (liveRef.current.sustain) {
      changeSustain(false)
      stopUnheldNotes()
    } else {
      changeSustain(true)
    }
  }, [changeSustain, stopUnheldNotes])

  useEffect(
    () => () => {
      tapFilter.dispose()
    },
    [tapFilter]
  )

  // The tracker's callbacks read liveRef only when a key event arrives, never
  // while rendering.
  const tracker = useMemo(
    () =>
      // eslint-disable-next-line react-hooks/refs
      new KeyTracker({
        onDown(key) {
          if (key === PEDAL) {
            changeSustain(true)
            return
          }

          const midi = midiForKey(key, liveRef.current.octave)
          if (midi === undefined || !isInRange(midi)) {
            return
          }

          liveRef.current.down.set(key, midi)
          setDown(new Map(liveRef.current.down))
          startNote(midi)
        },
        onUp(key) {
          if (key === PEDAL) {
            changeSustain(false)
            stopUnheldNotes()
            return
          }

          const midi = liveRef.current.down.get(key)
          if (midi === undefined) {
            return
          }

          liveRef.current.down.delete(key)
          setDown(new Map(liveRef.current.down))
          if (liveRef.current.sustain) {
            return
          }

          if (tracker.mode === 'native') {
            stopNote(midi)
          } else if (liveRef.current.muted) {
            // Nothing is sounding, so no player will say when the note
            // ends: let it go now, or the pedal would show it ringing.
            endRecorded(midi)
            changeSounding(without(liveRef.current.sounding, midi))
          }

          // Otherwise, without real key releases, let estimated notes ring
          // out naturally.
        },
      }),
    [
      startNote,
      stopNote,
      stopUnheldNotes,
      changeSustain,
      changeSounding,
      endRecorded,
    ]
  )

  useEffect(
    () => () => {
      tracker.dispose()
      output.stopAll()
    },
    [tracker, output]
  )

  // The keyboard is drawn inside one column of padding on each side.
  const maxOctaves = octavesThatFit(
    (columns > 0 ? columns : 80) - 2,
    MAX_DISPLAY_OCTAVES
  )
  const shownOctaves = Math.max(1, Math.min(octaves, maxOctaves))
  const startOctave = Math.max(
    0,
    Math.min(octave, MAX_OCTAVE + 1 - shownOctaves)
  )

  const changeOctave = (next: number) => {
    liveRef.current.octave = clampOctave(next)
    setOctave(liveRef.current.octave)
  }

  /**
  The loop's keys. Returns whether `key` was one of them.
  */
  const loopKey = (input: string, key: Key): boolean => {
    if (!isLoopKey(input, key)) {
      if (confirmClear) {
        setConfirmClear(false)
        setMessage(undefined)
      }

      return false
    }

    if (!looper) {
      // Sound turned off with --output none is a choice, not a missing
      // player: installing one wouldn't help.
      setMessage(
        output.kind === 'silent' && output.name === 'off'
          ? "Sound is off (--output none), so the loop can't play"
          : `Looping needs a player that streams audio. For one: ${installHint()}`
      )
      return true
    }

    const result = actOnLoop(
      looper,
      input,
      key,
      confirmClear,
      exportDirectory ?? process.cwd()
    )
    if (result.cleared) {
      endAllRecorded()
    }

    setConfirmClear(result.confirmClear)
    setMessage(result.message)
    return true
  }

  useInput((input, key) => {
    const type = key.eventType
    const character = input.toLowerCase()

    if (character === PEDAL) {
      if (type === undefined) {
        // Without key releases the pedal can't be held, so Space toggles it.
        tracker.noteLegacyInput()
        setMode(tracker.mode)
        tapFilter.tap(PEDAL, togglePedal)
        return
      }

      tracker.handle(PEDAL, type)
      setMode(tracker.mode)
      return
    }

    if (midiForKey(character, octave) !== undefined && !key.ctrl && !key.meta) {
      tracker.handle(character, type)
      setMode(tracker.mode)
      return
    }

    // Everything below acts once, on press, but holding Backspace keeps
    // taking back notes, as it keeps deleting letters.
    if (!actsNow(key)) {
      return
    }

    if (type === undefined) {
      tracker.noteLegacyInput()
    }

    setMode(tracker.mode)

    if (key.ctrl) {
      if (character === 'z') {
        // Let go of every note first: nothing can stop them while suspended.
        tracker.releaseAll()
        changeSustain(false)
        looper?.stop()
        endAllRecorded()
        output.stopAll()
        changeSounding(new Set())
        suspendToShell(suspendTerminal).catch((error_: unknown) => {
          setMessage(
            error_ instanceof CannotSuspendError
              ? `${error_.message}: this terminal has no job control`
              : `Couldn't suspend: ${error_ instanceof Error ? error_.message : String(error_)}`
          )
        })
      }

      return
    }

    if (loopKey(input, key)) {
      return
    }

    if (character === 'x' || character === 'z') {
      const step = character === 'x' ? 1 : -1
      const act = () => {
        changeOctave(liveRef.current.octave + step)
      }

      // Holding Z or X where releases are estimated sends a stream of them:
      // one press moves one octave.
      if (type === undefined) {
        tapFilter.tap(character, act)
      } else {
        act()
      }
    } else if (key.upArrow) {
      changeOctave(liveRef.current.octave + 1)
    } else if (key.downArrow) {
      changeOctave(liveRef.current.octave - 1)
    } else if (key.rightArrow) {
      setOctaves(Math.min(maxOctaves, shownOctaves + 1))
    } else if (key.leftArrow) {
      setOctaves(Math.max(1, shownOctaves - 1))
    } else if (character === 'm') {
      if (!hasSound) {
        return
      }

      const nextMuted = !liveRef.current.muted
      if (nextMuted) {
        output.stopAll()
        endAllRecorded()
      }

      looper?.setMuted(nextMuted)
      liveRef.current.muted = nextMuted
      setMuted(nextMuted)
    } else if (showHelp && key.escape) {
      setShowHelp(false)
    } else if (key.escape) {
      tracker.releaseAll()
      changeSustain(false)
      endAllRecorded()
      output.stopAll()
      changeSounding(new Set())
    } else if (character === '?' || character === '/') {
      setShowHelp((previous) => !previous)
    }
  })

  const heldNotes = new Set(down.values())
  const stateOf = (midi: number): KeyState => {
    if (heldNotes.has(midi)) {
      return 'down'
    }

    if (sustain && sounding.has(midi)) {
      return 'ringing'
    }

    return 'idle'
  }

  const playing = [
    ...new Set([...heldNotes, ...(sustain ? sounding : [])]),
  ].toSorted((a, b) => a - b)

  let soundText = `sound: ${output.name}`
  if (!hasSound) {
    soundText =
      output.name === 'off'
        ? 'sound: off'
        : 'sound: no player found (see --help)'
  } else if (muted) {
    soundText = 'sound: muted'
  }

  const width = columns > 0 ? columns : 80
  const height = rows > 0 ? rows : 24
  if (width < MIN_COLUMNS || height < MIN_ROWS) {
    return (
      <Box flexDirection="column">
        <Text bold>tPiano needs a bigger window</Text>
        <Text>
          It&apos;s {width}×{height}; make it at least {MIN_COLUMNS}×{MIN_ROWS}.
        </Text>
        <Text dimColor>Ctrl+C quits.</Text>
      </Box>
    )
  }

  // Short windows lose the blank rows first.
  const roomy = height >= ROOMY_ROWS

  return (
    <Box
      flexDirection="column"
      paddingX={1}
      paddingY={roomy ? 1 : 0}
      height={height}
    >
      {/* The header, error line and footer never shrink; the middle does. */}
      <Box flexShrink={0}>
        <Text wrap="truncate-end">
          <Text bold color="cyan">
            tPiano
          </Text>
          <Text>{`  octave ${octave}  `}</Text>
          <Text bold={sustain} color={sustain ? 'yellow' : undefined}>
            sustain {sustain ? 'on' : 'off'}
          </Text>
          <Text dimColor={muted || !hasSound}>{`  ${soundText}`}</Text>
          {mode === 'estimated' ? (
            <Text dimColor>{'  releases estimated'}</Text>
          ) : null}
        </Text>
      </Box>
      {showHelp ? (
        <Box
          flexDirection="column"
          flexGrow={1}
          marginTop={roomy ? 1 : 0}
          overflow="hidden"
        >
          <Help width={width - 2} mode={mode} synced={sync !== undefined} />
        </Box>
      ) : (
        <Box flexDirection="column" flexGrow={1}>
          <Box marginY={roomy ? 1 : 0}>
            <Keyboard
              startOctave={startOctave}
              octaves={shownOctaves}
              playOctave={octave}
              stateOf={stateOf}
            />
          </Box>
          <PlayingLine
            notes={playing}
            pastEdge={notesPastEdge(startOctave, shownOctaves, octave)}
          />
          {looper ? <LoopLine view={loopView(looper)} /> : null}
          {looper ? (
            <Lanes looper={looper} width={width - 2} rows={laneRows(height)} />
          ) : null}
        </Box>
      )}
      <Box flexShrink={0} flexDirection="column">
        <StatusLine
          error={error}
          message={message}
          notice={sync ? restingWith(syncStatus(sync), notice) : notice}
        />
        <Text dimColor wrap="truncate-end">
          {showHelp
            ? '? or Esc closes help'
            : width - 2 >= FOOTER.length
              ? FOOTER
              : NARROW_FOOTER}
        </Text>
      </Box>
    </Box>
  )
}

type PlayingLineProps = {
  readonly notes: readonly number[]
  /**
  Playable notes past the keyboard's right edge.
  */
  readonly pastEdge: readonly number[]
}

/**
The notes sounding now. Notes past the right edge are marked, so a narrow
window doesn't leave the player guessing what L, ; and ' just played.
*/
function PlayingLine({ notes, pastEdge }: PlayingLineProps) {
  const offScreen = notes.filter((midi) => pastEdge.includes(midi))
  const labels = notes.map(
    (midi) => `${noteLabel(midi)}${offScreen.includes(midi) ? '›' : ''}`
  )
  return (
    <Text wrap="truncate-end">
      <Text bold>{labels.length > 0 ? labels.join(' ') : ' '}</Text>
      {offScreen.length > 0 ? (
        <Text dimColor>{'  › off screen to the right'}</Text>
      ) : null}
    </Text>
  )
}

/**
Rows the loop's lanes can have in a window `height` rows tall: what's left
under the loop line, keeping one blank row above the status line.
*/
const laneRows = (height: number): number => {
  const used =
    (height >= ROOMY_ROWS ? 4 : 0) + // Padding, and the blank rows around the keyboard
    1 + // Header
    6 + // Keyboard and its octave markers
    1 + // What's playing
    1 + // Loop line
    2 // Status line and footer
  return Math.min(MAX_LOOP_LANES, height - used - 1)
}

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
    />
  )
}

type StatusLineProps = {
  readonly error: string | undefined
  readonly message: string | undefined
  readonly notice: string
}

/**
An error takes the notice's line, so the footer stays still. A newer message
shows over it, and the error comes back once the message clears.
*/
function StatusLine({ error, message, notice }: StatusLineProps) {
  if (error !== undefined && message === undefined) {
    return (
      <Text color="red" wrap="truncate-end">
        {error}
      </Text>
    )
  }

  return (
    <Text dimColor wrap="truncate-end">
      {message ?? notice}
    </Text>
  )
}

/**
The sync status, and a notice after it if there is one.
*/
const restingWith = (status: string, notice: string): string =>
  notice.trim() === '' ? status : `${status}  ${notice}`

type HelpProps = {
  readonly width: number
  readonly mode: InputMode
  /**
  Playing in time with other apps, from --sync.
  */
  readonly synced: boolean
}

/**
Every key, one to a line, with how this terminal reports key releases.
*/
function Help({ width, mode, synced }: HelpProps) {
  const keyWidth = Math.max(...HELP.map(([keys]) => keys.length)) + 2
  const rows = HELP.map(([keys, text]): [string, string] =>
    keys === 'Space' ? [keys, pedalText[mode]] : [keys, text]
  )
  return (
    // Rows keep their height in a short window; the end is cut off instead.
    <Box flexDirection="column" flexShrink={0}>
      {rows.map(([keys, text]) => (
        <Box key={keys} flexShrink={0}>
          <Box width={keyWidth} flexShrink={0}>
            <Text bold>{keys}</Text>
          </Box>
          <Text wrap="truncate-end">{text}</Text>
        </Box>
      ))}
      <Box marginTop={1} width={width} flexShrink={0}>
        <Text dimColor wrap="wrap">
          Key release: {modeText[mode]}
        </Text>
      </Box>
      {synced ? (
        <Box width={width} flexShrink={0}>
          <Text dimColor wrap="wrap">
            In time with other apps (--sync): the loop starts on their bar, and
            a tempo change goes to all of them.
          </Text>
        </Box>
      ) : null}
    </Box>
  )
}

function without<T>(set: ReadonlySet<T>, value: T): ReadonlySet<T> {
  if (!set.has(value)) {
    return set
  }

  const next = new Set(set)
  next.delete(value)
  return next
}

const LOOP_CHARACTERS = new Set(['-', '_', '=', '+', '0', '5', '8', '9', '\\'])

/**
Save one pass of the loop as a MIDI file. Returns what to tell the player.
*/
const saveLoop = (looper: Looper, directory: string): string => {
  if (!looper.hasLoop) {
    return 'Record a loop first, then 9 saves it as MIDI'
  }

  try {
    const file = writeNewFile(
      directory,
      'tpiano-loop',
      '.mid',
      loopToMidi(looper.notes(), looper.loopTicks, looper.tempo)
    )
    return `Saved the loop to ${file}`
  } catch (error) {
    return `Couldn't save the loop: ${(error as Error).message}`
  }
}

/**
Backspace on its own takes back a note; with Alt or Shift, or as Delete, it
takes back a layer.
*/
const isNoteUndo = (key: Key): boolean =>
  key.backspace && !key.meta && !key.shift

/**
Keys other than notes and the pedal act when pressed. Backspace also acts as
it repeats.
*/
const actsNow = (key: Key): boolean =>
  key.eventType !== 'release' && (key.eventType !== 'repeat' || isNoteUndo(key))

const isLoopKey = (input: string, key: Key): boolean =>
  key.return ||
  key.tab ||
  key.backspace ||
  key.delete ||
  LOOP_CHARACTERS.has(input)

/**
Take back the newest note, or with --undo 0 the newest layer. Returns what
to tell the player, if anything.
*/
const undoLast = (looper: Looper): string | undefined => {
  if (looper.undoNotes === 0) {
    return looper.undoLayer() ? undefined : 'Nothing to undo'
  }

  const undone = looper.undoNote()
  switch (undone.result) {
    case 'undone': {
      return `Took back ${noteLabel(undone.note.midi)}`
    }

    case 'used-up': {
      return `Backspace takes back the last ${looper.undoNotes} notes; Delete takes back a whole layer`
    }

    case 'nothing': {
      return 'Nothing to undo'
    }
  }
}

type LoopResult = {
  message?: string
  /**
  Waiting for a second \\ to clear the loop.
  */
  confirmClear: boolean
  cleared?: boolean
}

/**
Do what a loop key asks: Enter records, Tab plays or stops, Backspace takes
back the last note, Delete or Alt+Backspace the last layer, - and = change
the tempo, 0 taps it, 5 the click, 8 the grid, 9
saves the loop as MIDI, \\ twice clears.
*/
const actOnLoop = (
  looper: Looper,
  input: string,
  key: Key,
  confirmingClear: boolean,
  exportDirectory: string
): LoopResult => {
  const bigStep = key.shift || input === '_' || input === '+'
  if (key.return) {
    looper.record()
  } else if (key.tab) {
    looper.playStop()
  } else if (isNoteUndo(key)) {
    return { message: undoLast(looper), confirmClear: false }
  } else if (key.delete || key.backspace) {
    if (!looper.undoLayer()) {
      return { message: 'Nothing to undo', confirmClear: false }
    }
  } else if (input === '-' || input === '_') {
    looper.setTempo(looper.tempo - (bigStep ? 5 : 1))
  } else if (input === '=' || input === '+') {
    looper.setTempo(looper.tempo + (bigStep ? 5 : 1))
  } else if (input === '0') {
    const tempo = looper.tap()
    return {
      message:
        tempo === undefined
          ? 'Tap 0 again to set the tempo'
          : `Tempo ${tempo} bpm`,
      confirmClear: false,
    }
  } else if (input === '9') {
    return {
      message: saveLoop(looper, exportDirectory),
      confirmClear: false,
    }
  } else if (input === '5') {
    looper.toggleMetronome()
  } else if (input === '8') {
    looper.cycleQuantize()
  } else if (confirmingClear) {
    looper.clear()
    return { confirmClear: false, cleared: true }
  } else if (looper.hasLoop || looper.running) {
    return { message: 'Press \\ again to clear the loop', confirmClear: true }
  }

  return { confirmClear: false }
}

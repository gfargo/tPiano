import { useApp, useInput, useWindowSize } from 'ink'
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { SilentOutput, type NoteOutput } from './audio/output.js'
import { Box, Text } from './components/ink.js'
import Keyboard, {
  WHITE_KEY_WIDTH,
  type KeyState,
} from './components/keyboard.js'
import { KeyTracker, type InputMode } from './key-tracker.js'
import {
  clampOctave,
  isInRange,
  MAX_OCTAVE,
  midiForKey,
  noteLabel,
} from './notes.js'
import { suspendToShell } from './terminal.js'

export type AppProps = {
  readonly initialOctave?: number
  readonly initialOctaves?: number
  readonly output?: NoteOutput
  readonly muted?: boolean
  /**
  A line to show under the keyboard until something else needs the space,
  e.g. how to get faster sound.
  */
  readonly notice?: string
}

const PEDAL = ' '
const NO_SOUND = new SilentOutput()
const MAX_DISPLAY_OCTAVES = 4

/**
Smallest window tPiano draws in: one octave of keys, the status line and the
footer. Below it, a message asks for a bigger window.
*/
export const MIN_COLUMNS = 44
export const MIN_ROWS = 12

const modeText: Record<InputMode, string> = {
  unknown: 'waiting for the first key',
  native: 'reported by your terminal',
  estimated:
    "estimated (this terminal doesn't report key releases, so a held note may sound twice)",
}

const HELP: Array<[string, string]> = [
  ["A S D F G H J K L ; '", 'play notes'],
  ['W E T Y U O P', 'play the sharps'],
  ['Space', 'sustain pedal (hold it, or tap it on and off)'],
  ['Z X  or  ↓ ↑', 'octave down / up'],
  ['← →', 'show fewer / more octaves'],
  ['M', 'mute'],
  ['Esc', 'all notes off, or close this help'],
  ['?', 'show or hide this help'],
  ['Ctrl+Z', 'suspend (type fg to come back)'],
  ['Ctrl+C', 'quit'],
]

const FOOTER = "A–' play  W–P sharps  Space pedal  Z X octave  ? help"
const NARROW_FOOTER = 'Space pedal  Z X octave  ? help'

export default function App({
  initialOctave = 4,
  initialOctaves = 2,
  output = NO_SOUND,
  muted: initiallyMuted = false,
  // A blank line keeps the footer still when there is nothing to say.
  notice = ' ',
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

  // Mutable mirrors of state for the input callbacks, which run outside render.
  const lastPedalAtRef = useRef(0)
  const liveRef = useRef({
    octave,
    sustain,
    muted,
    down: new Map<string, number>(),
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

  useEffect(
    () =>
      output.listen({
        noteEnd(midi) {
          setSounding((previous) => without(previous, midi))
        },
        problem: setError,
      }),
    [output]
  )

  const startNote = useCallback(
    (midi: number) => {
      setSounding((previous) => new Set(previous).add(midi))
      if (liveRef.current.muted) {
        return
      }

      output.noteOn(midi)
    },
    [output]
  )

  const stopNote = useCallback(
    (midi: number) => {
      output.noteOff(midi)
      setSounding((previous) => without(previous, midi))
    },
    [output]
  )

  const stopUnheldNotes = useCallback(() => {
    const held = new Set(liveRef.current.down.values())
    setSounding((previous) => {
      const kept = new Set<number>()
      for (const midi of previous) {
        if (held.has(midi)) {
          kept.add(midi)
        } else {
          output.noteOff(midi)
        }
      }

      return kept
    })
  }, [output])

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
          // Without real key releases, let estimated notes ring out naturally.
          if (tracker.mode === 'native' && !liveRef.current.sustain) {
            stopNote(midi)
          }
        },
      }),
    [startNote, stopNote, stopUnheldNotes, changeSustain]
  )

  useEffect(
    () => () => {
      tracker.dispose()
      output.stopAll()
    },
    [tracker, output]
  )

  const maxOctaves = Math.max(
    1,
    Math.min(
      MAX_DISPLAY_OCTAVES,
      Math.floor(((columns > 0 ? columns : 80) - 1) / WHITE_KEY_WIDTH - 1) / 7
    )
  )
  const shownOctaves = Math.max(1, Math.min(octaves, Math.floor(maxOctaves)))
  const startOctave = Math.max(
    0,
    Math.min(octave, MAX_OCTAVE + 1 - shownOctaves)
  )

  const changeOctave = (next: number) => {
    liveRef.current.octave = clampOctave(next)
    setOctave(liveRef.current.octave)
  }

  useInput((input, key) => {
    const type = key.eventType
    const character = input.toLowerCase()

    if (character === PEDAL) {
      if (type === undefined) {
        // Without key releases the pedal can't be held, so Space toggles it.
        // Auto-repeat from holding Space down is ignored.
        const now = Date.now()
        const isAutoRepeat = now - lastPedalAtRef.current < 600
        lastPedalAtRef.current = now
        tracker.noteLegacyInput()
        setMode(tracker.mode)
        if (isAutoRepeat) {
          return
        }

        if (liveRef.current.sustain) {
          changeSustain(false)
          stopUnheldNotes()
        } else {
          changeSustain(true)
        }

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

    // Everything below acts once, on press.
    if (type === 'release' || type === 'repeat') {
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
        output.stopAll()
        setSounding(new Set())
        void suspendToShell(suspendTerminal)
      }

      return
    }

    if (character === 'x' || key.upArrow) {
      changeOctave(liveRef.current.octave + 1)
    } else if (character === 'z' || key.downArrow) {
      changeOctave(liveRef.current.octave - 1)
    } else if (key.rightArrow) {
      setOctaves(Math.min(Math.floor(maxOctaves), shownOctaves + 1))
    } else if (key.leftArrow) {
      setOctaves(Math.max(1, shownOctaves - 1))
    } else if (character === 'm') {
      if (!hasSound) {
        return
      }

      const nextMuted = !liveRef.current.muted
      if (nextMuted) {
        output.stopAll()
      }

      liveRef.current.muted = nextMuted
      setMuted(nextMuted)
    } else if (showHelp && key.escape) {
      setShowHelp(false)
    } else if (key.escape) {
      tracker.releaseAll()
      changeSustain(false)
      output.stopAll()
      setSounding(new Set())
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

  const playing = [...new Set([...heldNotes, ...(sustain ? sounding : [])])]
    .toSorted((a, b) => a - b)
    .map((midi) => noteLabel(midi))

  let soundText = `sound: ${output.name}`
  if (!hasSound) {
    soundText = 'sound: no player found (see --help)'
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
  const roomy = height >= 16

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
          <Help width={width - 2} release={modeText[mode]} />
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
          <Text bold wrap="truncate-end">
            {playing.length > 0 ? playing.join(' ') : ' '}
          </Text>
        </Box>
      )}
      <Box flexShrink={0} flexDirection="column">
        {/* An error takes the notice's line, so the footer stays still. */}
        {error === undefined ? (
          <Text dimColor wrap="truncate-end">
            {notice}
          </Text>
        ) : (
          <Text color="red" wrap="truncate-end">
            {error}
          </Text>
        )}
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

type HelpProps = {
  readonly width: number
  readonly release: string
}

/**
Every key, one to a line, with how this terminal reports key releases.
*/
function Help({ width, release }: HelpProps) {
  const keyWidth = Math.max(...HELP.map(([keys]) => keys.length)) + 2
  return (
    // Rows keep their height in a short window; the end is cut off instead.
    <Box flexDirection="column" flexShrink={0}>
      {HELP.map(([keys, text]) => (
        <Box key={keys} flexShrink={0}>
          <Box width={keyWidth} flexShrink={0}>
            <Text bold>{keys}</Text>
          </Box>
          <Text wrap="truncate-end">{text}</Text>
        </Box>
      ))}
      <Box marginTop={1} width={width} flexShrink={0}>
        <Text dimColor wrap="wrap">
          Key release: {release}
        </Text>
      </Box>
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

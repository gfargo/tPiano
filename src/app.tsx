import path from 'node:path'
import { Box, Text, useInput, useWindowSize } from 'ink'
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AudioEngine, type Player } from './audio.js'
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
  sampleFileName,
} from './notes.js'

export type AppProps = {
  readonly initialOctave?: number
  readonly initialOctaves?: number
  readonly player?: Player
  readonly muted?: boolean
  readonly soundsDirectory: string
}

const PEDAL = ' '
const MAX_DISPLAY_OCTAVES = 4

const modeText: Record<InputMode, string> = {
  unknown: 'waiting for the first key',
  native: 'reported by your terminal',
  estimated:
    "estimated (this terminal doesn't report key releases, so a held note may sound twice)",
}

export default function App({
  initialOctave = 4,
  initialOctaves = 2,
  player,
  muted: initiallyMuted = false,
  soundsDirectory,
}: AppProps) {
  const { columns } = useWindowSize()

  const [octave, setOctave] = useState(() => clampOctave(initialOctave))
  const [octaves, setOctaves] = useState(initialOctaves)
  const [down, setDown] = useState<ReadonlyMap<string, number>>(() => new Map())
  const [sounding, setSounding] = useState<ReadonlySet<number>>(() => new Set())
  const [sustain, setSustain] = useState(false)
  const [muted, setMuted] = useState(initiallyMuted || !player)
  const [mode, setMode] = useState<InputMode>('unknown')
  const [showHelp, setShowHelp] = useState(true)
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

  const engine = useMemo(
    () =>
      new AudioEngine(
        player,
        (midi) => {
          setSounding((previous) => without(previous, midi))
        },
        setError
      ),
    [player]
  )

  const startNote = useCallback(
    (midi: number) => {
      setSounding((previous) => new Set(previous).add(midi))
      if (liveRef.current.muted) {
        return
      }

      engine.play(midi, path.join(soundsDirectory, sampleFileName(midi)))
    },
    [engine, soundsDirectory]
  )

  const stopNote = useCallback(
    (midi: number) => {
      engine.stop(midi)
      setSounding((previous) => without(previous, midi))
    },
    [engine]
  )

  const stopUnheldNotes = useCallback(() => {
    const held = new Set(liveRef.current.down.values())
    setSounding((previous) => {
      const kept = new Set<number>()
      for (const midi of previous) {
        if (held.has(midi)) {
          kept.add(midi)
        } else {
          engine.stop(midi)
        }
      }

      return kept
    })
  }, [engine])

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
      engine.stopAll()
    },
    [tracker, engine]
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

    if (character === 'x' || key.upArrow) {
      changeOctave(liveRef.current.octave + 1)
    } else if (character === 'z' || key.downArrow) {
      changeOctave(liveRef.current.octave - 1)
    } else if (key.rightArrow) {
      setOctaves(Math.min(Math.floor(maxOctaves), shownOctaves + 1))
    } else if (key.leftArrow) {
      setOctaves(Math.max(1, shownOctaves - 1))
    } else if (character === 'm') {
      if (!player) {
        return
      }

      const nextMuted = !liveRef.current.muted
      if (nextMuted) {
        engine.stopAll()
      }

      liveRef.current.muted = nextMuted
      setMuted(nextMuted)
    } else if (key.escape) {
      tracker.releaseAll()
      changeSustain(false)
      engine.stopAll()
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

  let soundText = `sound: ${player?.name ?? 'off'}`
  if (!player) {
    soundText = 'sound: no player found (see --help)'
  } else if (muted) {
    soundText = 'sound: muted'
  }

  return (
    <Box flexDirection="column" paddingX={1} paddingY={1}>
      <Box gap={2}>
        <Text bold color="cyan">
          tPiano
        </Text>
        <Text>octave {octave}</Text>
        <Text color={sustain ? 'yellow' : undefined}>
          sustain {sustain ? 'on' : 'off'}
        </Text>
        <Text dimColor={muted}>{soundText}</Text>
      </Box>
      <Box marginY={1}>
        <Keyboard
          startOctave={startOctave}
          octaves={shownOctaves}
          playOctave={octave}
          stateOf={stateOf}
        />
      </Box>
      <Text>
        {playing.length > 0 ? (
          <Text bold>{playing.join(' ')}</Text>
        ) : (
          <Text dimColor>Play with A S D F G H J K and W E T Y U</Text>
        )}
      </Text>
      <Text dimColor>Key release: {modeText[mode]}</Text>
      {error === undefined ? null : <Text color="red">{error}</Text>}
      {showHelp ? (
        <Box flexDirection="column" marginTop={1}>
          <Text dimColor>
            A-K, O L P ; &apos; play notes · W E T Y U play sharps · Space
            sustain pedal
          </Text>
          <Text dimColor>
            Z/X or ↓/↑ change octave · ←/→ show fewer or more octaves · M mute ·
            Esc all notes off
          </Text>
          <Text dimColor>? hide this help · Ctrl+C quit</Text>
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

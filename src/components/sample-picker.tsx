import type { Key } from 'ink'
import React, { useEffect, useRef, useState } from 'react'
import { Box, Text } from '@gfargo/tsoundkit/ink'
import { slicesDirectory } from '@gfargo/tsoundkit/slices'
import { firstFitting } from '../fit.js'
import {
  listSampleSets,
  loadPreview,
  loadSampleSource,
  setText,
  type SampleMode,
  type SampleSetInfo,
  type SampleSource,
} from '../audio/sample-sets.js'

/**
The picker I opens: the saved sample sets, which one is marked, and how
the keys will play it.
*/
export type PickerState = {
  readonly sets: readonly SampleSetInfo[]
  readonly index: number
  readonly mode: SampleMode
  /**
  Where the sets were looked for, named when there are none.
  */
  readonly directory: string
}

/**
What a key does in the picker: move or switch the mode, close it, or play
a set.
*/
export type PickerStep =
  | { kind: 'move'; state: PickerState }
  | { kind: 'close' }
  | { kind: 'choose'; name: string; mode: SampleMode }
  | { kind: 'none' }

/**
What the picker says each mode does.
*/
export const MODE_TEXT: Record<SampleMode, string> = {
  pitched: 'pitched: one sound on every key, higher or lower',
  keys: 'keys: a slice on each key, from middle C up',
}

/**
The mode in a narrow window.
*/
const SHORT_MODE_TEXT: Record<SampleMode, string> = {
  pitched: 'pitched: one sound on every key',
  keys: 'keys: a slice on each key',
}

/**
The footer under the picker.
*/
export const PICKER_FOOTER =
  '↑ ↓ hear  Tab pitched / keys  Enter play  Esc close'

/**
The footer under the picker, for its window: shorter where it must be, and
only Esc when there are no sets to choose or play.
*/
export const pickerFooter = (
  state: Pick<PickerState, 'sets'>,
  width: number
): string =>
  state.sets.length === 0
    ? 'Esc close'
    : firstFitting(
        [
          PICKER_FOOTER,
          '↑ ↓ hear  Tab mode  Enter play  Esc close',
          'Tab mode  Enter play  Esc close',
        ],
        width,
        (text) => text
      )

const TAB_TEXT = '  (Tab switches)'

/**
The line under the title: the mode the set plays in, and that Tab switches
it where there's room. The footer names Tab too.
*/
export const modeLine = (
  mode: SampleMode,
  width: number
): { mode: string; tab: boolean } =>
  firstFitting<{ mode: string; tab: boolean }>(
    [
      { mode: MODE_TEXT[mode], tab: true },
      { mode: MODE_TEXT[mode], tab: false },
      { mode: SHORT_MODE_TEXT[mode], tab: false },
    ],
    width,
    (line) => `${line.mode}${line.tab ? TAB_TEXT : ''}`
  )

/**
What `input` does in the picker. ↑ and ↓ move, and keep moving while held
(the hook plays each set moved to),
Tab switches between pitched and keys, Enter plays the marked set, and Esc
or I closes it.
*/
export const pickerKey = (
  state: PickerState,
  input: string,
  key: Key
): PickerStep => {
  // Holding I to open the picker mustn't close it again.
  if (key.eventType === 'repeat' && !key.upArrow && !key.downArrow) {
    return { kind: 'none' }
  }

  if (key.escape || input.toLowerCase() === 'i') {
    return { kind: 'close' }
  }

  if (key.tab) {
    return {
      kind: 'move',
      state: { ...state, mode: state.mode === 'pitched' ? 'keys' : 'pitched' },
    }
  }

  const last = state.sets.length - 1
  if (key.upArrow || key.downArrow) {
    const step = key.upArrow ? -1 : 1
    return {
      kind: 'move',
      state: {
        ...state,
        index: Math.max(0, Math.min(last, state.index + step)),
      },
    }
  }

  if (key.return) {
    const set = state.sets[state.index]
    return set === undefined
      ? { kind: 'close' }
      : { kind: 'choose', name: set.name, mode: state.mode }
  }

  return { kind: 'none' }
}

export type SamplePickerOptions = {
  /**
  Where sets are saved. Default: the folder every app shares.
  */
  readonly directory?: string
  /**
  The rate a set is loaded at: the mixer's.
  */
  readonly sampleRate: number
  /**
  The set playing now, which the picker opens on.
  */
  readonly playing: () => SampleSource | undefined
  /**
  A set was picked and loaded.
  */
  readonly onChosen: (source: SampleSource) => void
  /**
  A line for the status line, or undefined to clear it.
  */
  readonly say: (text: string | undefined) => void
  /**
  Play a set's preview in place of the one sounding, or with none stop it.
  Without it, moving plays nothing.
  */
  readonly preview?: (sound: Float32Array | undefined) => void
}

/**
The picker's state and keys. While it's open it takes the keys given to
`input`; Enter loads the marked set and closes it, or says why the set
can't play and stays open for another. Moving to a set plays its preview
once it's read, unless the picker has moved on or closed by then; a set
that can't be read stays silent.
*/
export const useSamplePicker = ({
  directory,
  sampleRate,
  playing,
  onChosen,
  say,
  preview,
}: SamplePickerOptions) => {
  const [state, setState] = useState<PickerState | undefined>()
  // Two keys in one read both see the first one's change.
  const liveRef = useRef<PickerState | undefined>(undefined)
  // Counts the previews asked for, so one read after the picker has moved
  // on or closed isn't played.
  const previewRef = useRef(0)
  const stopPreview = () => {
    previewRef.current++
    preview?.(undefined)
  }

  const hear = (folder: string, name: string) => {
    if (!preview) {
      return
    }

    stopPreview()
    const asked = previewRef.current
    loadPreview(name, { sampleRate, directory: folder })
      .then((sound) => {
        if (previewRef.current === asked) {
          preview(sound)
        }
      })
      .catch(() => {
        // A set that can't be read stays silent; Enter says why.
      })
  }

  const change = (next: PickerState | undefined) => {
    if (next === undefined && liveRef.current !== undefined) {
      stopPreview()
    }

    liveRef.current = next
    setState(next)
  }

  // A preview read after the piano closes isn't played.
  useEffect(
    () => () => {
      previewRef.current++
    },
    []
  )

  const choose = (folder: string, name: string, mode: SampleMode) => {
    let source: SampleSource
    try {
      source = loadSampleSource(name, mode, { sampleRate, directory: folder })
    } catch (error) {
      say(`Couldn't play ${name}: ${(error as Error).message}`)
      return
    }

    change(undefined)
    onChosen(source)
  }

  return {
    state,
    isOpen: () => liveRef.current !== undefined,
    open() {
      const folder = directory ?? slicesDirectory()
      const sets = listSampleSets(folder)
      const current = playing()
      change({
        sets,
        index: Math.max(
          0,
          sets.findIndex((set) => set.name === current?.name)
        ),
        mode: current?.mode ?? 'pitched',
        directory: folder,
      })
      say(undefined)
    },
    input(input: string, key: Key) {
      const now = liveRef.current
      if (now === undefined) {
        return
      }

      const step = pickerKey(now, input, key)
      switch (step.kind) {
        case 'move': {
          change(step.state)
          const set = step.state.sets[step.state.index]
          if (set !== undefined && step.state.index !== now.index) {
            hear(now.directory, set.name)
          }

          break
        }

        case 'close': {
          change(undefined)
          break
        }

        case 'choose': {
          choose(now.directory, step.name, step.mode)
          break
        }

        case 'none': {
          break
        }
      }
    },
  }
}

type SamplePickerProps = {
  readonly state: PickerState
  /**
  The set playing now, marked in the list.
  */
  readonly playing?: string
  readonly rows: number
  /**
  Columns the picker has.
  */
  readonly width: number
}

/**
The sample sets to pick from, with as many rows as fit around the marked
one.
*/
export default function SamplePicker({
  state,
  playing,
  rows,
  width,
}: SamplePickerProps) {
  const { sets, index, mode, directory } = state
  if (sets.length === 0) {
    return (
      <Box flexDirection="column">
        <Text bold>Play a sample set</Text>
        <Text>No sample sets saved in {directory} yet.</Text>
        <Text dimColor>
          Record and cut one in tSampler, then press I again.
        </Text>
      </Box>
    )
  }

  const line = modeLine(mode, width)

  // The title and the mode take two rows.
  const room = Math.max(1, rows - 2)
  const first = Math.max(
    0,
    Math.min(sets.length - room, index - Math.floor(room / 2))
  )
  const shown = sets.slice(first, first + room)
  return (
    <Box flexDirection="column">
      <Text bold>Play a sample set</Text>
      <Text wrap="truncate-end">
        <Text color="cyan">{line.mode}</Text>
        {line.tab ? <Text dimColor>{TAB_TEXT}</Text> : null}
      </Text>
      {shown.map((set, place) => {
        const marked = first + place === index
        return (
          <Text key={set.name} wrap="truncate-end">
            <Text bold={marked} color={marked ? 'cyan' : undefined}>
              {`${marked ? '›' : ' '} ${set.name}`}
            </Text>
            <Text dimColor>{`  ${setText(set)}`}</Text>
            {set.name === playing ? <Text>{'  ♪ playing'}</Text> : null}
          </Text>
        )
      })}
    </Box>
  )
}

import type { Key } from 'ink'
import React, { useEffect, useRef, useState } from 'react'
import { Text } from '@gfargo/tsoundkit/ink'
import { normalizeKey } from '@gfargo/tsoundkit/keys'
import { SetPicker, type SetPickerState } from '@gfargo/tsoundkit/sample-sets'
import { SetPicker as SetPickerView } from '@gfargo/tsoundkit/set-picker'
import { firstFitting } from '../fit.js'
import {
  loadSampleSource,
  loadSampleSourceAsync,
  SAMPLE_MODES,
  SET_LEVEL,
  type SampleMode,
  type SampleSource,
  type SetWorker,
} from '../audio/sample-sets.js'
import { ink } from '../theme.js'

/**
The picker ` opens: the saved sample sets, which one is marked, how the
keys will play it, and the sets that can't be played, with why.
*/
export type PickerState = SetPickerState<SampleMode>

export const PICKER_TITLE = 'Play a sample set'

/**
Keys that close the picker besides Esc: the one that opened it.
*/
export const PICKER_CLOSE_KEYS: readonly string[] = ['`']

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

export type SamplePickerOptions = {
  /**
  Where sets are saved. Default: the folder every app shares.
  */
  readonly directory?: string
  /**
  The rate a set is loaded and previewed at: the mixer's.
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
  /**
  Reads a chosen set off the main thread, so a loop playing meanwhile never
  drops out. Without it the set is read as Enter is pressed.
  */
  readonly worker?: SetWorker | undefined
}

/**
The set picker from tSoundKit, set up for tPiano: pitched or keys on Tab, closed
by ` or Esc, sets made to play as notes first, and previews levelled as
`loadSampleSource` levels a loaded set, so a set sounds as loud while you
pick it as once it's loaded.
*/
export const makeSamplePicker = ({
  directory,
  sampleRate,
  onChange,
  preview,
}: Pick<SamplePickerOptions, 'directory' | 'sampleRate' | 'preview'> & {
  readonly onChange: (state: PickerState | undefined) => void
}): SetPicker<SampleMode> =>
  new SetPicker<SampleMode>({
    ...(directory !== undefined && { directory }),
    sampleRate,
    modes: SAMPLE_MODES,
    closeKeys: PICKER_CLOSE_KEYS,
    list: { first: 'instrument' },
    ...SET_LEVEL,
    onChange,
    ...(preview !== undefined && { preview }),
  })

/**
Load the set a picker handed back. On success the picker closes and the
set is returned; when it can't be loaded, its row says why and the picker
stays open for another.
*/
export const chooseSet = (
  picker: SetPicker<SampleMode>,
  name: string,
  mode: SampleMode,
  sampleRate: number
): SampleSource | undefined => {
  const directory = picker.state?.directory
  let source: SampleSource
  try {
    source = loadSampleSource(name, mode, {
      sampleRate,
      ...(directory !== undefined && { directory }),
    })
  } catch (error) {
    picker.failed(name, (error as Error).message)
    return undefined
  }

  picker.close()
  return source
}

/**
What `chooseSetAsync` reads a set with: the rate to play it at, the
`worker` to read it on, and a `signal` that cancels it.
*/
export type ChooseSetAsyncOptions = {
  sampleRate: number
  worker: SetWorker
  signal?: AbortSignal
}

/**
`chooseSet` with the set read on `worker`. The picker stays open while it
reads, says so on the status line, and the keys and sound go on meanwhile.
Resolves undefined when it can't be played (its row says why) or when
`signal` cancelled it, as choosing another set does.
*/
export const chooseSetAsync = async (
  picker: SetPicker<SampleMode>,
  name: string,
  mode: SampleMode,
  { sampleRate, worker, signal }: ChooseSetAsyncOptions
): Promise<SampleSource | undefined> => {
  const directory = picker.state?.directory
  const loaded = await loadSampleSourceAsync(
    worker,
    name,
    mode,
    { sampleRate, ...(directory !== undefined && { directory }) },
    signal
  )
  if (!loaded.ok) {
    if (loaded.reason !== 'cancelled' && picker.isOpen) {
      picker.failed(name, loaded.error)
    }

    return undefined
  }

  // Closed while it was read: nothing was asked for any more.
  if (!picker.isOpen || signal?.aborted) {
    return undefined
  }

  picker.close()
  return loaded.value
}

/**
The picker's state and keys. While it's open it takes the keys given to
`input`; Enter loads the marked set and closes it, or marks why the set
can't play and stays open for another. Moving to a set plays its preview
once it's read, unless the picker has moved on or closed by then; a set
that can't be heard is marked with why.
*/
export const useSamplePicker = ({
  directory,
  sampleRate,
  playing,
  onChosen,
  say,
  preview,
  worker,
}: SamplePickerOptions) => {
  const [state, setState] = useState<PickerState | undefined>()
  // The picker is made once; it plays previews through the newest
  // `preview`, and none once the piano has closed.
  const previewRef = useRef(preview)
  useEffect(() => {
    previewRef.current = preview
  })
  // The set being read on the worker, cancelled by the next pick or Esc.
  const readingRef = useRef<AbortController | undefined>(undefined)
  // Made at the first key, as nothing drawn needs it before then.
  const pickerRef = useRef<SetPicker<SampleMode> | undefined>(undefined)
  const picker = (): SetPicker<SampleMode> => {
    pickerRef.current ??= makeSamplePicker({
      directory,
      sampleRate,
      onChange: setState,
      ...(preview !== undefined && {
        preview(sound: Float32Array | undefined) {
          previewRef.current?.(sound)
        },
      }),
    })
    return pickerRef.current
  }

  // A preview read after the piano closes isn't played.
  useEffect(
    () => () => {
      previewRef.current = undefined
    },
    []
  )

  return {
    state,
    isOpen: () => pickerRef.current?.isOpen ?? false,
    open() {
      const current = playing()
      picker().open({
        ...(current !== undefined && {
          current: current.name,
          mode: current.mode,
        }),
      })
      say(undefined)
    },
    input(input: string, key: Key) {
      const step = picker().key(normalizeKey(input, key))
      if (step.kind === 'close') {
        readingRef.current?.abort()
      }

      if (step.kind !== 'choose') {
        return
      }

      if (worker !== undefined) {
        // Enter again, on this set or another, takes the place of this one.
        readingRef.current?.abort()
        const controller = new AbortController()
        readingRef.current = controller
        say(`Loading ${step.set.name}…`)
        void chooseSetAsync(
          picker(),
          step.set.name,
          step.mode ?? SAMPLE_MODES[0],
          { sampleRate, worker, signal: controller.signal }
        ).then((source) => {
          if (readingRef.current === controller) {
            readingRef.current = undefined
          }

          if (source !== undefined) {
            onChosen(source)
          } else if (!controller.signal.aborted) {
            say(undefined)
          }
        })
        return
      }

      const source = chooseSet(
        picker(),
        step.set.name,
        step.mode ?? SAMPLE_MODES[0],
        sampleRate
      )
      if (source !== undefined) {
        onChosen(source)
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
The sample sets to pick from, drawn by tSoundKit's picker, with tPiano's
title and the way the marked set will play.
*/
export default function SamplePicker({
  state,
  playing,
  rows,
  width,
}: SamplePickerProps) {
  const line = modeLine(state.mode ?? SAMPLE_MODES[0], width)
  return (
    <SetPickerView
      state={state}
      title={PICKER_TITLE}
      inUse={playing}
      width={width}
      height={rows}
      modeLine={
        <>
          <Text color={ink('cyan')}>{line.mode}</Text>
          {line.tab ? <Text dimColor>{TAB_TEXT}</Text> : null}
        </>
      }
    />
  )
}

import React from 'react'
import { Text } from '@gfargo/tsoundkit/ink'
import { actionKeyLabel } from '@gfargo/tsoundkit/keymap'
import { barWait, barWaitChoices, type BarWait } from '@gfargo/tsoundkit/sync'
import { firstFitting, textWidth } from '../fit.js'
import { KEYS } from '../keys.js'
import type { Looper, LooperState, Quantize } from '../looper.js'
import { ink } from '../theme.js'

/**
What the loop line shows, read from the looper when the app draws.
*/
export type LoopView = {
  state: LooperState
  tempo: number
  bars: number
  recordedBars: number
  closingBars: number
  layers: number
  position: number
  bar: number
  beat: number
  metronome: boolean
  quantize: Quantize
  /**
  Which loop this is and which comes next, from 1, once there is more than
  one in use.
  */
  loop?: { at: number; of: number; next?: number }
  /**
  In time with other apps, the wait for the grid's next bar, until the loop
  starts playing on it.
  */
  wait?: BarWait
}

export const loopView = (looper: Looper): LoopView => {
  const { bar, beat } = looper.beatAt()
  return {
    state: looper.state,
    tempo: looper.tempo,
    bars: looper.bars,
    recordedBars: looper.recordedBars(),
    closingBars: looper.closingBars(),
    layers: looper.layerCount,
    position: looper.position(),
    bar,
    beat,
    metronome: looper.metronome,
    quantize: looper.quantize,
    loop: loopPlace(looper),
    wait: looper.barWait(),
  }
}

const loopPlace = (looper: Looper): LoopView['loop'] => {
  const { loopCount, loopIndex, nextLoop } = looper
  const usesOthers = Array.from({ length: loopCount }, (_, at) => at).some(
    (at) => at !== loopIndex && !looper.isEmptyLoop(at)
  )
  return loopIndex === 0 && nextLoop === undefined && !usesOthers
    ? undefined
    : {
        at: loopIndex + 1,
        of: loopCount,
        next: nextLoop === undefined ? undefined : nextLoop + 1,
      }
}

const PROGRESS_WIDTH = 12

const progress = (position: number): string => {
  const filled = Math.min(
    PROGRESS_WIDTH,
    Math.max(0, Math.floor(position * PROGRESS_WIDTH) + 1)
  )
  return '━'.repeat(filled) + '─'.repeat(PROGRESS_WIDTH - filled)
}

const plural = (count: number, word: string): string =>
  `${count} ${word}${count === 1 ? '' : 's'}`

/**
The settings after the loop's state, as separate words: its tempo, then
which loop it is when there are several, and the click and the grid when they aren't as they start.
*/
const details = (view: LoopView): string[] => {
  // Another app's tempo can have a fraction.
  const parts = [`${Math.round(view.tempo)} bpm`]
  if (view.loop) {
    const { at, of, next } = view.loop
    parts.push(`loop ${at}/${of}${next === undefined ? '' : ` → ${next}`}`)
  }

  if (!view.metronome) {
    parts.push('click off')
  }

  if (view.quantize !== 'off') {
    parts.push(`snap ${view.quantize}`)
  }

  return parts
}

type Shown = {
  mark: string
  color?: string
  /**
  The loop's state, and where it is.
  */
  text: string
  /**
  Its length and layers, which a narrow line can leave out.
  */
  size?: string
  /**
  What Enter or Space does next, and a shorter way to say it.
  */
  hint: string
  shortHint?: string
  /**
  Set while play waits for the grid's next bar: the text is the countdown.
  */
  wait?: BarWait
}

/**
The first key of a shared action as the loop line words it, so a key the
user moved is the one it names.
*/
const keyOf = (action: 'record' | 'playStop'): string =>
  actionKeyLabel(KEYS, action, { first: true })

const stateShown = (view: LoopView): Shown => {
  const record = keyOf('record')
  const playStop = keyOf('playStop')
  const where = `${progress(view.position)} ${view.bar}.${view.beat}`
  switch (view.state) {
    case 'stopped': {
      return view.bars > 0
        ? {
            mark: '■',
            text: `loop stopped  ${plural(view.bars, 'bar')}`,
            size: plural(view.layers, 'layer'),
            hint: `${playStop} plays`,
          }
        : { mark: '○', text: 'loop', hint: `${record} records` }
    }

    case 'armed': {
      return {
        mark: '●',
        color: 'yellow',
        text: `counting in  beat ${view.beat}`,
        hint: 'play a note to start',
        shortHint: 'play to start',
      }
    }

    case 'first': {
      return {
        mark: '●',
        color: 'red',
        text: `recording bar ${view.recordedBars}`,
        hint: `${record} closes at ${plural(view.closingBars, 'bar')}`,
        shortHint: `${record} closes`,
      }
    }

    case 'playing': {
      return {
        mark: '▶',
        color: 'green',
        text: `${where}  ${plural(view.bars, 'bar')}`,
        size: plural(view.layers, 'layer'),
        hint: `${record} overdubs`,
      }
    }

    case 'overdub': {
      return {
        mark: '●',
        color: 'red',
        text: `${where}  ${plural(view.bars, 'bar')}`,
        size: plural(view.layers, 'layer'),
        hint: `${record} stops recording`,
        shortHint: `${record} stops`,
      }
    }
  }
}

/**
What the line shows: the loop's state, or, while play waits for the grid's
next bar, the beats until it in place of where the loop is, as the other
apps word it.
*/
const shown = (view: LoopView): Shown => {
  const state = stateShown(view)
  const [wording] = view.wait ? barWaitChoices(view.wait) : []
  if (wording === undefined) {
    return state
  }

  return {
    ...state,
    text: wording,
    size:
      view.bars > 0
        ? `${plural(view.bars, 'bar')}  ${plural(view.layers, 'layer')}`
        : undefined,
    wait: view.wait,
  }
}

/**
The loop line's parts for a line `width` columns wide. Where they don't all
fit, the click and grid settings go, then the layer count, then the hint
gets shorter, then the tempo goes, then the hint, so nothing is cut off
mid-word. Last, a countdown to the next bar shortens. Exported for tests.
*/
export const loopLineParts = (
  view: LoopView,
  width: number
): {
  mark: string
  color?: string
  text: string
  textColor?: string
  dim: string
} => {
  const { mark, color, text, size, hint, shortHint = hint, wait } = shown(view)
  const sized = size === undefined ? text : `${text}  ${size}`
  const [tempo, ...settings] = details(view)
  type Choice = { text: string; dim: Array<string | undefined> }
  const choices: [Choice, ...Choice[]] = [
    { text: sized, dim: [tempo, ...settings, hint] },
  ]
  for (let kept = settings.length - 1; kept >= 0; kept--) {
    choices.push({
      text: sized,
      dim: [tempo, ...settings.slice(0, kept), hint],
    })
  }

  choices.push(
    { text, dim: [tempo, hint] },
    { text, dim: [tempo, shortHint] },
    { text, dim: [shortHint] },
    { text, dim: [] }
  )
  if (wait) {
    // Narrower still, the countdown shortens to fit, as in the other apps.
    const room = width - textWidth(mark) - 1
    choices.push({ text: barWait({ ...wait, room }) ?? text, dim: [] })
  }

  const dim = (choice: Choice) =>
    choice.dim.filter((part) => part !== undefined).join('  ')
  const best = firstFitting(choices, width, (choice) =>
    [`${mark} ${choice.text}`, dim(choice)].filter(Boolean).join('  ')
  )
  return {
    mark,
    color,
    text: best.text,
    // Waiting for the bar shows in yellow, as in the other apps.
    textColor: wait ? 'yellow' : undefined,
    dim: dim(best),
  }
}

export type LoopLineProps = {
  readonly view: LoopView
  /**
  Columns the line has.
  */
  readonly width: number
}

/**
One line with where the loop is and what Enter does next.
*/
export default function LoopLine({ view, width }: LoopLineProps) {
  const { mark, color, text, textColor, dim } = loopLineParts(view, width)
  return (
    <Text wrap="truncate-end">
      <Text bold color={ink(color)}>
        {mark}
      </Text>
      <Text color={ink(textColor)}>{` ${text}`}</Text>
      <Text>{dim === '' ? '' : '  '}</Text>
      <Text dimColor>{dim}</Text>
    </Text>
  )
}

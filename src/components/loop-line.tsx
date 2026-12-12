import React from 'react'
import { Text } from '@gfargo/tsoundkit/ink'
import type { Looper, LooperState, Quantize } from '../looper.js'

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
The words after the loop's state: its length, layers and settings.
*/
const details = (view: LoopView): string => {
  // Another app's tempo can have a fraction.
  const parts = [`${Math.round(view.tempo)} bpm`]
  if (!view.metronome) {
    parts.push('click off')
  }

  if (view.quantize !== 'off') {
    parts.push(`snap ${view.quantize}`)
  }

  return parts.join('  ')
}

type Shown = {
  mark: string
  color?: string
  text: string
  hint: string
}

const shown = (view: LoopView): Shown => {
  const length = `${plural(view.bars, 'bar')}  ${plural(view.layers, 'layer')}`
  const where = `${progress(view.position)} ${view.bar}.${view.beat}`
  switch (view.state) {
    case 'stopped': {
      return view.bars > 0
        ? { mark: '■', text: `loop stopped  ${length}`, hint: 'Tab plays' }
        : { mark: '○', text: 'loop', hint: 'Enter records' }
    }

    case 'armed': {
      return {
        mark: '●',
        color: 'yellow',
        text: `counting in  beat ${view.beat}`,
        hint: 'play a note to start',
      }
    }

    case 'first': {
      return {
        mark: '●',
        color: 'red',
        text: `recording bar ${view.recordedBars}`,
        hint: `Enter closes at ${plural(view.closingBars, 'bar')}`,
      }
    }

    case 'playing': {
      return {
        mark: '▶',
        color: 'green',
        text: `${where}  ${length}`,
        hint: 'Enter overdubs',
      }
    }

    case 'overdub': {
      return {
        mark: '●',
        color: 'red',
        text: `${where}  ${length}`,
        hint: 'Enter stops recording',
      }
    }
  }
}

export type LoopLineProps = {
  readonly view: LoopView
}

/**
One line with where the loop is and what Enter does next.
*/
export default function LoopLine({ view }: LoopLineProps) {
  const { mark, color, text, hint } = shown(view)
  return (
    <Text wrap="truncate-end">
      <Text bold color={color}>
        {mark}
      </Text>
      <Text>{` ${text}  `}</Text>
      <Text dimColor>{`${details(view)}  ${hint}`}</Text>
    </Text>
  )
}

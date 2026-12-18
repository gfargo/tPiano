import { useApp, useInput, useWindowSize, type Key } from 'ink'
import React, { useCallback, useEffect, useRef, useState } from 'react'
import {
  calibrationClicks,
  MIN_CALIBRATION_TAPS,
  measureLatency,
} from '@gfargo/tsoundkit/calibrate'
import { Box, Text } from '@gfargo/tsoundkit/ink'
import { splitKeys } from '@gfargo/tsoundkit/keys'
import { CannotSuspendError, suspendToShell } from '@gfargo/tsoundkit/terminal'
import type { CalibrationEngine } from '../audio/output.js'
import { ink } from '../theme.js'

/**
How the check ended.
- `saved`: the latency was measured, and saved unless `problem` says why not.
- `skipped`: the player went on without saving a measurement.
- `quit`: the player quit with Ctrl+C.
*/
export type CalibrationResult =
  | { result: 'saved'; latency: number; problem?: string }
  | { result: 'skipped' | 'quit' }

/**
Clicks at 90 bpm: four to find the beat, then twelve to tap along to. About
eleven seconds.
*/
export const CLICKS = { tempo: 90, leadIn: 4, beats: 12 }

/**
Time to read the screen before the first click, in seconds.
*/
const READY = 1.5

/**
Taps can come this long after the last click, in seconds.
*/
const LATE_TAPS = 0.6

type Measurement =
  | { state: 'listening' }
  | { state: 'measured'; latency: number; taps: number }
  | { state: 'failed'; problem: string }

/**
Why a run of taps gave no measurement, in plain words.
*/
const tapsProblem = (taps: number, problem: string): string =>
  taps === 0
    ? `No taps came in. Tap Space on each click, at least ${MIN_CALIBRATION_TAPS} times`
    : problem

type CalibrateProps = {
  /**
  The output to measure, or undefined when sound doesn't stream and there is
  nothing to measure.
  */
  readonly engine: CalibrationEngine | undefined
  /**
  Save the measured latency. Returns why it couldn't be saved, if it
  couldn't.
  */
  readonly save: (latency: number) => string | undefined
  /**
  Where it is saved, to say so.
  */
  readonly file: string
  readonly onDone: (result: CalibrationResult) => void
  /**
  How often to look at the clock, in ms.
  */
  readonly tick?: number
}

/**
Measure how late the sound player plays: tPiano clicks, the player taps
Space on each click they hear, and Enter saves the typical gap as the
latency. Esc goes on without saving, as it cancels elsewhere.
*/
export default function Calibrate({
  engine,
  save,
  file,
  onDone,
  tick = 50,
}: CalibrateProps) {
  const { exit, suspendTerminal } = useApp()
  const { columns } = useWindowSize()
  const width = Math.max(20, (columns > 0 ? columns : 80) - 2)
  /**
  When each click plays. A new set starts the check again.
  */
  const [clicks, setClicks] = useState(() =>
    engine ? calibrationClicks(engine.now() + READY, CLICKS) : undefined
  )
  const tapsRef = useRef<number[]>([])
  const [tapCount, setTapCount] = useState(0)
  const [now, setNow] = useState(0)
  const [measurement, setMeasurement] = useState<Measurement>({
    state: 'listening',
  })
  const [suspendProblem, setSuspendProblem] = useState<string | undefined>()

  useEffect(() => {
    if (!engine || !clicks) {
      return
    }

    for (const [index, time] of clicks.all.entries()) {
      engine.clickAt(time, index % 4 === 0)
    }
  }, [engine, clicks])

  const startAgain = useCallback(() => {
    if (!engine) {
      return
    }

    tapsRef.current = []
    setTapCount(0)
    setMeasurement({ state: 'listening' })
    setClicks(calibrationClicks(engine.now() + READY, CLICKS))
  }, [engine])

  // Follow the clock while the clicks play, then measure.
  useEffect(() => {
    if (!engine || !clicks || measurement.state !== 'listening') {
      return undefined
    }

    const timer = setInterval(() => {
      const time = engine.now()
      setNow(time)
      if (time < clicks.all.at(-1)! + LATE_TAPS) {
        return
      }

      // Measure once, even if the clock is looked at again before the
      // screen changes.
      clearInterval(timer)
      const measured = measureLatency(clicks.counted, tapsRef.current)
      if (!measured.ok) {
        setMeasurement({
          state: 'failed',
          problem: tapsProblem(tapsRef.current.length, measured.problem),
        })
        return
      }

      const latency =
        Math.round(Math.max(0, measured.latency - engine.delay) * 1000) / 1000
      setMeasurement({ state: 'measured', latency, taps: measured.taps })
    }, tick)
    return () => {
      clearInterval(timer)
    }
  }, [engine, clicks, measurement.state, tick])

  const finish = (result: CalibrationResult) => {
    // Skipped while listening, the clicks still to come would play on
    // into tPiano.
    engine?.cancel()
    onDone(result)
    exit()
  }

  const handleKey = (input: string, key: Key) => {
    if (key.eventType === 'release') {
      return
    }

    if (input === 'c' && key.ctrl) {
      finish({ result: 'quit' })
      return
    }

    if (input === 'z' && key.ctrl) {
      // The clicks would play on while suspended: they start again after.
      engine?.cancel()
      suspendToShell(suspendTerminal)
        .catch((error: unknown) => {
          setSuspendProblem(
            error instanceof CannotSuspendError
              ? `${error.message}: this terminal has no job control`
              : `Couldn't suspend: ${error instanceof Error ? error.message : String(error)}`
          )
        })
        .finally(() => {
          if (measurement.state === 'listening') {
            startAgain()
          }
        })
      return
    }

    const listening = measurement.state === 'listening'
    if (input === ' ' && listening && engine) {
      tapsRef.current.push(engine.now())
      setTapCount(tapsRef.current.length)
      return
    }

    if (key.eventType === 'repeat') {
      return
    }

    if (!listening && input.toLowerCase() === 'r') {
      startAgain()
    } else if (key.return && measurement.state === 'measured') {
      const { latency } = measurement
      finish({ result: 'saved', latency, problem: save(latency) })
    } else if (key.return || key.escape) {
      // Esc cancels: a latency measured isn't saved.
      finish({ result: 'skipped' })
    }
  }

  useInput((input, key) => {
    // Two taps that reach the app in one read still count as two.
    for (const [character, characterKey] of splitKeys(input, key)) {
      handleKey(character, characterKey)
    }
  })

  return (
    <Box flexDirection="column" paddingX={1} paddingY={1} width={width + 2}>
      <Text wrap="truncate-end">
        <Text bold color={ink('cyan')}>
          tPiano
        </Text>
        <Text>{'  latency check'}</Text>
      </Text>
      <Box marginTop={1} flexDirection="column">
        {engine ? (
          <Body
            clicks={clicks}
            now={now}
            taps={tapCount}
            measurement={measurement}
            file={file}
            width={width}
          />
        ) : (
          <Text wrap="wrap">
            The check needs a player that streams audio, and sound isn&apos;t
            going to one. See tpiano --help under Sound.
          </Text>
        )}
      </Box>
      {suspendProblem === undefined ? null : (
        <Text wrap="truncate-end">{suspendProblem}</Text>
      )}
      <Box marginTop={1}>
        <Text dimColor wrap="truncate-end">
          {footer(engine !== undefined, measurement)}
        </Text>
      </Box>
    </Box>
  )
}

const footer = (canMeasure: boolean, measurement: Measurement): string => {
  if (!canMeasure) {
    return 'Enter starts tPiano  Ctrl+C quits'
  }

  switch (measurement.state) {
    case 'listening': {
      return 'Space taps  Enter or Esc skips  Ctrl+C quits'
    }

    case 'measured': {
      return 'Enter saves  Esc skips  R measures again'
    }

    case 'failed': {
      return 'Enter starts tPiano  R measures again'
    }
  }
}

type BodyProps = {
  readonly clicks: { all: number[]; counted: number[] } | undefined
  readonly now: number
  readonly taps: number
  readonly measurement: Measurement
  readonly file: string
  readonly width: number
}

function Body({ clicks, now, taps, measurement, file, width }: BodyProps) {
  if (measurement.state === 'measured') {
    const ms = Math.round(measurement.latency * 1000)
    return (
      <Box flexDirection="column" width={width}>
        <Text bold>
          Latency {ms} ms, from {measurement.taps} taps
        </Text>
        <Text wrap="wrap">
          Enter saves it to {file} and starts tPiano. Loop notes are then
          recorded where you heard them, allowing for it. Esc starts without
          saving it.
        </Text>
      </Box>
    )
  }

  if (measurement.state === 'failed') {
    return (
      <Box flexDirection="column" width={width}>
        <Text bold color={ink('red')} wrap="wrap">
          {measurement.problem}
        </Text>
        <Text wrap="wrap">Nothing was saved.</Text>
      </Box>
    )
  }

  const total = clicks?.all.length ?? 0
  const played = clicks
    ? clicks.all.filter((time) => time <= now + 0.02).length
    : 0
  const { leadIn } = CLICKS
  const dots = Array.from({ length: total }, (_, index) => {
    if (index < played) {
      return '●'
    }

    return index < leadIn ? '·' : '○'
  }).join(' ')
  return (
    <Box flexDirection="column" width={width}>
      <Text wrap="wrap">Tap Space on each click you hear.</Text>
      <Text dimColor wrap="wrap">
        The first {leadIn} clicks are to find the beat.
      </Text>
      <Box marginTop={1}>
        <Text wrap="truncate-end">{dots}</Text>
      </Box>
      <Text dimColor wrap="truncate-end">
        {played === 0
          ? 'Get ready…'
          : played <= leadIn
            ? `Finding the beat, click ${played} of ${leadIn}`
            : `Click ${played - leadIn} of ${total - leadIn}`}
        {`  ${taps} ${taps === 1 ? 'tap' : 'taps'}`}
      </Text>
    </Box>
  )
}

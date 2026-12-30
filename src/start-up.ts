import type { Key } from 'ink'
import { useState } from 'react'
import { actionFor, actionKeyLabel } from '@gfargo/tsoundkit/keymap'
import { MessageBoard } from '@gfargo/tsoundkit/messages'
import { cellWidth } from '@gfargo/tsoundkit/text'
import type { NoteOutput } from './audio/output.js'
import { barsText, describeLoop, type KeptLoop } from './loop-file.js'
import { KEYS, LOOP_DIGITS } from './keys.js'
import { Looper, LOOPS, type LoopSettings } from './looper.js'

/*
What the piano starts with: the messages on its line, the looper with the
loop from last time open, or that loop offered until the first key.
*/

/**
Something wrong at the start, with a shorter way to say it that leads with
what to do, for a narrow window.
*/
export type StartProblem = string | { text: string; short?: string }

/**
What the message line starts with: the start's notice, which says what went
wrong, and the loop opened from last time, or why the sound asked for can't
play.
*/
export const startingMessages = ({
  notice,
  opened,
  setsMissing,
  cantPlay,
  noticeMs,
}: {
  readonly notice: string | readonly StartProblem[]
  readonly opened: KeptLoop | undefined
  readonly setsMissing: string | undefined
  readonly cantPlay: string | undefined
  readonly noticeMs?: number
}): MessageBoard => {
  const messages = new MessageBoard({ noticeMs })
  // The newest problem shows, so the most important goes in last.
  const problems = typeof notice === 'string' ? [notice] : notice
  for (let index = problems.length - 1; index >= 0; index--) {
    const problem = problems[index]!
    const { text, short } =
      typeof problem === 'string'
        ? { text: problem, short: undefined }
        : problem
    if (text.trim() !== '') {
      messages.problem(text, { id: `start ${index}`, short })
    }
  }

  if (opened) {
    messages.notice(`Opened your last loop: ${describeLoop(opened)}`)
    if (setsMissing !== undefined) {
      messages.problem(setsMissing, { id: 'sets' })
    }
  } else if (cantPlay !== undefined) {
    messages.problem(cantPlay, { id: 'sound' })
  }

  return messages
}

/**
The loop from last time as [to open at once, to offer].
*/
export const splitLastLoop = (
  loop: KeptLoop | undefined,
  open = false
): [KeptLoop | undefined, KeptLoop | undefined] =>
  open ? [loop, undefined] : [undefined, loop]

/**
The looper, when the output can stream a loop, with the loop from last time
already open if there is one to open.
*/
export const makeLooper = (
  output: NoteOutput,
  settings: LoopSettings | undefined,
  loop: KeptLoop | undefined
): Looper | undefined => {
  if (!output.loopEngine) {
    return undefined
  }

  const looper = new Looper(output.loopEngine, { ...settings, loops: LOOPS })
  if (loop) {
    looper.open(loop)
  }

  return looper
}

type LoopOfferOptions = {
  readonly looper: Looper | undefined
  /**
  The loop from last time, to offer.
  */
  readonly loop: KeptLoop | undefined
  /**
  Whether another app sets the tempo now.
  */
  readonly following: () => boolean
  /**
  What to say about sample sets the loop was played on that can't play.
  */
  readonly missing?: string
  readonly say: (text: string) => void
  /**
  Say what is wrong, until it is put away with Esc.
  */
  readonly problem: (text: string) => void
}

/**
The loop from last time, offered at the start: Space opens and plays it, and
any other key starts fresh and then does what it always does, so the offer
never gets in the way of playing. The help and suspend keys leave it open.
*/
export const useLoopOffer = ({
  looper,
  loop,
  following,
  missing,
  say,
  problem,
}: LoopOfferOptions) => {
  const [offer, setOffer] = useState(loop)
  const offered = looper === undefined ? undefined : offer
  /**
  Let the offer go, as a note from a MIDI keyboard does.
  */
  const startFresh = () => {
    if (!offered) {
      return
    }

    setOffer(undefined)
    if (!looper) {
      return
    }

    const { slot = 0, others = [], ...last } = offered
    const full = new Set([slot, ...others.map((other) => other.slot)])
    const empty = Array.from({ length: looper.loopCount }, (_, at) => at).find(
      (at) => !full.has(at)
    )
    if (empty === undefined) {
      looper.open(offered, { keepTempo: true })
      const clear = actionKeyLabel(KEYS, 'clear', { first: true })
      say(
        `All ${looper.loopCount} loops have notes, so your last one is open: ${clear} twice clears it`
      )
      if (missing !== undefined) {
        problem(missing)
      }

      return
    }

    // The others stay where they are, and what is played goes into one of
    // its own.
    looper.open(
      {
        tempo: last.tempo,
        quantize: looper.quantize,
        click: looper.metronome,
        beatsPerBar: looper.beatsPerBar,
        loopTicks: 0,
        layers: [],
        slot: empty,
        others: [...others, { ...last, slot }],
      },
      { keepTempo: true }
    )
    say(
      `Starting fresh on loop ${empty + 1}. Your last loop is loop ${slot + 1}`
    )
  }

  /**
  Open the loop offered, stopped, with those kept beside it. Returns whether
  there was one.
  */
  const openLast = (): boolean => {
    if (!offered || !looper) {
      return false
    }

    setOffer(undefined)
    looper.open(offered, { keepTempo: following() })
    if (missing !== undefined) {
      problem(missing)
    }

    return true
  }

  /**
  Open the loop offered and play it. Returns whether there was one.
  */
  const openOffer = (): boolean => {
    if (!offered || !looper) {
      return false
    }

    const keepTempo = following()
    openLast()
    looper.play()
    const opened = describeLoop(
      keepTempo ? { ...offered, tempo: Math.round(looper.tempo) } : offered
    )
    say(`Opened your last loop: ${opened}`)
    return true
  }

  /**
  Returns whether the key was used up by the offer.
  */
  const offerKey = (input: string, key: Key): boolean => {
    if (!offered || !looper || key.eventType === 'release') {
      return false
    }

    const action = actionFor(KEYS, input, key)
    if (action === 'playStop') {
      return openOffer()
    }

    if (LOOP_DIGITS.includes(input)) {
      // It opens the loop itself.
      return false
    }

    if (action !== 'help' && action !== 'suspend') {
      startFresh()
    }

    return false
  }

  return { offered, offerKey, openLast, openOffer, startFresh }
}

/**
What the start offers, as much as fits in `width`: Space plays the loop from
last time, any other key starts fresh.
*/
export const offerText = (loop: KeptLoop, width: number): string => {
  const play = actionKeyLabel(KEYS, 'playStop', { first: true })
  const choices = [
    `Your last loop is kept (${describeLoop(loop)}): ${play} plays it, any other key starts fresh`,
    `Last loop (${barsText(loop)}, ${loop.tempo} bpm): ${play} plays it, any other key starts fresh`,
    `${play} plays your last loop, any other key starts fresh`,
    `${play}: last loop. Other keys: start fresh`,
  ]
  return choices.find((text) => cellWidth(text) <= width) ?? choices.at(-1)!
}

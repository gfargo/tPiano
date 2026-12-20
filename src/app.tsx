import os from 'node:os'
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
import { chordName } from '@gfargo/tsoundkit/chords'
import { ConfirmTwice } from '@gfargo/tsoundkit/confirm'
import { SyncFollower, syncPart, type SyncShown } from '@gfargo/tsoundkit/sync'
import {
  fxPart,
  headerParts,
  soundPart,
  type HeaderPart,
} from '@gfargo/tsoundkit/header'
import {
  Box,
  HeaderLine,
  HelpScreen,
  KEY_RELEASE_TEXT,
  MessageLine,
  Text,
  useFxState,
  useMessages,
} from '@gfargo/tsoundkit/ink'
import { KeyTracker, type InputMode } from '@gfargo/tsoundkit/key-tracker'
import {
  actionFor,
  actionKeyLabel,
  type SharedAction,
} from '@gfargo/tsoundkit/keymap'
import { normalizeKey, splitKeys } from '@gfargo/tsoundkit/keys'
import { MessageBoard } from '@gfargo/tsoundkit/messages'
import { cellWidth } from '@gfargo/tsoundkit/text'
import {
  isTooSmall,
  tooSmallAllows,
  TooSmallScreen,
} from '@gfargo/tsoundkit/too-small'
import { installHint } from '@gfargo/tsoundkit/players'
import { CannotSuspendError, suspendToShell } from '@gfargo/tsoundkit/terminal'
import { clearedMessage, unclearedMessage } from '@gfargo/tsoundkit/undo'
import { useHelp } from '@gfargo/tsoundkit/app-help'
import {
  DEFAULT_SAMPLE_RATE,
  SilentOutput,
  type NoteOutput,
  type NoteToPrepare,
} from './audio/output.js'
import {
  noteSoundOf,
  setKey,
  soundKey,
  type NoteSound,
} from './audio/note-sound.js'
import {
  playedText,
  type SampleMode,
  type SampleSource,
  type SetWorker,
} from './audio/sample-sets.js'
import {
  RINGS_OUT,
  SOUND_LABELS,
  SOUND_PROGRAMS,
  SOUNDS,
  type SoundName,
} from './audio/sounds.js'
import LoopLanes from './components/loop-lanes.js'
import LoopLine, { loopView } from './components/loop-line.js'
import Keyboard, {
  keyboardWidth,
  notesPastEdge,
  octavesThatFit,
  stepOctaves,
  type KeyState,
} from './components/keyboard.js'
import PianoRoll, { rollHeight } from './components/piano-roll.js'
import SamplePicker, {
  pickerFooter,
  useSamplePicker,
  type PickerState,
} from './components/sample-picker.js'
import {
  Looper,
  MAX_TEMPO,
  MIN_TEMPO,
  type HeldNote,
  type LoopSettings,
  type Quantize,
} from './looper.js'
import { barsText, describeLoop, type KeptLoop } from './loop-file.js'
import {
  clampOctave,
  DEFAULT_VELOCITIES,
  isInRange,
  MAX_OCTAVE,
  midiFor,
  midiForKey,
  noteLabel,
  velocityFor,
  type Velocities,
} from './notes.js'
import { BUILT_IN_PIANO, type PianoSamples } from './export.js'
import { helpFor } from './help.js'
import { footerText, KEYS, LOOP_ACTIONS } from './keys.js'
import { keyAt, keyLabel, noteKeys, placeOf } from './layout.js'
import { saveLoop, saveTake } from './save.js'
import { Take } from './take.js'
import { LoopSync, SYNC_APP, type BeatLink } from './sync.js'
import { TapFilter } from './tap-filter.js'
import {
  KEYBOARD_ROWS,
  nextRollSetting,
  previousRollSetting,
  placeRoll,
  ROLL_GAP,
  ROOMY_ROWS,
  type RollPlacement,
  type RollSetting,
} from './roll-layout.js'

export type AppProps = {
  /**
  How long a notice shows, in ms. Only for tests, which can be slow.
  */
  readonly noticeMs?: number
  readonly initialOctave?: number
  readonly initialOctaves?: number
  readonly output?: NoteOutput
  readonly muted?: boolean
  /**
  The loop's tempo, grid and click to start with.
  */
  readonly loop?: LoopSettings
  /**
  Where the 9 key saves the loop, as MIDI and WAV, and C saves a take, as
  MIDI. Defaults to the current directory.
  */
  readonly exportDirectory?: string
  /**
  How long notes take to die away in the 9 key's WAV, in seconds, in place
  of the sound's own: the release setting, which the output plays with too.
  */
  readonly release?: number
  /**
  The rate the 9 key's WAV is written at, and sample sets are loaded at in
  the picker: the sampleRate setting. Default: the output's own rate, or
  `DEFAULT_SAMPLE_RATE` for an output that doesn't mix.
  */
  readonly sampleRate?: number
  /**
  The piano's sample files, which the 9 key's WAV is played with. Defaults
  to the built-in piano.
  */
  readonly samples?: PianoSamples
  /**
  How hard a plain key and a key held with Shift strike.
  */
  readonly velocities?: Velocities
  /**
  What is wrong as the piano starts, most important first, such as how to
  get faster sound: each stays on the message line until Esc.
  */
  readonly notice?: string | readonly StartProblem[]
  /**
  The link to other apps playing in time, from --sync.
  */
  readonly sync?: BeatLink
  /**
  Where the piano roll goes, from --roll or the settings file. R changes it.
  */
  readonly roll?: RollSetting
  /**
  Keeps a roll setting chosen with R. Returns why it couldn't, if it
  couldn't.
  */
  readonly onRollChange?: (roll: RollSetting) => string | undefined
  /**
  Keeps a snap grid chosen with 8. Returns why it couldn't, if it couldn't.
  */
  readonly onQuantizeChange?: (quantize: Quantize) => string | undefined
  /**
  The clock a take is timed by, in milliseconds. Tests set their own.
  */
  readonly takeClock?: () => number
  /**
  The loop kept from last time. Space opens and plays it until another key
  is pressed, unless `openLastLoop` opened it already.
  */
  readonly lastLoop?: KeptLoop
  /**
  Open `lastLoop` straight away, from --last-loop.
  */
  readonly openLastLoop?: boolean
  /**
  The sample sets `lastLoop`'s notes were played on, loaded, so each note
  plays on its own.
  */
  readonly loopSets?: readonly SampleSource[]
  /**
  What to say when `lastLoop` opens about sample sets its notes were played
  on that can't be played now, whose notes play on the piano.
  */
  readonly loopSetsMissing?: string
  /**
  Keeps the loop between sessions, given the looper once it's made, and
  how to tell the player about it. Returns what to call when the piano
  closes.
  */
  readonly keepLoop?: (looper: Looper, report: LoopReport) => () => void
  /**
  What the keys play, from --sound or the settings file. V changes it.
  */
  readonly sound?: SoundName
  /**
  Keeps a sound chosen with V. Returns why it couldn't, if it couldn't. The
  sampled sound is kept with `onSampledChange` instead, with its set.
  */
  readonly onSoundChange?: (sound: SoundName) => string | undefined
  /**
  The sample set the `sampled` sound plays, loaded at the start from
  --slices or the settings file. ` picks another.
  */
  readonly sampled?: SampleSource
  /**
  Where ` looks for sample sets. Default: the slices folder every app
  shares.
  */
  readonly sampleDirectory?: string
  /**
  Reads a sample set picked with ` off the main thread. Without it the set
  is read as Enter is pressed.
  */
  readonly audioWorker?: SetWorker
  /**
  Keeps a sample set picked with `, and how it plays. Returns why it
  couldn't, if it couldn't.
  */
  readonly onSampledChange?: (choice: {
    name: string
    mode: SampleMode
  }) => string | undefined
  /**
  Told what to say once the piano has closed: where a take still being
  recorded was saved.
  */
  readonly onClosed?: (text: string) => void
}

/**
Something wrong at the start, with a shorter way to say it that leads with
what to do, for a narrow window.
*/
export type StartProblem = string | { text: string; short?: string }

/**
What keeping the loop has to say.
*/
export type LoopReport = {
  /**
  A quiet word, shown when nothing else is.
  */
  note: (text: string) => void
  problem: (text: string) => void
  /**
  The loop was kept after all, so a problem keeping it can go.
  */
  saved?: () => void
}

/**
A take being recorded with C: waiting for its first note, or under way.
*/
type Taking = 'off' | 'waiting' | 'recording'

/**
The sustain pedal's key: plain N, or the key in its place on another
keyboard layout. Shift+N does nothing.
*/
const pedalKey = (): string => keyAt('n')!
const NO_SOUND = new SilentOutput()
const MAX_DISPLAY_OCTAVES = 4

/**
Rows an empty roll takes below the keyboard: the bar numbers and a few
rows of grid, with a hint.
*/
const EMPTY_ROLL_ROWS = 4

/**
Smallest window tPiano draws in: one octave of keys, the status line and the
footer. Below it, a message asks for a bigger window.
*/
export const MIN_COLUMNS = 44
export const MIN_ROWS = 12
const MINIMUM = { columns: MIN_COLUMNS, rows: MIN_ROWS }

/**
The question \\ asks before it clears the loop.
*/
export const CLEAR_QUESTION = 'Press \\ again to clear the loop'

/**
The keys that move the octave, by how far, by their places: Z and X, and
[ and ] as in tBand. Shift does the same.
*/
const OCTAVE_STEPS: Readonly<Record<string, 1 | -1>> = {
  z: -1,
  x: 1,
  '[': -1,
  ']': 1,
}

/**
How far a key in a place moves the octave, if it moves it.
*/
const octaveStep = (place: string | undefined): 1 | -1 | undefined =>
  place === undefined ? undefined : OCTAVE_STEPS[place]

/**
The letters that act once a press, by their places. ` opens the sample
sets, as a shared key, and acts once a press too.
*/
const ONE_PRESS_KEYS: ReadonlySet<string> = new Set(['r', 'c', 'v'])

/**
The key a press acts on once, by the name `onePress` knows it by, if it's
one of them.
*/
const onePressKey = (
  action: SharedAction | undefined,
  place: string | undefined
): string | undefined =>
  action === 'sampleSets'
    ? '`'
    : place !== undefined && ONE_PRESS_KEYS.has(place)
      ? place
      : undefined

/**
No notes sounding, typed so the mirror can take any set later.
*/
const noNotes: ReadonlySet<number> = new Set()

const noSets: readonly SampleSource[] = []

const noProblems: readonly StartProblem[] = []

/**
Each pitch of the loop once for each sound it plays on, to get ready.
*/
const uniqueNotes = (
  notes: ReadonlyArray<{ midi: number; sound?: NoteSound }>
): NoteToPrepare[] => {
  const seen = new Set<string>()
  const unique: NoteToPrepare[] = []
  for (const { midi, sound } of notes) {
    // A note without a sound plays on the keys' one, as a key does.
    const key = `${sound ? soundKey(sound) : 'keys'} ${midi}`
    if (seen.has(key)) {
      continue
    }

    seen.add(key)
    unique.push(sound ? { midi, sound } : midi)
  }

  return unique
}

/**
What R says it set the roll to.
*/
const ROLL_TEXT: Record<RollSetting, string> = {
  auto: 'Piano roll: auto, beside or below the keyboard as the window allows',
  below: 'Piano roll: below the keyboard',
  beside: 'Piano roll: beside the keyboard',
  off: 'Piano roll: off',
}

/**
The rate the 9 key's WAV and the picker's sets are made at: the one asked
for, or the output's own.
*/
const rateFor = (output: NoteOutput, wanted: number | undefined): number =>
  wanted ?? output.sampleRate ?? DEFAULT_SAMPLE_RATE

export default function App({
  initialOctave = 4,
  initialOctaves = 2,
  output = NO_SOUND,
  muted: initiallyMuted = false,
  loop: loopSettings,
  exportDirectory,
  release,
  sampleRate: wantedRate,
  samples,
  velocities = DEFAULT_VELOCITIES,
  notice = noProblems,
  noticeMs,
  sync,
  roll: initialRoll = 'auto',
  onRollChange,
  onQuantizeChange,
  lastLoop,
  openLastLoop,
  loopSets = noSets,
  loopSetsMissing,
  keepLoop,
  takeClock,
  // Piano unless another sound is asked for.
  sound: wantedSound,
  onSoundChange,
  sampled: initialSampled,
  sampleDirectory,
  audioWorker,
  onSampledChange,
  onClosed,
}: AppProps) {
  const hasSound = output.kind !== 'silent'
  const sampleRate = rateFor(output, wantedRate)
  const { columns, rows } = useWindowSize()
  const { exit, suspendTerminal } = useApp()

  const [octave, setOctave] = useState(() => clampOctave(initialOctave))
  const [octaves, setOctaves] = useState(initialOctaves)
  const [down, setDown] = useState<ReadonlyMap<string, number>>(() => new Map())
  const [sounding, setSounding] = useState<ReadonlySet<number>>(() => new Set())
  const [sustain, setSustain] = useState(false)
  const [muted, setMuted] = useState(
    initiallyMuted || (!hasSound && output.setSound === undefined)
  )
  const [mode, setMode] = useState<InputMode>('unknown')
  const [showHelp, setShowHelp] = useState(false)
  // With --last-loop the loop from last time opens at once; otherwise
  // it's offered.
  const [opened, offer] = splitLastLoop(lastLoop, openLastLoop)
  // What just happened fades after a few seconds; what is wrong, such as
  // the start's notice or a sound that can't play, stays until Esc or
  // until it comes right.
  const [board] = useState(() =>
    startingMessages({
      notice,
      opened: output.loopEngine ? opened : undefined,
      setsMissing: loopSetsMissing,
      cantPlay: soundMissing(wantedSound, output),
      noticeMs,
    })
  )
  const shownMessage = useMessages(board)
  const say = useCallback(
    (text: string | undefined) => {
      if (text !== undefined) {
        board.notice(text)
      }
    },
    [board]
  )
  const [roll, setRoll] = useState<RollSetting>(initialRoll)
  const [taking, setTaking] = useState<Taking>('off')
  const [sound, setSound] = useState<SoundName>(() =>
    startingSound(wantedSound, output, initialSampled)
  )
  const [sampled, setSampled] = useState(initialSampled)
  // Bumped to redraw when the loop changes or moves on.
  const [, redraw] = useReducer((count: number) => count + 1, 0)

  const looper = useMemo(
    () => makeLooper(output, loopSettings, opened),
    // The settings only matter when the looper is made.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [output]
  )
  const looperRunning = looper?.running === true
  // False while the others play at a tempo tPiano can't.
  const [inTime, setInTime] = useState(true)
  const { offered, offerKey } = useLoopOffer({
    looper,
    loop: offer,
    // Following another app, the loop takes its tempo, as --last-loop does.
    following: () => sync?.role === 'follower',
    missing: loopSetsMissing,
    say,
    problem(text) {
      board.problem(text, { id: 'sets' })
    },
  })
  const fxState = useFxState(output.fxSend)
  // A second \\ within a few seconds clears the loop; any other key, or
  // the wait, lets the question go.
  const [confirm] = useState(
    () =>
      new ConfirmTwice({
        onCancel({ message }) {
          if (board.current()?.text === message) {
            board.clearNotice()
          }
        },
      })
  )
  useEffect(
    () => () => {
      confirm.dispose()
    },
    [confirm]
  )

  // Mutable mirrors of state for the input callbacks, which run outside render.
  // Tells taps from auto-repeat where the terminal reports no releases.
  const tapFilter = useMemo(() => new TapFilter(), [])
  const liveRef = useRef({
    octave,
    // The octaves asked for and the piano roll: two presses in one read
    // both see the first one's change.
    octaves,
    roll,
    sustain,
    muted,
    down: new Map<string, number>(),
    sounding: noNotes,
    // Notes being recorded into the loop, by key, until they stop sounding.
    recorded: new Map<number, HeldNote>(),
    // Whether the key being passed to the tracker was struck with Shift.
    accent: false,
    sound,
    sampled,
    // The take being recorded with C, if any.
    take: undefined as Take | undefined,
    // Whether 9 is still writing a WAV of the loop.
    savingWav: false,
  })
  useEffect(() => {
    liveRef.current.octave = octave
    liveRef.current.sustain = sustain
    liveRef.current.muted = muted
  }, [octave, sustain, muted])

  // Every sample set the loop's notes might play, by name and mode: the
  // last loop's, and each set picked since, as notes recorded on it keep it.
  // A set is added to the output as it's added here, so the loop can play it.
  const setsRef = useRef<Map<string, SampleSource> | undefined>(undefined)
  const addSet = useCallback(
    (set: SampleSource) => {
      setsRef.current ??= new Map()
      setsRef.current.set(setKey(set.name, set.mode), set)
      output.addSampleSet?.(set.name, set.mode, set.instrument)
    },
    [output]
  )
  useEffect(() => {
    for (const set of loopSets) {
      addSet(set)
    }
    // The loop's sets are only loaded at the start.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [addSet])
  const findSet = useCallback(
    (set: string, played: SampleMode) =>
      setsRef.current?.get(setKey(set, played))?.instrument,
    []
  )

  useEffect(() => {
    liveRef.current.sound = sound
    if (sampled) {
      addSet(sampled)
    }

    output.setSampled?.(sampled?.instrument)
    output.setSound?.(sound)
  }, [output, addSet, sound, sampled])

  // Get the notes the loop and the letter keys play ready before they are
  // needed: the loop's first, on their own sounds, since they are made while
  // the sound plays. A note kept without a sound plays on the keys' one, so
  // V gets it ready again.
  useEffect(() => {
    const loopNotes = uniqueNotes(looper?.notes() ?? [])
    const keyNotes = Object.values(noteKeys()).map(
      (offset) => midiFor('C', octave) + offset
    )
    output.prepare?.([...loopNotes, ...keyNotes])
  }, [output, looper, sound, sampled, octave])

  // Keep the mirror current at once, so a key event that lands before the
  // next render already sees the change.
  const changeSustain = useCallback((on: boolean) => {
    liveRef.current.sustain = on
    setSustain(on)
  }, [])

  // The mirror changes at once and the state follows, so the input callbacks
  // never act on notes from inside a state updater.
  // A take keeps each note for as long as it sounds, so the pedal is kept in
  // the notes' lengths.
  const changeSounding = useCallback((next: ReadonlySet<number>) => {
    const { take, sounding: previous } = liveRef.current
    if (take) {
      for (const midi of previous) {
        if (!next.has(midi)) {
          take.noteOff(midi)
        }
      }
    }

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
          board.problem(problem, { id: 'player' })
        },
        // Sound moved to another player.
        notice(text) {
          board.resolve('player')
          say(text)
        },
      }),
    [output, endRecorded, changeSounding, board, say]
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

  // Save the loop as it changes, and once more on the way out.
  useEffect(() => {
    if (!looper || !keepLoop) {
      return undefined
    }

    return keepLoop(looper, {
      note(text) {
        if (board.current() === undefined) {
          say(text)
        }
      },
      problem(text) {
        board.problem(text, { id: 'keep' })
      },
      saved() {
        board.resolve('keep')
      },
    })
    // Only once, for the looper it was made with.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [looper])

  // In time with other apps: the loop starts and stays on the shared beat
  // grid, and the tempo goes both ways.
  useEffect(() => {
    if (!sync) {
      return undefined
    }

    // Without a loop to play, only the header follows the link.
    if (!looper) {
      return sync.onChange(() => {
        redraw()
      })
    }

    // Who leads and who's playing show on the header, and the tempo goes
    // both ways: the follower takes the grid's and passes tPiano's on.
    const following = new SyncFollower(sync, {
      self: SYNC_APP,
      name: 'tPiano',
      appTempo: () => looper.tempo,
      setTempo(tempo) {
        looper.followTempo(tempo)
      },
      range: { min: MIN_TEMPO, max: MAX_TEMPO },
      say,
      problem(text) {
        setInTime(false)
        board.problem(text, { id: 'sync' })
      },
      resolve() {
        setInTime(true)
        board.resolve('sync')
      },
      changed: redraw,
    })
    const loopSync = output.frameClock
      ? new LoopSync({
          link: sync,
          clock: output.frameClock,
          looper,
          follower: following,
        })
      : undefined
    return () => {
      following.dispose()
      loopSync?.dispose()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sync, looper, output, say])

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
    (midi: number, velocity: number) => {
      const { take } = liveRef.current
      if (take) {
        if (!take.started) {
          setTaking('recording')
        }

        take.noteOn(midi, velocity, SOUND_PROGRAMS[liveRef.current.sound])
      }

      changeSounding(new Set(liveRef.current.sounding).add(midi))
      if (liveRef.current.muted) {
        return
      }

      // Striking a ringing key again ends the note it replaces.
      endRecorded(midi)
      output.noteOn(midi, velocity)
      // The note keeps the sound it's played on, whatever V does next.
      const handle = looper?.noteStart(
        midi,
        velocity,
        undefined,
        noteSoundOf(liveRef.current.sound, liveRef.current.sampled)
      )
      if (handle) {
        liveRef.current.recorded.set(midi, handle)
      }
    },
    [output, looper, endRecorded, changeSounding, setTaking]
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

  // N where the terminal reports no key releases.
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
          if (key === pedalKey()) {
            changeSustain(true)
            return
          }

          const midi = midiForKey(key, liveRef.current.octave)
          if (midi === undefined || !isInRange(midi)) {
            return
          }

          liveRef.current.down.set(key, midi)
          setDown(new Map(liveRef.current.down))
          startNote(midi, velocityFor(liveRef.current.accent, velocities))
        },
        onUp(key) {
          if (key === pedalKey()) {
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

          // A sound that lasts as long as it's held stops at an estimated
          // release too.
          if (tracker.mode === 'native' || !RINGS_OUT[liveRef.current.sound]) {
            stopNote(midi)
          } else if (liveRef.current.muted) {
            // Nothing is sounding, so no player will say when the note
            // ends: let it go now, or the pedal would show it ringing.
            endRecorded(midi)
            changeSounding(without(liveRef.current.sounding, midi))
          } else {
            // It rings out by itself, and the loop keeps it as long as it's
            // heard, even if Enter closes the loop meanwhile.
            looper?.letRing(liveRef.current.recorded.get(midi))
          }
        },
      }),
    [
      startNote,
      stopNote,
      stopUnheldNotes,
      changeSustain,
      changeSounding,
      endRecorded,
      looper,
      velocities,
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

  const width = columns > 0 ? columns : 80
  const height = rows > 0 ? rows : 24
  const tooSmall = isTooSmall({ columns: width, rows: height }, MINIMUM)
  const placement = placeRoll({
    setting: roll,
    width: width - 2,
    height,
    octaves: shownOctaves,
  })
  // A roll beside the keyboard can take some of its octaves.
  const drawnOctaves = keyboardOctaves(looper, placement, shownOctaves)
  const drawnStart = Math.max(
    0,
    Math.min(octave, MAX_OCTAVE + 1 - drawnOctaves)
  )

  const help = useHelp({
    open: showHelp,
    ...helpFor({
      quantize: looper?.quantize,
      mode,
      synced: sync !== undefined,
      problems: board.recall(),
      width: width - 2,
      height,
    }),
  })

  const changeRoll = (next: RollSetting) => {
    liveRef.current.roll = next
    setRoll(next)
    const placed = placeRoll({
      setting: next,
      width: width - 2,
      height,
      octaves: Math.max(1, Math.min(liveRef.current.octaves, maxOctaves)),
    }).kind
    const waiting = (next === 'below' || next === 'beside') && placed !== next
    const text = `${ROLL_TEXT[next]}${waiting ? ', once the window has room' : ''}`
    const problem = onRollChange?.(next)
    say(problem === undefined ? text : `${text}. ${problem}`)
  }

  // Quitting, or a closed terminal, saves a take still being recorded.
  useEffect(() => {
    const live = liveRef.current
    return () => {
      const { take } = live
      live.take = undefined
      if (!take?.started) {
        return
      }

      const directory = exportDirectory ?? process.cwd()
      const tempo = looper ? Math.round(looper.tempo) : undefined
      const program = SOUND_PROGRAMS[live.sound]
      const saved = saveTake(take, directory, tempo, program)
      if (saved.done) {
        onClosed?.(saved.message)
        return
      }

      // There's no next C to try again with, so a take that couldn't be
      // saved where it was asked goes to the temporary folder instead.
      const fallback = saveTake(take, os.tmpdir(), tempo, program)
      const instead = fallback.done ? `. ${fallback.message} instead` : ''
      onClosed?.(`${saved.message}${instead}`)
    }
    // Only when the piano closes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // C starts a take, and saves it the second time.
  const toggleTake = () => {
    const { take } = liveRef.current
    if (!take) {
      liveRef.current.take = new Take(takeClock)
      setTaking('waiting')
      say(`Your next note starts a take. ${keyLabel('c')!} saves it`)
      return
    }

    const saved = saveTake(
      take,
      exportDirectory ?? process.cwd(),
      looper ? Math.round(looper.tempo) : undefined,
      SOUND_PROGRAMS[liveRef.current.sound]
    )
    if (saved.done) {
      liveRef.current.take = undefined
      setTaking('off')
      board.resolve('take')
      board.notice(saved.message, { short: saved.short })
      return
    }

    // The take goes on, so nothing played is lost: C tries again.
    board.problem(
      `Couldn't save the take, so it goes on and ${keyLabel('c')!} tries again: ${saved.problem}`,
      { id: 'take' }
    )
  }

  // V moves on to the next sound, Shift+V back to the one before, and the
  // choice is kept.
  const nextSound = (back = false) => {
    if (!output.setSound) {
      say(otherSoundsText(output))
      return
    }

    // The sampled sound comes round once a set has been picked.
    const { sampled: source } = liveRef.current
    const sounds = SOUNDS.filter(
      (each) => each !== 'sampled' || source !== undefined
    )
    const at = sounds.indexOf(liveRef.current.sound)
    const next = sounds[(at + (back ? sounds.length - 1 : 1)) % sounds.length]!
    liveRef.current.sound = next
    setSound(next)
    // The sampled sound is kept with the set playing now, so the next start
    // plays the same set.
    const problem =
      next === 'sampled' && source !== undefined
        ? onSampledChange?.({ name: source.name, mode: source.mode })
        : onSoundChange?.(next)
    const text = `Sound: ${soundLabel(next, source)}`
    say(problem === undefined ? text : `${text}. ${problem}`)
  }

  // Play a set picked with `, and keep the choice.
  const playSet = (source: SampleSource) => {
    liveRef.current.sampled = source
    liveRef.current.sound = 'sampled'
    setSampled(source)
    setSound('sampled')
    const problem = onSampledChange?.({ name: source.name, mode: source.mode })
    const text = `Sound: ${soundLabel('sampled', source)}, ${playedText(source)}`
    say(problem === undefined ? text : `${text}. ${problem}`)
  }

  const samplePicker = useSamplePicker({
    directory: sampleDirectory,
    sampleRate,
    playing: () => liveRef.current.sampled,
    onChosen: playSet,
    say,
    preview(heard) {
      output.preview?.(heard)
    },
    worker: audioWorker,
  })

  // ` opens the sample sets, on the one playing now.
  const openPicker = () => {
    if (output.setSound) {
      setShowHelp(false)
      samplePicker.open()
    } else {
      say(otherSoundsText(output))
    }
  }

  // Keys that act once a press: R and Tab move the roll on (Shift+Tab
  // back), C starts or saves a take, V moves on to the next sound (Shift+V
  // the one before), ` opens the sample sets.
  const onePress: Record<string, (shifted: boolean) => void> = {
    r() {
      changeRoll(nextRollSetting(liveRef.current.roll))
    },
    tab(shifted) {
      changeRoll(
        (shifted ? previousRollSetting : nextRollSetting)(liveRef.current.roll)
      )
    },
    c: toggleTake,
    v: nextSound,
    '`': openPicker,
  }

  // Holding one of them where releases are estimated sends a stream of it:
  // one press acts once.
  const pressOnce = (
    letter: string,
    type: Key['eventType'],
    shifted: boolean
  ) => {
    const act = () => {
      onePress[letter]!(shifted)
    }

    if (type === undefined) {
      tapFilter.tap(letter, act)
    } else {
      act()
    }
  }

  const changeOctave = (next: number) => {
    liveRef.current.octave = clampOctave(next)
    setOctave(liveRef.current.octave)
  }

  const changeOctaves = (step: 1 | -1) => {
    liveRef.current.octaves = stepOctaves(
      liveRef.current.octaves,
      maxOctaves,
      step
    )
    setOctaves(liveRef.current.octaves)
  }

  // \\ asks first, and a clear can be taken back with Backspace.
  const askToClear = (playing: Looper, type: Key['eventType']) => {
    if (!playing.hasLoop && !playing.running) {
      say('There is no loop to clear')
      return
    }

    const asked = confirm.ask(
      'clear',
      CLEAR_QUESTION,
      () => {
        const back = playing.clear()
        endAllRecorded()
        say(back ? clearedMessage('the loop') : 'Cleared the loop')
      },
      type
    )
    if (asked === 'asked') {
      say(CLEAR_QUESTION)
    }
  }

  // 9 saves the loop as MIDI at once, then as a WAV while playing goes on.
  const saveLoopNow = (playing: Looper) => {
    if (liveRef.current.savingWav) {
      say('Still writing the last WAV of the loop')
      return
    }

    const saving = saveLoop(playing, {
      directory: exportDirectory ?? process.cwd(),
      sound: liveRef.current.sound,
      sampled: liveRef.current.sampled,
      sets: findSet,
      release,
      sampleRate,
      samples: samples ?? BUILT_IN_PIANO,
      say,
    })
    if (!saving) {
      return
    }

    liveRef.current.savingWav = true
    void saving.finally(() => {
      liveRef.current.savingWav = false
    })
  }

  /**
  The loop's keys. Returns whether `action` was one of them.
  */
  const loopKey = (
    action: SharedAction | undefined,
    input: string,
    key: Key
  ): boolean => {
    if (action === undefined || !LOOP_ACTIONS.has(action)) {
      return false
    }

    if (!looper) {
      // Sound turned off with --output none is a choice, not a missing
      // player: installing one wouldn't help.
      say(
        output.kind === 'silent' && output.name === 'off'
          ? "Sound is off (--output none), so the loop can't play"
          : `Looping needs a player that streams audio. ${installHint('tPiano')}`
      )
      return true
    }

    if (action === 'exportMidi') {
      saveLoopNow(looper)
      return true
    }

    if (action === 'clear') {
      askToClear(looper, key.eventType)
      return true
    }

    say(
      actOnLoop(looper, action, {
        bigStep: normalizeKey(input, key).shift,
        keepQuantize: onQuantizeChange,
      })
    )
    return true
  }

  // M mutes, and with sound off still holds what goes to tFx.
  const toggleMute = () => {
    if (!hasSound && output.fxSend === undefined) {
      say(
        output.name === 'off'
          ? 'Sound is off (--output none), so there is nothing to mute'
          : 'No sound player, so there is nothing to mute'
      )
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
  }

  // Esc lets go of every note, and puts away the messages on the line.
  const silence = () => {
    board.dismiss()
    tracker.releaseAll()
    changeSustain(false)
    endAllRecorded()
    output.stopAll()
    changeSounding(new Set())
  }

  const handleKey = (input: string, key: Key) => {
    const type = key.eventType
    const character = input.toLowerCase()
    // Shift plays a note louder. Shifted ; and ' arrive as : and ".
    const press = normalizeKey(input, key)

    if (worksPedal(press.char, key, isShifted(press.shift, key))) {
      if (type === undefined) {
        // Without key releases the pedal can't be held, so N toggles it.
        tracker.noteLegacyInput()
        setMode(tracker.mode)
        tapFilter.tap(pedalKey(), togglePedal)
        return
      }

      tracker.handle(pedalKey(), type)
      setMode(tracker.mode)
      return
    }

    if (
      midiForKey(press.char, octave) !== undefined &&
      !key.ctrl &&
      !key.meta
    ) {
      liveRef.current.accent = isShifted(press.shift, key)
      tracker.handle(press.char, type)
      setMode(tracker.mode)
      return
    }

    // Everything below acts once, on press, but holding Backspace keeps
    // taking back notes, as it keeps deleting letters.
    const action = actionFor(KEYS, input, key)
    if (!actsNow(action, key)) {
      return
    }

    if (type === undefined) {
      tracker.noteLegacyInput()
    }

    setMode(tracker.mode)

    if (key.ctrl) {
      if (action === 'suspend') {
        // Let go of every note first: nothing can stop them while suspended.
        // A first take still being recorded is kept, as Space keeps it.
        tracker.releaseAll()
        changeSustain(false)
        looper?.stopKeepingTake()
        endAllRecorded()
        output.stopAll()
        changeSounding(new Set())
        suspendToShell(suspendTerminal).catch((error_: unknown) => {
          say(
            error_ instanceof CannotSuspendError
              ? `${error_.message}: this terminal has no job control`
              : `Couldn't suspend: ${error_ instanceof Error ? error_.message : String(error_)}`
          )
        })
      } else if (action === 'bringBack') {
        // Ctrl+Y brings back what Backspace took back. Y alone plays a
        // note; with Ctrl it never does.
        loopKey(action, input, key)
      }

      return
    }

    if (loopKey(action, input, key)) {
      return
    }

    if (action === 'snapLoop') {
      say(looper ? snapLoopNow(looper) : 'Nothing to snap yet')
      return
    }

    // TPiano's own keys sit in the same places on every keyboard layout.
    const place = placeOf(press.char)
    const step = octaveStep(place)
    const letter = onePressKey(action, place)
    if (step !== undefined) {
      const act = () => {
        changeOctave(liveRef.current.octave + step)
      }

      // Holding Z, X, [ or ] where releases are estimated sends a stream of
      // them: one press moves one octave.
      if (type === undefined) {
        tapFilter.tap(press.char, act)
      } else {
        act()
      }
    } else if (letter !== undefined) {
      pressOnce(letter, type, isShifted(press.shift, key))
    } else if (key.tab) {
      // Tab moves the roll on, as R does, and Shift+Tab back.
      pressOnce('tab', type, key.shift)
    } else if (key.upArrow) {
      changeOctave(liveRef.current.octave + 1)
    } else if (key.downArrow) {
      changeOctave(liveRef.current.octave - 1)
    } else if (key.rightArrow) {
      changeOctaves(1)
    } else if (key.leftArrow) {
      changeOctaves(-1)
    } else if (placeOf(character) === 'm') {
      toggleMute()
    } else if (showHelp && action === 'silence') {
      setShowHelp(false)
    } else if (action === 'silence') {
      silence()
    } else if (action === 'help') {
      setShowHelp((previous) => !previous)
    }
  }

  useInput((input, key) => {
    for (const [character, characterKey] of splitKeys(input, key)) {
      // Behind the too-small screen only Ctrl+C, Ctrl+Z, Esc and releases
      // act: the rest would act on a screen nobody can see.
      if (tooSmall && !tooSmallAllows(character, characterKey, KEYS)) {
        continue
      }

      // Ctrl+C quits from anywhere: the help, the sample picker, the
      // too-small screen. The app ends, and the loop is kept and a take under
      // way saved on the way out. Only the press counts, not its repeats or
      // its release.
      const action = actionFor(KEYS, character, characterKey)
      if (action === 'quit') {
        if (actsNow(action, characterKey)) {
          exit()
        }

        continue
      }

      // Every key hears the clear question first: any other key lets it go.
      confirm.key(
        action === 'clear' ? 'clear' : undefined,
        characterKey.eventType
      )
      // The picker takes the presses; releases still let go of notes, and
      // Ctrl keys still suspend.
      if (
        samplePicker.isOpen() &&
        characterKey.eventType !== 'release' &&
        !characterKey.ctrl
      ) {
        samplePicker.input(character, characterKey)
      } else if (showHelp) {
        // ↑ ↓ Page Up and Page Down turn a help of more pages; two presses
        // in one read turn two pages. Behind the help only the keys that
        // close it, suspend and releases act.
        if (!help.onKey(characterKey) && actsBehindHelp(action, characterKey)) {
          handleKey(character, characterKey)
        }
      } else if (!offerKey(character, characterKey)) {
        handleKey(character, characterKey)
      }
    }
  })

  // Where releases are estimated, say so once, as soon as the line is free:
  // the first key may have something of its own to say, such as \\ asking
  // to be pressed again.
  const lineFree = shownMessage === undefined
  useEffect(() => {
    if (mode === 'estimated' && lineFree) {
      board.notice(KEY_RELEASE_TEXT.estimated, { once: 'releases' })
    }
  }, [mode, lineFree, board])

  if (tooSmall) {
    return (
      <TooSmallScreen
        app="tPiano"
        columns={width}
        rows={height}
        minimum={MINIMUM}
        keys={KEYS}
        keepsGoing={looperRunning ? 'The loop keeps playing.' : undefined}
      />
    )
  }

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

  const chord = chordName(playing)
  // Short windows lose the blank rows first.
  const roomy = height >= ROOMY_ROWS
  // The keys, what's playing and the loop line, which a roll beside the
  // keyboard sits next to.
  const keyboard = (
    <>
      <Box marginY={roomy ? 1 : 0}>
        <Keyboard
          startOctave={drawnStart}
          octaves={drawnOctaves}
          playOctave={octave}
          stateOf={stateOf}
        />
      </Box>
      <PlayingLine
        notes={playing}
        pastEdge={notesPastEdge(drawnStart, drawnOctaves, octave)}
      />
      {looper ? (
        <LoopLine
          view={loopView(looper)}
          // Beside a roll the line stays under the keyboard.
          width={
            placement.kind === 'beside'
              ? keyboardWidth(drawnOctaves) + 1
              : width - 2
          }
        />
      ) : null}
    </>
  )

  return (
    <Box
      flexDirection="column"
      paddingX={1}
      paddingY={roomy ? 1 : 0}
      height={height}
    >
      {/* The header, error line and footer never shrink; the middle does. */}
      <Box flexShrink={0} justifyContent="space-between">
        <HeaderLine
          parts={pianoHeader({
            octave,
            sustain,
            taking,
            sound,
            sampled,
            muted,
            sends: output.fxSend !== undefined,
            output,
            fx: fxState,
            sync: sync && { link: sync, inTime },
          })}
          // The chord at the right takes its room first, so nothing on
          // the left is cut under it.
          width={width - 2 - chordWidth(chord)}
        />
        <ChordName chord={chord} />
      </Box>
      {samplePicker.state ? (
        <Box
          flexDirection="column"
          flexGrow={1}
          marginTop={roomy ? 1 : 0}
          overflow="hidden"
        >
          <SamplePicker
            state={samplePicker.state}
            playing={playingSet(sound, sampled)}
            rows={help.props.height}
            width={width - 2}
          />
        </Box>
      ) : showHelp ? (
        <Box
          flexDirection="column"
          flexGrow={1}
          marginTop={roomy ? 1 : 0}
          overflow="hidden"
        >
          <HelpScreen {...help.props} />
        </Box>
      ) : (
        <PlayArea
          looper={looper}
          placement={placement}
          keyboard={keyboard}
          keyboardColumns={keyboardWidth(drawnOctaves) + 1}
          held={new Set(playing)}
          width={width - 2}
          roomy={roomy}
          plainVelocity={velocities.velocity}
        />
      )}
      <Box flexShrink={0} flexDirection="column">
        {offered ? (
          <Text wrap="truncate-end">{offerText(offered, width - 2)}</Text>
        ) : (
          <MessageLine message={shownMessage} width={width - 2} />
        )}
        <Text dimColor wrap="truncate-end">
          {bottomLine({
            picker: samplePicker.state,
            helpFooter: showHelp ? help.footer(width - 2) : undefined,
            width: width - 2,
          })}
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
Columns the chord name takes at the right of the header, with its gap.
*/
const chordWidth = (chord: string | undefined): number =>
  chord === undefined ? 0 : cellWidth(chord) + 2

/**
What the held notes make, at the right of the header, where it never moves
the rest of the line. Nothing for one note.
*/
function ChordName({ chord }: { readonly chord: string | undefined }) {
  return chord === undefined ? null : (
    <Box flexShrink={0} marginLeft={2}>
      <Text bold>{chord}</Text>
    </Box>
  )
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
      beatsPerBar={looper.beatsPerBar}
    />
  )
}

/**
Octaves the keyboard draws: a roll beside it can take some.
*/
const keyboardOctaves = (
  looper: Looper | undefined,
  placement: RollPlacement,
  shown: number
): number => (looper && placement.kind === 'beside' ? placement.octaves : shown)

type PlayAreaProps = {
  readonly looper: Looper | undefined
  readonly placement: RollPlacement
  /**
  The keys, what's playing and the loop line.
  */
  readonly keyboard: React.ReactNode
  readonly keyboardColumns: number
  readonly held: ReadonlySet<number>
  readonly width: number
  readonly roomy: boolean
  readonly plainVelocity: number
}

/**
The keyboard, with the loop's roll beside or below it, or its lanes under
the loop line.
*/
function PlayArea({
  looper,
  placement,
  keyboard,
  keyboardColumns,
  held,
  width,
  roomy,
  plainVelocity,
}: PlayAreaProps) {
  if (!looper) {
    return (
      <Box flexDirection="column" flexGrow={1}>
        {keyboard}
      </Box>
    )
  }

  switch (placement.kind) {
    case 'beside': {
      return (
        <Box flexDirection="column" flexGrow={1}>
          <Box flexShrink={0}>
            <Box flexDirection="column" flexShrink={0} width={keyboardColumns}>
              {keyboard}
            </Box>
            <Box marginLeft={ROLL_GAP} marginTop={roomy ? 1 : 0}>
              <Roll
                plainVelocity={plainVelocity}
                looper={looper}
                held={held}
                width={placement.width}
                height={placement.height}
                emptyHeight={KEYBOARD_ROWS}
              />
            </Box>
          </Box>
        </Box>
      )
    }

    case 'below': {
      return (
        <Box flexDirection="column" flexGrow={1}>
          {keyboard}
          <Roll
            plainVelocity={plainVelocity}
            looper={looper}
            held={held}
            width={placement.width}
            height={placement.height}
            emptyHeight={EMPTY_ROLL_ROWS}
          />
        </Box>
      )
    }

    case 'lanes': {
      return (
        <Box flexDirection="column" flexGrow={1}>
          {keyboard}
          <Lanes looper={looper} width={width} rows={placement.rows} />
        </Box>
      )
    }
  }
}

type RollProps = {
  readonly looper: Looper
  readonly held: ReadonlySet<number>
  readonly width: number
  /**
  Most rows the roll can take.
  */
  readonly height: number
  /**
  Rows it takes while there's nothing to draw.
  */
  readonly emptyHeight: number
  readonly plainVelocity: number
}

/**
The loop on a piano roll, beside or below the keyboard. An empty roll is an
empty grid: the loop line under the keys says what Enter does.
*/
function Roll({
  looper,
  held,
  width,
  height,
  emptyHeight,
  plainVelocity,
}: RollProps) {
  const notes = looper.hasLoop ? looper.drawnNotes() : []
  return (
    <PianoRoll
      notes={notes}
      loopTicks={looper.loopTicks}
      position={looper.running ? looper.position() : undefined}
      recording={looper.recordingNow}
      quantize={looper.quantize}
      held={held}
      width={width}
      height={rollHeight(notes, height, emptyHeight)}
      plainVelocity={plainVelocity}
      beatsPerBar={looper.beatsPerBar}
    />
  )
}

const footer = (width: number): string => {
  const { full, narrow } = footerText()
  return width >= full.length ? full : narrow
}

function without<T>(set: ReadonlySet<T>, value: T): ReadonlySet<T> {
  if (!set.has(value)) {
    return set
  }

  const next = new Set(set)
  next.delete(value)
  return next
}

/**
Why V can't change the sound: a player that plays the piano's sample files
has only the piano, and without a player there's no sound to change.
*/
const otherSoundsText = (output: NoteOutput): string => {
  if (output.kind === 'silent') {
    if (output.name === 'off') {
      return "Sound is off (--output none), so there's no sound to change"
    }

    const reason = output instanceof SilentOutput ? output.reason : undefined
    return `No sound player, so there's no sound to change. ${
      reason ?? installHint('tPiano')
    }`
  }

  return `${output.name} plays only the piano. ${installHint("tPiano's other sounds")}`
}

/**
Why the sound tPiano was asked to start with can't play, if it can't.
Without a player the start's notice already says why there's no sound.
*/
const soundMissing = (
  wanted: SoundName | undefined,
  output: NoteOutput
): string | undefined =>
  wanted === undefined ||
  wanted === 'piano' ||
  output.setSound !== undefined ||
  output.kind === 'silent'
    ? undefined
    : otherSoundsText(output)

/**
The sound the keys start on: the one asked for, unless the player has only
the piano, which plays its files as they are, or it's the sampled sound
with no set to play.
*/
const startingSound = (
  wanted: SoundName | undefined,
  output: NoteOutput,
  sampled: SampleSource | undefined
): SoundName =>
  wanted === undefined ||
  output.setSound === undefined ||
  (wanted === 'sampled' && sampled === undefined)
    ? 'piano'
    : wanted

/**
The sample set playing now, if the sampled sound is.
*/
const playingSet = (
  sound: SoundName,
  sampled: SampleSource | undefined
): string | undefined => (sound === 'sampled' ? sampled?.name : undefined)

/**
The line under everything: the picker's keys, the help's, or the piano's.
*/
const bottomLine = ({
  picker,
  helpFooter,
  width,
}: {
  readonly picker: PickerState | undefined
  /**
  The help's footer, while it is open.
  */
  readonly helpFooter: string | undefined
  readonly width: number
}): string =>
  picker ? pickerFooter(picker, width) : (helpFooter ?? footer(width))

/**
What messages call a sound: a sample set by its name.
*/
const soundLabel = (
  sound: SoundName,
  sampled: SampleSource | undefined
): string =>
  sound === 'sampled' && sampled
    ? `${sampled.name} (sampled, ${sampled.mode})`
    : SOUND_LABELS[sound]

/**
Shorter names for the sounds, for a narrow header.
*/
const SHORT_LABELS: Record<SoundName, string> = {
  ...SOUND_LABELS,
  'electric-piano': 'e-piano',
}

type HeaderOptions = {
  readonly octave: number
  readonly sustain: boolean
  readonly taking: Taking
  readonly sound: SoundName
  /**
  The sample set the sampled sound plays.
  */
  readonly sampled?: { readonly name: string }
  readonly muted: boolean
  /**
  Whether the keys go to tFx, which M can hold even with sound off.
  */
  readonly sends?: boolean
  /**
  The player, which the header names only when something is wrong with it.
  */
  readonly output: Pick<NoteOutput, 'kind' | 'name' | 'soundState'>
  /**
  What tFx says of tPiano's strip while it is linked.
  */
  readonly fx?: Parameters<typeof fxPart>[0]
  /**
  How tPiano is linked with --sync, if it is, and whether it can play at the
  grid's tempo.
  */
  readonly sync?: { link: SyncShown; inTime?: boolean }
}

/**
The header's parts. It shows only what is unusual: the octave always, the
pedal only while it's down, a take being recorded, a sound other than the
piano, mute, and the player only when there's something wrong with it,
which is never left out. Where they don't all fit, the tFx link goes
first, then the sync status shortens and goes, then the sound takes its
short name, then the title goes.
*/
export const pianoHeader = ({
  octave,
  sustain,
  taking,
  sound,
  sampled,
  muted,
  sends = false,
  output,
  fx,
  sync,
}: HeaderOptions): HeaderPart[] => {
  const named = sound === 'sampled' && sampled !== undefined
  return headerParts([
    { text: 'tPiano', bold: true, color: 'cyan', drop: 3 },
    { text: `octave ${octave}` },
    sustain && { text: 'sustain', bold: true, color: 'yellow' },
    taking !== 'off' && {
      text: taking === 'recording' ? '● take' : '○ take',
      color: 'record',
    },
    sound !== 'piano' &&
      (named
        ? { text: `${sampled.name} (sampled)`, short: sampled.name, shorten: 4 }
        : {
            text: SOUND_LABELS[sound],
            short: SHORT_LABELS[sound],
            shorten: 4,
          }),
    soundPart({
      ...output.soundState,
      // Without sound tPiano is muted from the start, which is no news,
      // unless it still sends to tFx.
      muted: muted && (output.kind !== 'silent' || sends),
    }),
    // The sound part shows off before muted, but with sound off a mute still
    // stops what goes to tFx, so say both.
    output.kind === 'silent' &&
      output.name === 'off' &&
      muted &&
      sends && { text: 'muted', color: 'muted' },
    sync !== undefined &&
      syncPart(sync.link, {
        self: SYNC_APP,
        inTime: sync.inTime,
        shorten: 6,
        drop: 5,
      }),
    fxPart(fx),
  ])
}

/**
What the message line starts with: the start's notice, which says what went
wrong, and the loop opened from last time, or why the sound asked for can't
play.
*/
const startingMessages = ({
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
const splitLastLoop = (
  loop: KeptLoop | undefined,
  open = false
): [KeptLoop | undefined, KeptLoop | undefined] =>
  open ? [loop, undefined] : [undefined, loop]

/**
The looper, when the output can stream a loop, with the loop from last time
already open if there is one to open.
*/
const makeLooper = (
  output: NoteOutput,
  settings: LoopSettings | undefined,
  loop: KeptLoop | undefined
): Looper | undefined => {
  if (!output.loopEngine) {
    return undefined
  }

  const looper = new Looper(output.loopEngine, settings)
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
const useLoopOffer = ({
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
  Returns whether the key was used up by the offer.
  */
  const offerKey = (input: string, key: Key): boolean => {
    if (!offered || !looper || key.eventType === 'release') {
      return false
    }

    const action = actionFor(KEYS, input, key)
    if (action === 'playStop') {
      setOffer(undefined)
      const keepTempo = following()
      looper.open(offered, { keepTempo })
      looper.play()
      const opened = describeLoop(
        keepTempo ? { ...offered, tempo: Math.round(looper.tempo) } : offered
      )
      say(`Opened your last loop: ${opened}`)
      if (missing !== undefined) {
        problem(missing)
      }

      return true
    }

    if (action !== 'help' && action !== 'suspend') {
      setOffer(undefined)
      say('Starting fresh. Your last loop is kept until you record a new one')
    }

    return false
  }

  return { offered, offerKey }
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

/**
Whether Shift was held for a letter. Caps Lock makes capitals without Shift:
those count as plain.
*/
const isShifted = (shift: boolean, key: Key): boolean =>
  key.capsLock ? key.shift : shift

/**
Whether a key works the pedal: plain N. N coming up always counts, even with
Shift pressed since, or the pedal would stay down.
*/
const worksPedal = (char: string, key: Key, shifted: boolean): boolean =>
  char === pedalKey() &&
  (key.eventType === 'release' || (!shifted && !key.ctrl && !key.meta))

/**
Whether a key acts while the help is open: the keys that close it, Ctrl keys
such as suspend, and releases, so a note held as it opened still ends.
*/
const actsBehindHelp = (action: SharedAction | undefined, key: Key): boolean =>
  action === 'help' ||
  action === 'silence' ||
  key.ctrl ||
  key.eventType === 'release'

/**
Keys other than notes and the pedal act when pressed. Backspace also acts as
it repeats, and so does Ctrl+Y, which brings back what it took.
*/
const actsNow = (action: SharedAction | undefined, key: Key): boolean =>
  key.eventType !== 'release' &&
  (key.eventType !== 'repeat' ||
    action === 'takeBackNote' ||
    action === 'bringBack')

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

    case 'cleared': {
      return clearedMessage('the loop')
    }

    case 'nothing': {
      return 'Nothing to bring back'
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
const actOnLoop = (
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
      const text = quantize === 'off' ? 'Snap off' : `Snap to ${quantize} notes`
      const problem = keepQuantize?.(quantize)
      return problem === undefined ? text : `${text}. ${problem}`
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

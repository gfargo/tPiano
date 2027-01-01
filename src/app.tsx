import os from 'node:os'
import process from 'node:process'
import { useApp, useInput, useWindowSize, type Key } from 'ink'
import React, {
  useCallback,
  useEffect,
  useEffectEvent,
  useMemo,
  useReducer,
  useRef,
  useState,
} from 'react'
import { chordName } from '@gfargo/tsoundkit/chords'
import { ConfirmTwice } from '@gfargo/tsoundkit/confirm'
import { SyncFollower } from '@gfargo/tsoundkit/sync'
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
import { actionFor, type SharedAction } from '@gfargo/tsoundkit/keymap'
import { normalizeKey, splitKeys } from '@gfargo/tsoundkit/keys'
import { NOTE_EDIT_KEY } from '@gfargo/tsoundkit/note-edit'
import {
  isTooSmall,
  tooSmallAllows,
  TooSmallScreen,
} from '@gfargo/tsoundkit/too-small'
import { followJam, type JamButton } from '@gfargo/tsoundkit/jam'
import { playKey } from '@gfargo/tsoundkit/scales'
import {
  capturedText,
  copyLoopNow,
  doubleLoopNow,
  pickedLoopText,
} from '@gfargo/tsoundkit/loop-text'
import type { MidiInput, MidiInputEvent } from '@gfargo/tsoundkit/midi-input'
import { installHint } from '@gfargo/tsoundkit/players'
import { CannotSuspendError, suspendToShell } from '@gfargo/tsoundkit/terminal'
import { clearedMessage } from '@gfargo/tsoundkit/undo'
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
  SOUND_PROGRAMS,
  SOUNDS,
  type SoundName,
} from './audio/sounds.js'
import LoopLine, { loopView } from './components/loop-line.js'
import Keyboard, {
  keyboardWidth,
  notesPastEdge,
  octavesThatFit,
  stepOctaves,
  type KeyState,
} from './components/keyboard.js'
import SamplePicker, { useSamplePicker } from './components/sample-picker.js'
import {
  MAX_TEMPO,
  MIN_TEMPO,
  type HeldNote,
  type Looper,
  type LoopSettings,
  type Quantize,
} from './looper.js'
import type { KeptLoop } from './loop-file.js'
import {
  clampOctave,
  DEFAULT_VELOCITIES,
  isInRange,
  MAX_OCTAVE,
  midiFor,
  midiForKey,
  noteInKey,
  velocityFor,
  type Velocities,
} from './notes.js'
import { BUILT_IN_PIANO, type PianoSamples } from './export.js'
import { helpFor } from './help.js'
import {
  CAPTURE_KEY,
  EDIT_KEY,
  KEYS,
  LOOP_ACTIONS,
  LOOP_DIGITS,
} from './keys.js'
import { keyLabel, midiKeyboardNotes, notesInReach, placeOf } from './layout.js'
import { useControllerShow } from './lights.js'
import { saveLoop, saveTake } from './save.js'
import { Take } from './take.js'
import { LoopSync, SYNC_APP, type BeatLink } from './sync.js'
import { TapFilter } from './tap-filter.js'
import {
  nextRollSetting,
  previousRollSetting,
  placeRoll,
  ROOMY_ROWS,
  type RollSetting,
} from './roll-layout.js'
import {
  bottomLine,
  ChordName,
  chordWidth,
  pianoHeader,
  PlayingLine,
  type Taking,
} from './app-header.js'
import PlayArea, { keyboardOctaves } from './components/play-area.js'
import {
  actsBehindHelp,
  actsNow,
  isShifted,
  octaveStep,
  onePressKey,
  pedalKey,
  worksPedal,
} from './key-handling.js'
import { useNoteEditing } from './note-editing.js'
import {
  holdQuantize,
  actOnLoop,
  pressLoopButton,
  snapLoopNow,
} from './loop-keys.js'
import {
  otherSoundsText,
  playingSet,
  soundLabel,
  soundMissing,
  startingSound,
} from './sound-choice.js'
import {
  makeLooper,
  offerText,
  splitLastLoop,
  startingMessages,
  useLoopOffer,
  type StartProblem,
} from './start-up.js'

// These were written here first, and are still found here.
export { pianoHeader } from './app-header.js'
export { snapLoopNow } from './loop-keys.js'
export { offerText, type StartProblem } from './start-up.js'

export type AppProps = {
  /**
  How long a notice shows, in ms. Only for tests, which can be slow.
  */
  readonly noticeMs?: number
  /**
  Called once as the piano opens, with a way to show a notice later.
  */
  readonly onStart?: (say: (text: string) => void) => void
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
  The MIDI keyboards that play the piano, from --midi or the settings file.
  */
  readonly midi?: Pick<MidiInput, 'listen' | 'devices'> &
    Partial<Pick<MidiInput, 'followsActive' | 'setActive' | 'show'>>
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
  The loop from last time when it isn't offered, from --fresh: it stays in its
  place, and the start is on an empty one.
  */
  readonly besideLoop?: KeptLoop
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

const NO_SOUND = new SilentOutput()

/**
How far the pitch wheel bends, each way, in semitones: what most synths do.
*/
const BEND_RANGE = 2
const MAX_DISPLAY_OCTAVES = 4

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
  onStart,
  sync,
  midi: midiInput,
  roll: initialRoll = 'auto',
  onRollChange,
  onQuantizeChange,
  lastLoop,
  besideLoop,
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
  useEffect(() => {
    onStart?.(say)
    // Once, as it opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const [roll, setRoll] = useState<RollSetting>(initialRoll)
  const [taking, setTaking] = useState<Taking>('off')
  const [sound, setSound] = useState<SoundName>(() =>
    startingSound(wantedSound, output, initialSampled)
  )
  const [sampled, setSampled] = useState(initialSampled)
  // Bumped to redraw when the loop changes or moves on.
  const [, redraw] = useReducer((count: number) => count + 1, 0)

  const looper = useMemo(
    () => makeLooper(output, loopSettings, opened, besideLoop),
    // The settings only matter when the looper is made.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [output]
  )
  const looperRunning = looper?.running === true
  // False while the others play at a tempo tPiano can't.
  const [inTime, setInTime] = useState(true)
  const { offered, offerKey, openLast, openOffer, startFresh } = useLoopOffer({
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
  const { editor, editing, editKey } = useNoteEditing(
    looper,
    output,
    (text) => {
      say(text)
      redraw()
    }
  )
  const fxState = useFxState(output.fxSend)
  const [midiDevices, setMidiDevices] = useState(() => midiInput?.devices ?? [])
  const hasMidi = midiDevices.length > 0
  // The other app in the jam that the controller plays now, if one does.
  const [playingOn, setPlayingOn] = useState<string | undefined>(undefined)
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
    const keyNotes = notesInReach(midiFor('C', octave))
    // A MIDI keyboard reaches further than the letters.
    const midiNotes = hasMidi
      ? midiKeyboardNotes().filter((note) => !keyNotes.includes(note))
      : []
    output.prepare?.([...loopNotes, ...keyNotes, ...midiNotes])
  }, [output, looper, sound, sampled, octave, hasMidi])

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

  // A key came up. Returns the note to stop, unless the pedal or the same note
  // on another key, of the computer's or a MIDI keyboard's, still holds it.
  const keyCameUp = useCallback((key: string): number | undefined => {
    const { down: held } = liveRef.current
    const note = held.get(key)
    if (note === undefined) {
      return undefined
    }

    held.delete(key)
    setDown(new Map(held))
    return liveRef.current.sustain || new Set(held.values()).has(note)
      ? undefined
      : note
  }, [])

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

          const own = midiForKey(key, liveRef.current.octave)
          if (own === undefined || !isInRange(own)) {
            return
          }

          const midi = noteInKey(own)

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

          const midi = keyCameUp(key)
          if (midi === undefined) {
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
      keyCameUp,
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

  // A MIDI keyboard plays as the letters do, as hard as each key is struck,
  // and always says when a key comes up. Its notes sound behind the help and
  // the sample picker too.
  const [scale, setScale] = useState(playKey.scale)
  const playMidi = useEffectEvent((event: MidiInputEvent) => {
    switch (event.type) {
      case 'noteOn': {
        confirm.key(undefined)
        startFresh()
        if (isInRange(event.note)) {
          const note = noteInKey(event.note)
          liveRef.current.down.set(event.key, note)
          setDown(new Map(liveRef.current.down))
          startNote(note, event.velocity)
        }

        break
      }

      case 'noteOff': {
        const note = keyCameUp(event.key)
        if (note !== undefined) {
          stopNote(note)
        }

        break
      }

      case 'pedal': {
        changeSustain(event.down)
        if (!event.down) {
          stopUnheldNotes()
        }

        break
      }

      case 'pitchBend': {
        output.bend?.(event.value * BEND_RANGE)
        break
      }

      // The piano has no knobs, and its buttons are the jam's.
      case 'control': {
        break
      }
    }
  })
  useEffect(
    () =>
      midiInput?.listen({
        event(event) {
          playMidi(event)
        },
        devices({ connected, gone }) {
          setMidiDevices([...midiInput.devices])
          board.resolve('midi')
          if (gone.length > 0) {
            // Nothing says where its wheel went.
            output.bend?.(0)
          }

          say(
            [
              connected.length > 0 && `${connected.join(', ')} connected`,
              gone.length > 0 && `${gone.join(', ')} unplugged`,
            ]
              .filter((text) => text !== false)
              .join('; ')
          )
        },
        problem(text) {
          board.problem(text, { id: 'midi' })
        },
      }),
    [midiInput, board, say, output]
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
    editing,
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
      midi: midiDevices,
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

  const clearNow = (playing: Looper) => {
    const back = playing.clear()
    endAllRecorded()
    say(back ? clearedMessage('the loop') : 'Cleared the loop')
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
        clearNow(playing)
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

  // Why there's no loop. Sound turned off with --output none is a choice, not
  // a missing player: installing one wouldn't help.
  const noLoopText = () =>
    output.kind === 'silent' && output.name === 'off'
      ? "Sound is off (--output none), so the loop can't play"
      : `Looping needs a player that streams audio. ${installHint('tPiano')}`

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
      say(noLoopText())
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

  const editNotes = () => {
    openLast()
    say(editor ? editor.toggle() : noLoopText())
    redraw()
  }

  // Undo (u) or redo (y) an edit, while notes are edited.
  const editWith = (char: 'u' | 'y'): boolean => {
    if (!editor?.active) {
      return false
    }

    const result = editor.press({ char })
    if (result !== 'other' && result.say !== undefined) {
      say(result.say)
    }

    redraw()
    return true
  }

  // The loop from last time, while it's offered, is one of them.
  const pickLoop = (playing: Looper, index: number) => {
    openLast()
    endAllRecorded()
    say(pickedLoopText(playing, playing.pickLoop(index)))
  }

  const copyLoop = (playing: Looper, to?: number) => {
    openLast()
    endAllRecorded()
    say(copyLoopNow(playing, to))
  }

  // Make the loop twice as long. `undo` is what takes it back.
  const doubleLoop = (undo?: string) => {
    openLast()
    endAllRecorded()
    say(looper ? doubleLoopNow(looper, undo) : noLoopText())
  }

  // 1 to 4 pick a loop, or with Shift copy this one there, 6 captures and 7
  // edits the notes, or with Shift doubles the loop.
  // Returns whether the key was one of them.
  const numberKey = ({ char, shift }: { char: string; shift: boolean }) => {
    if (char === NOTE_EDIT_KEY) {
      if (shift) {
        // Held down it types a stream of them: that doubles once.
        tapFilter.tap('double', () => {
          doubleLoop()
        })
      } else {
        editNotes()
      }

      return true
    }

    const index = LOOP_DIGITS.indexOf(char)
    if (index === -1 && char !== CAPTURE_KEY) {
      return false
    }

    if (!looper) {
      say(noLoopText())
    } else if (index === -1) {
      say(capturedText(looper.capture()))
    } else if (shift) {
      copyLoop(looper, index)
    } else {
      pickLoop(looper, index)
    }

    return true
  }

  // The controller's buttons work the loop, as the keys do, and pick the
  // sound. In a jam they do while the piano is the app being played.
  const pressButton = useEffectEvent((button: JamButton) => {
    confirm.key(undefined)
    if (button === 'previous' || button === 'next') {
      nextSound(button === 'previous')
      return
    }

    if (button === 'mute') {
      toggleMute()
      return
    }

    if (!looper) {
      say(noLoopText())
      return
    }

    if (button === 'previousTrack' || button === 'nextTrack') {
      openLast()
      const from = looper.nextLoop ?? looper.loopIndex
      pickLoop(looper, from + (button === 'nextTrack' ? 1 : -1))
      return
    }

    // While notes are edited, Undo takes back an edit.
    if (button === 'undo' && editWith('u')) {
      return
    }

    // The loop from last time, while it's offered, is the one to play.
    if (button === 'play' || button === 'restart' || button === 'loop') {
      if (openOffer()) {
        return
      }
    } else if (button === 'record') {
      startFresh()
    }

    say(pressLoopButton(looper, button, { keepQuantize: onQuantizeChange }))
  })
  // Undo held on a controller. Holding it is the asking.
  const clearLoop = useEffectEvent(() => {
    confirm.key(undefined)
    if (!looper) {
      say(noLoopText())
    } else if (looper.hasLoop || looper.running) {
      clearNow(looper)
    } else {
      say('There is no loop to clear')
    }
  })
  // The track button held on a controller.
  const copyToNext = useEffectEvent(() => {
    confirm.key(undefined)
    if (looper) {
      copyLoop(looper)
    } else {
      say(noLoopText())
    }
  })
  // Loop held on a controller.
  const doubleHeld = useEffectEvent(() => {
    confirm.key(undefined)
    doubleLoop('Undo')
  })
  // Quantise held on a controller.
  const nextGrid = useEffectEvent(() => {
    confirm.key(undefined)
    say(looper ? holdQuantize(looper, onQuantizeChange) : noLoopText())
  })
  const stopLoop = useEffectEvent(() => {
    if (looper?.running) {
      looper.stopKeepingTake()
    }
  })
  useEffect(
    () =>
      followJam({
        app: SYNC_APP,
        input: midiInput,
        link: sync?.jam,
        button(button) {
          pressButton(button)
        },
        playing: () => looper?.running === true,
        held: {
          undo() {
            clearLoop()
          },
          nextTrack() {
            copyToNext()
          },
          quantize() {
            nextGrid()
          },
          // While a take is recorded, Loop ends it as it goes down.
          get loop() {
            return looper?.recordingNow
              ? undefined
              : () => {
                  doubleHeld()
                }
          },
        },
        stop() {
          stopLoop()
        },
        changed({ active, app }) {
          setPlayingOn(active ? undefined : app)
        },
        level(text) {
          say(text)
        },
        key(text) {
          setScale(playKey.scale)
          say(text)
        },
        levelKnobs: true,
        sounding: () =>
          liveRef.current.muted
            ? []
            : [...liveRef.current.sounding, ...(looper?.soundingNotes() ?? [])],
      }),
    [midiInput, sync, say, looper]
  )

  useControllerShow(midiInput, { looper, muted, sound, sampled })

  // Let go of every key, a MIDI keyboard's too, which the tracker doesn't
  // know.
  const releaseKeys = () => {
    tracker.releaseAll()
    liveRef.current.down.clear()
    setDown(new Map())
  }

  // Esc lets go of every note, and puts away the messages on the line.
  const silence = () => {
    board.dismiss()
    releaseKeys()
    changeSustain(false)
    output.bend?.(0)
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
        releaseKeys()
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

    if (numberKey(press)) {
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

  // Ctrl+E edits the loop's notes, or stops, and while it does Ctrl+Y brings
  // back an edit. Returns whether the key was one of them.
  const editingControl = (
    character: string,
    key: Key,
    action: ReturnType<typeof actionFor>
  ): boolean => {
    if (key.eventType === 'release' || samplePicker.isOpen()) {
      return false
    }

    if (action === 'bringBack') {
      return editWith('y')
    }

    if (!key.ctrl || character.toLowerCase() !== EDIT_KEY) {
      return false
    }

    if (key.eventType !== 'repeat') {
      editNotes()
    }

    return true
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
      } else if (
        !offerKey(character, characterKey) &&
        !editKey(character, characterKey) &&
        !editingControl(character, characterKey, action)
      ) {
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
          scale={scale}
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
            midi: midiDevices,
            playingOn,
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
          editor={editor}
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
            editing,
            width: width - 2,
          })}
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

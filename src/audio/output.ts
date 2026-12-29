import { spawn, type ChildProcess } from 'node:child_process'
import { clearImmediate, setImmediate } from 'node:timers'
import { clickSounds } from '@gfargo/tsoundkit/click'
import type { FxSend, FxSendOptions } from '@gfargo/tsoundkit/fx-link'
import type { SampledInstrument } from '@gfargo/tsoundkit/instrument'
import type { SoundState } from '@gfargo/tsoundkit/header'
import {
  openOutput as openAppOutput,
  type AppOutput,
} from '@gfargo/tsoundkit/output'
import type { FilePlayer } from '@gfargo/tsoundkit/players'
import {
  type AudioStream,
  realClock,
  type Clock,
  type LaunchPlayer,
  type Renderer,
  type Timers,
} from '@gfargo/tsoundkit/stream'
import { resample } from '@gfargo/tsoundkit/wav'
import type { ScheduledNote } from '@gfargo/tsoundkit/looper'
import type { LoopEngine } from '../looper.js'
import { PLAIN_VELOCITY } from '../notes.js'
import { CHANNELS, Mixer } from './mixer.js'
import type { SampleLibrary } from './samples.js'
import {
  SOUND_RELEASES,
  synthNote,
  type SoundName,
  type SoundNote,
} from './sounds.js'
import {
  playedSound,
  setKey,
  soundKey,
  type NoteSound,
  type PlayedSound,
} from './note-sound.js'
import type { SampleMode } from './sample-sets.js'
// Types only: the web demo loads this module, and the threads are Node's.
import type { NoteMaker, NoteToMake } from './note-maker.js'
import { DEFAULT_SAMPLE_RATE } from './rate.js'
import { recipeOf, sampledNote } from './sampled-notes.js'

export {
  DEFAULT_SAMPLE_RATE,
  isSampleRate,
  // Kept for code that mixes tPiano's notes itself, such as the web demo.
  // eslint-disable-next-line @typescript-eslint/no-deprecated
  SAMPLE_RATE,
  SAMPLE_RATES,
  type SampleRate,
} from './rate.js'

/**
How long a note takes to die away after its key comes up, in seconds. Long
enough to sound like a damper settling and never click; short enough that
fast playing stays clear.
*/
export const RELEASE_FADE = SOUND_RELEASES.piano

/**
How quickly a ringing note makes way when its key is struck again.
*/
export const RESTRIKE_FADE = 0.03

/**
A note's level from how hard it was struck (MIDI velocity): an accent plays
at full level, a plain key at two thirds of it.
*/
export const noteGain = (velocity: number): number =>
  Math.min(1, Math.max(0, velocity / 120))

const CLICK_GAIN = 0.5

/**
How quickly the loop's notes die away when it stops or a layer is undone.
*/
const LOOP_STOP_FADE = 0.03

/**
Mixer groups for the loop's notes and clicks start with this, which keeps
them apart from the keys being played.
*/
const LOOP_GROUP = 'loop '

/**
The mixer group of a loop note: one per sound and pitch, so a piano C4 and
an organ C4 in the loop both play. A note with no sound of its own plays on
the keys' sound, in a group of its own.
*/
const loopGroup = (midi: number, sound: NoteSound | undefined): string =>
  `${LOOP_GROUP}${sound ? soundKey(sound) : 'keys'} ${midi}`

/**
A note to get ready ahead: a key on the keys' sound, or a loop note on its
own.
*/
export type NoteToPrepare = number | { midi: number; sound?: NoteSound }

/**
The mixer group of a sample set heard in the picker: one at a time.
*/
const PREVIEW_GROUP = 'preview'

/**
How quickly a preview fades when another takes its place or it's stopped.
*/
const PREVIEW_STOP_FADE = 0.03

/**
Low notes sit a little to the left and high notes a little to the right, as
they do from the piano stool.
*/
export const panFor = (midi: number): number =>
  Math.max(-0.35, Math.min(0.35, ((midi - 64) / 44) * 0.35))

export type NoteSamples = Pick<SampleLibrary, 'file' | 'sound'>

/**
A note of `sound` at `sampleRate`: the piano's from its samples, a sample
set's from `sampled` (repeating its loop while held, where a slice has one),
the others rendered. Undefined for a key the sound has
nothing for, which plays nothing; `sampled` with no set plays nothing at
all. Playing and exporting both take their notes from here, so a WAV sounds
as the loop does.
*/
export const soundNote = (
  sound: SoundName,
  midi: number,
  sampleRate: number,
  {
    samples,
    sampled,
  }: { samples: Pick<NoteSamples, 'sound'>; sampled?: SampledInstrument }
): SoundNote | undefined => {
  if (sound === 'piano') {
    const piano = samples.sound(midi, sampleRate)
    return piano ? { samples: piano } : undefined
  }

  if (sound === 'sampled') {
    // A slice with a loop repeats it while the key is held. The note may
    // have been made on a note thread already.
    const held = sampled && sampledNote(sampled, midi)
    if (!sampled || !held) {
      return undefined
    }

    // A set is loaded at the mixer's rate; one at another rate is converted.
    if (sampled.sampleRate === sampleRate) {
      return held.loopFrom === undefined
        ? { samples: held.sound }
        : { samples: held.sound, loopFrom: held.loopFrom }
    }

    const converted = resample(held.sound, sampled.sampleRate, sampleRate)
    return held.loopFrom === undefined
      ? { samples: converted }
      : {
          samples: converted,
          loopFrom: Math.round(
            (held.loopFrom * sampleRate) / sampled.sampleRate
          ),
        }
  }

  return synthNote(sound, midi, sampleRate)
}

export type OutputEvents = {
  /**
  A note has died away, by itself or after its release.
  */
  noteEnd?: (midi: number) => void
  /**
  The output stopped working after it started.
  */
  problem?: (message: string) => void
  /**
  Something worth a line on screen that isn't a problem, such as sound moving
  to another player.
  */
  notice?: (message: string) => void
}

/**
Holds the one listener an output reports to.
*/
class Listener {
  events: OutputEvents = {}

  listen(events: OutputEvents): () => void {
    this.events = events
    return () => {
      if (this.events === events) {
        this.events = {}
      }
    }
  }
}

/**
Where notes go.
*/
export type NoteOutput = {
  readonly kind: 'stream' | 'file' | 'silent'
  readonly name: string
  /**
  The rate the output mixes at, for outputs that mix: sample sets heard in
  the picker are loaded at it.
  */
  readonly sampleRate?: number
  /**
  How the sound stands, for the header's sound part.
  */
  readonly soundState?: SoundState
  /**
  Whether `noteOff` can stop a note. A file player can only let it ring out.
  */
  readonly canDamp: boolean
  /**
  Report note ends and problems to `events`. Returns a function that stops
  reporting.
  */
  listen(events: OutputEvents): () => void
  /**
  Strike `midi` as hard as `velocity` (MIDI, 1-127). Outputs that play
  sample files as they are play every note at one level.
  */
  noteOn(midi: number, velocity?: number): void
  noteOff(midi: number): void
  /**
  Bend the notes the keys play, in semitones, for outputs that mix. The loop
  stays on pitch.
  */
  bend?(semitones: number): void
  stopAll(): void
  close(): void
  /**
  Play notes from now on with another sound. Outputs that play the piano's
  sample files as they are don't have it: they have only the piano.
  */
  setSound?(sound: SoundName): void
  /**
  The sample set the `sampled` sound plays, or none. Outputs with `setSound`
  have it too.
  */
  setSampled?(instrument: SampledInstrument | undefined): void
  /**
  Keep the sample set `set`, played in `mode`, for loop notes that were
  played on it, whichever sound the keys play now. Outputs with `setSound`
  have it too.
  */
  addSampleSet?(
    set: string,
    mode: SampleMode,
    instrument: SampledInstrument
  ): void
  /**
  Play `sound` (mono, at the output's rate) once, as a set heard in the
  picker, in place of the one heard before; with none, stop that one.
  Outputs with `setSound` have it too.
  */
  preview?(sound: Float32Array | undefined): void
  /**
  Get notes ready before they are played: keys on the sound being played,
  and loop notes on their own.
  */
  prepare?(notes: readonly NoteToPrepare[]): void
  /**
  Where a looper can schedule notes, for outputs that keep exact time.
  */
  readonly loopEngine?: LoopEngine
  /**
  When the loop engine's frames are heard, for playing in time with other
  apps.
  */
  readonly frameClock?: FrameClock
  /**
  What the latency check plays clicks through, for outputs that keep exact
  time.
  */
  readonly calibrationEngine?: CalibrationEngine
  /**
  Stop (`true`) or go on (`false`) sending to tFx, for outputs that send.
  Sound is still played while it is held.
  */
  holdFx?(held: boolean): void
  /**
  The send to tFx, for outputs that send: what tFx says of tPiano's strip
  while it's linked, for the header.
  */
  readonly fxSend?: FxSend
}

/**
The send to tFx the mixer is rendered through, which can be held: while it
is, the mixer's audio goes out as it is and tFx gets nothing, as during the
latency check, whose clicks aren't music.
*/
export class FxGate implements Renderer {
  heldNow = false

  constructor(
    readonly mixer: Mixer,
    readonly send: FxSend
  ) {}

  get frame(): number {
    return this.send.frame
  }

  get latency(): number | undefined {
    return this.send.latency
  }

  /**
  The output frame being heard now, from the stream.
  */
  get heardFrame(): (() => number) | undefined {
    return this.send.heardFrame
  }

  set heardFrame(callback: (() => number) | undefined) {
    this.send.heardFrame = callback
  }

  hold(held: boolean): void {
    this.heldNow = held
  }

  render(frames: number): Float32Array {
    return this.heldNow ? this.mixer.render(frames) : this.send.render(frames)
  }

  close(): void {
    this.send.close()
  }
}

/**
What the latency check needs from the sound output: its clock, and a click
at a time on it.
*/
export type CalibrationEngine = {
  /**
  Seconds on the output's clock: the sound due now.
  */
  now(): number
  clickAt(time: number, accent: boolean): void
  /**
  Stop the clicks still to come, when the check ends early.
  */
  cancel(): void
  /**
  Seconds the sound spends inside tPiano before the player gets it. Taken
  off the measured gap, which leaves the player's own delay.
  */
  readonly delay: number
}

/**
Seconds of audio kept rendered ahead of the clock. Every note waits this
long, plus the player's own buffer, before it is heard.
*/
export const LEAD = 0.03

export type StreamOutputOptions = {
  samples: NoteSamples
  /**
  The mixer the stream renders. Notes and the loop are added to it.
  */
  mixer: Mixer
  /**
  Times the mixer and sends it to a player, which may change while it plays.
  */
  stream: AudioStream
  /**
  The clock the stream runs on. Default: tSoundKit's real clock, the one the
  beat grid of --sync uses.
  */
  clock?: Clock
  /**
  How long every sound's notes take to die away after their key comes up,
  in seconds. Default: each sound's own.
  */
  release?: number
  /**
  The send to tFx the mixer is rendered through, if any. The output tells it
  which frame is being heard, and closes it with the stream.
  */
  fx?: FxGate
  /**
  Whether the stream has no player: the output is `silent`, as `--output
  none` is, yet notes are still mixed so they can go to tFx.
  */
  silent?: boolean
  /**
  The output tSoundKit opened, which says how the sound stands.
  */
  opened?: AppOutput
  /**
  Makes the piano's and the synths' notes on worker threads, so `prepare`
  has them ready sooner and the main thread stays free. Without it, they
  are made here, one per turn of the event loop.
  */
  notes?: NoteMaker
}

/**
Converts between the mixer's frames and when they are heard, in seconds on
the clock the beat grid of --sync runs on.
*/
export type FrameClock = {
  heardAt(frame: number): number
  frameHeardAt(time: number): number
}

/**
Mixes every note in-process and streams the result to one long-running
player, the way tDrums and tBand do. A key press only adds a voice to the
mixer, so the note is heard as soon as the next few milliseconds of audio
reach the player, and a release fades the note out instead of cutting it.
Timing, the player and moving to another player are the stream's.
*/
export class StreamOutput implements NoteOutput, LoopEngine, FrameClock {
  readonly kind: 'stream' | 'silent'
  readonly canDamp = true
  readonly scheduleNoteForm = 'object'
  readonly mixer: Mixer
  readonly stream: AudioStream
  private readonly listener = new Listener()
  private readonly samples: NoteSamples
  private readonly clicks: { high: Float32Array; low: Float32Array }
  private readonly clock: Clock
  private readonly release: number | undefined
  private readonly fx: FxGate | undefined
  private readonly opened: AppOutput | undefined
  private readonly notes: NoteMaker | undefined
  /**
  Whether every player has stopped and sound is off for good.
  */
  private soundStopped = false
  /**
  What notes are played with.
  */
  private sound: SoundName = 'piano'
  /**
  What the `sampled` sound plays.
  */
  private sampled: SampledInstrument | undefined
  /**
  Every sample set loop notes play, by `setKey`, kept loaded for as long as
  the loop might play them.
  */
  private readonly sets = new Map<string, SampledInstrument>()
  private preparing: ReturnType<typeof setImmediate> | undefined

  constructor(options: StreamOutputOptions) {
    this.samples = options.samples
    this.mixer = options.mixer
    this.stream = options.stream
    this.clock = options.clock ?? realClock
    this.release = options.release
    this.kind = options.silent ? 'silent' : 'stream'
    this.fx = options.fx
    this.opened = options.opened
    this.notes = options.notes
    if (this.fx) {
      this.fx.heardFrame = () => this.stream.heardFrame()
    }

    this.mixer.onGroupEnd = (group) => {
      if (group !== PREVIEW_GROUP && !group.startsWith(LOOP_GROUP)) {
        this.listener.events.noteEnd?.(Number(group))
      }
    }

    this.clicks = clickSounds(this.sampleRate)
  }

  /**
  The player sound goes to. It changes when sound moves to another player.
  */
  get name(): string {
    return this.soundStopped ? 'stopped' : this.stream.name
  }

  /**
  How the sound stands, for the header: `failed` once every player stopped.
  */
  get soundState(): SoundState {
    return (
      this.opened?.sound ??
      (this.kind === 'silent' ? { off: true } : { player: this.name })
    )
  }

  get sampleRate(): number {
    return this.mixer.sampleRate
  }

  get loopEngine(): LoopEngine {
    return this
  }

  get frameClock(): FrameClock {
    return this
  }

  /**
  The next frame to be mixed.
  */
  get frame(): number {
    return this.mixer.frame
  }

  get onBlock(): ((from: number, to: number) => void) | undefined {
    return this.stream.onBlock
  }

  set onBlock(callback: ((from: number, to: number) => void) | undefined) {
    this.stream.onBlock = callback
  }

  get isClosed(): boolean {
    return this.stream.isClosed
  }

  /**
  When `frame` is heard, in seconds on the clock: the stream plays frame f
  at f / rate on its own clock, whose start moves to follow the player, and
  it is heard after the limiter and the player's own delay.
  */
  heardAt(frame: number): number {
    return this.clockStart + frame / this.sampleRate + this.heardDelay
  }

  /**
  The frame heard at `time` on the clock, with its fraction.
  */
  frameHeardAt(time: number): number {
    return (time - this.clockStart - this.heardDelay) * this.sampleRate
  }

  /**
  The clock and click the latency check uses.
  */
  get fxSend(): FxSend | undefined {
    return this.fx?.send
  }

  get calibrationEngine(): CalibrationEngine {
    return {
      now: () => this.stream.now(),
      clickAt: (time, accent) => {
        this.scheduleClick(Math.round(time * this.sampleRate), accent)
      },
      cancel: () => {
        this.silenceLoop()
      },
      delay: this.stream.renderDelay / this.sampleRate,
    }
  }

  /**
  Stop or go on sending to tFx, as the latency check does while it clicks.
  */
  holdFx(held: boolean): void {
    this.fx?.hold(held)
  }

  /**
  The frame being heard now, for placing what the player played along to.
  */
  heardFrame(): number {
    return this.stream.heardFrame()
  }

  /**
  How long a note takes to die away after its key comes up: the release
  setting, or the sound's own.
  */
  private get releaseSeconds(): number {
    return this.releaseOf(this.sound)
  }

  private releaseOf(sound: SoundName): number {
    return this.release ?? SOUND_RELEASES[sound]
  }

  /**
  Play notes from now on with `sound`. Notes already sounding keep theirs.
  */
  setSound(sound: SoundName): void {
    this.sound = sound
    // The first note of a sound also warms up the code that makes it, which
    // takes a few times as long as the notes after it: do that now, not on
    // the next key press.
    this.noteFor(60)
  }

  /**
  Play `instrument` for the `sampled` sound, from the next note on. Without
  one, `sampled` plays nothing.
  */
  setSampled(instrument: SampledInstrument | undefined): void {
    this.sampled = instrument
  }

  addSampleSet(
    set: string,
    mode: SampleMode,
    instrument: SampledInstrument
  ): void {
    this.sets.set(setKey(set, mode), instrument)
  }

  /**
  Play `sound` once now, fading out the preview still sounding; with none,
  only fade that one out.
  */
  preview(sound: Float32Array | undefined): void {
    this.mixer.stopGroups((group) => group === PREVIEW_GROUP, PREVIEW_STOP_FADE)
    if (sound) {
      this.mixer.play(sound, this.stream.playFrame(), { group: PREVIEW_GROUP })
    }
  }

  /**
  A note is made the first time it is played, which at 44.1 kHz takes about
  10 ms, longer than the lead for a chord. Make these ahead instead, in the
  order given: the piano's, the synths' and a pitched sample set's on the
  note maker's threads, if there is one, several at once; the rest here,
  one per turn of the event loop so keys pressed meanwhile aren't held up.
  A new call replaces the notes still waiting.
  */
  prepare(notes: readonly NoteToPrepare[]): void {
    this.stopPreparing()
    const waiting: NoteToPrepare[] = []
    const onThreads: NoteToMake[] = []
    for (const note of notes) {
      const midi = typeof note === 'number' ? note : note.midi
      const played = this.playedFor(
        typeof note === 'number' ? undefined : note.sound
      )
      if (!this.notes) {
        waiting.push(note)
      } else if (played.name !== 'sampled') {
        onThreads.push({ sound: played.name, midi })
      } else if (played.sampled && recipeOf(played.sampled)) {
        onThreads.push({ sound: 'sampled', midi, instrument: played.sampled })
      } else {
        waiting.push(note)
      }
    }

    this.notes?.make(onThreads)
    const next = () => {
      const note = waiting.shift()
      if (note === undefined) {
        this.preparing = undefined
        return
      }

      if (typeof note === 'number') {
        this.noteFor(note)
      } else {
        this.noteFor(note.midi, note.sound)
      }

      this.preparing = setImmediate(next)
    }

    this.preparing = setImmediate(next)
  }

  // As tSoundKit's loop engine has it, in its object form.
  scheduleNote({
    midi,
    on,
    off,
    velocity,
    sound,
  }: ScheduledNote<NoteSound>): void {
    const played = this.playedFor(sound)
    const note = this.soundOf(played, midi)
    if (!note) {
      return
    }

    const voice = this.mixer.play(note.samples, on, {
      group: loopGroup(midi, sound),
      gain: noteGain(velocity),
      pan: panFor(midi),
      replaceFade: RESTRIKE_FADE,
      loopFrom: note.loopFrom,
    })
    if (voice) {
      this.mixer.releaseVoice(voice, off, this.releaseOf(played.name))
    }
  }

  scheduleClick(frame: number, accent: boolean): void {
    this.mixer.play(accent ? this.clicks.high : this.clicks.low, frame, {
      group: `${LOOP_GROUP}click`,
      gain: CLICK_GAIN,
    })
  }

  silenceLoop(): void {
    this.mixer.stopGroups(
      (group) => group.startsWith(LOOP_GROUP),
      LOOP_STOP_FADE
    )
  }

  silenceLoopNote(midi: number, sound?: NoteSound): void {
    const group = loopGroup(midi, sound)
    this.mixer.stopGroups((name) => name === group, LOOP_STOP_FADE)
  }

  listen(events: OutputEvents): () => void {
    return this.listener.listen(events)
  }

  /**
  A key played now sounds one lead after the clock, wherever it falls
  between renders, so a steady rhythm comes out steady.
  */
  noteOn(midi: number, velocity = PLAIN_VELOCITY): void {
    const note = this.noteFor(midi)
    if (!note) {
      return
    }

    this.mixer.play(note.samples, this.stream.playFrame(), {
      group: String(midi),
      gain: noteGain(velocity),
      pan: panFor(midi),
      replaceFade: RESTRIKE_FADE,
      loopFrom: note.loopFrom,
      bends: true,
    })
  }

  bend(semitones: number): void {
    this.mixer.bend = semitones
  }

  noteOff(midi: number): void {
    this.mixer.release(
      String(midi),
      this.stream.playFrame(),
      this.releaseSeconds
    )
  }

  stopAll(): void {
    this.mixer.stopAll()
  }

  notify(message: string): void {
    this.listener.events.notice?.(message)
  }

  reportProblem(message: string): void {
    this.listener.events.problem?.(message)
  }

  /**
  Sound moved to the player `name`, or stopped for good when there is none.
  */
  playerChanged(name: string | undefined, message: string): void {
    if (name === undefined) {
      this.soundStopped = true
      this.reportProblem(message)
    } else {
      this.notify(message)
    }
  }

  /**
  Stop streaming. Ringing notes fade out over a few milliseconds and the
  player plays what it holds, so quitting doesn't click.
  */
  close(): void {
    this.stopPreparing()
    this.stream.close()
    this.fx?.close()
  }

  private stopPreparing(): void {
    clearImmediate(this.preparing)
    this.preparing = undefined
  }

  /**
  A note of the sound being played: the piano's from its samples, a sample
  set's from its slices, the others rendered. Undefined for a key the sound
  has nothing for, which plays nothing.
  */
  private noteFor(midi: number, sound?: NoteSound): SoundNote | undefined {
    return this.soundOf(this.playedFor(sound), midi)
  }

  /**
  What a note on `sound` plays: its own sound, or the keys' for none. A
  sample set that isn't kept plays on the piano.
  */
  private playedFor(sound: NoteSound | undefined): PlayedSound {
    return playedSound(
      sound,
      { name: this.sound, sampled: this.sampled },
      (set, mode) => this.sets.get(setKey(set, mode))
    )
  }

  private soundOf(played: PlayedSound, midi: number): SoundNote | undefined {
    return soundNote(played.name, midi, this.sampleRate, {
      samples: this.samples,
      sampled: played.sampled,
    })
  }

  /**
  Where the stream's clock is at its frame 0, read fresh each time because
  the stream moves it to follow the player.
  */
  private get clockStart(): number {
    return this.clock() - this.stream.now()
  }

  /**
  Seconds from a frame being due to it being heard: the stream's latency
  less the lead it renders ahead by, which a scheduled frame doesn't wait.
  */
  private get heardDelay(): number {
    return this.stream.latency - LEAD
  }
}

export type FileOutputOptions = {
  maxProcesses?: number
  spawnProcess?: typeof spawn
}

/**
The fallback when no stream player is installed: each note starts a player
process on its WAV file. Starting a process takes a while, so notes come in
late, and killing one mid-note clicks, so released notes ring out instead.
*/
export class FileOutput implements NoteOutput {
  readonly kind = 'file'
  readonly canDamp = false
  readonly name: string
  /**
  A player that plays a file for each note starts them late.
  */
  get soundState(): SoundState {
    return { player: this.name, looseTiming: true }
  }

  private readonly listener = new Listener()
  private readonly running = new Set<{ midi: number; child: ChildProcess }>()
  private readonly maxProcesses: number
  private readonly spawnProcess: typeof spawn

  constructor(
    private readonly player: FilePlayer,
    private readonly samples: NoteSamples,
    options: FileOutputOptions = {}
  ) {
    this.name = player.name
    this.maxProcesses = options.maxProcesses ?? 16
    this.spawnProcess = options.spawnProcess ?? spawn
  }

  listen(events: OutputEvents): () => void {
    return this.listener.listen(events)
  }

  noteOn(midi: number): void {
    if (this.running.size >= this.maxProcesses) {
      // The oldest note has faded the most, so cutting it is least audible.
      const oldest = this.running.values().next().value
      if (oldest) {
        this.kill(oldest)
      }
    }

    let child: ChildProcess
    try {
      child = this.spawnProcess(
        this.player.command,
        this.player.args(this.samples.file(midi)),
        { stdio: 'ignore', windowsHide: true }
      )
    } catch (error) {
      this.listener.events.problem?.(
        `Could not start ${this.player.name}: ${String(error)}`
      )
      return
    }

    const entry = { midi, child }
    this.running.add(entry)
    child.once('error', (error) => {
      this.listener.events.problem?.(
        `Could not start ${this.player.name}: ${error.message}`
      )
      // A player that never started has no exit to wait for.
      this.finished(entry)
    })
    child.once('exit', () => {
      this.finished(entry)
    })
  }

  noteOff(_midi: number): void {
    // Killing the player would cut the note off with a click; let it ring.
  }

  stopAll(): void {
    for (const entry of this.running) {
      this.kill(entry)
    }
  }

  close(): void {
    this.stopAll()
  }

  private kill(entry: { midi: number; child: ChildProcess }): void {
    entry.child.kill()
    this.finished(entry)
  }

  private finished(entry: { midi: number; child: ChildProcess }): void {
    if (!this.running.delete(entry)) {
      return
    }

    if ([...this.running].every((other) => other.midi !== entry.midi)) {
      this.listener.events.noteEnd?.(entry.midi)
    }
  }
}

/**
No sound at all.
*/
export class SilentOutput implements NoteOutput {
  readonly kind = 'silent'
  readonly canDamp = true
  /**
  `off` when sound was turned off on purpose, `none` when no player was found.
  */
  readonly name: 'off' | 'none'
  /**
  Why no player plays, when one was asked for or tried and failed.
  */
  readonly reason: string | undefined
  /**
  How the sound stands: off on purpose, no player found, or players tried
  that didn't start.
  */
  readonly soundState: SoundState

  constructor({
    off = false,
    reason,
    failed = false,
  }: { off?: boolean; reason?: string; failed?: boolean } = {}) {
    this.name = off ? 'off' : 'none'
    // No problems is no reason.
    this.reason = reason === '' ? undefined : reason
    this.soundState = off
      ? { off: true }
      : failed
        ? { failed: true }
        : { noPlayer: true }
  }

  listen(_events: OutputEvents): () => void {
    return () => undefined
  }

  noteOn(_midi: number): void {
    // Silent.
  }

  noteOff(_midi: number): void {
    // Silent.
  }

  stopAll(): void {
    // Silent.
  }

  close(): void {
    // Nothing to close.
  }
}

export type OpenOutputOptions = {
  /**
  Makes notes on worker threads for the stream; see `StreamOutputOptions`.
  */
  notes?: NoteMaker
  /**
  The rate to mix at. Default: `DEFAULT_SAMPLE_RATE`.
  */
  sampleRate?: number
  /**
  Which output to use: a player name such as "sox" or "afplay", or "none".
  */
  prefer?: string
  /**
  A custom stream command (raw s16le stereo audio on stdin).
  */
  streamCommand?: string
  /**
  A custom file player command.
  */
  fileCommand?: string
  /**
  How late the stream player plays, in seconds, in place of its usual delay.
  */
  latency?: number
  /**
  How many times longer the stream player's buffer is made, 1 to 4.
  */
  playerBuffer?: number
  /**
  How long notes take to die away after their key comes up, in seconds, in
  place of each sound's own.
  */
  release?: number
  /**
  Send the sound to tFx while it's running. Default: off, so tests and
  anything else that opens an output stay quiet on the socket.
  */
  fx?: boolean
  platform?: NodeJS.Platform
  /**
  For tests: how players are found, how stream players are started, how
  long one must run to count as started, and the clock they are timed on.
  */
  available?: (player: { name: string; command: string }) => boolean
  launch?: LaunchPlayer
  settleMs?: number
  clock?: Clock
  timers?: Timers
  fxSink?: FxSendOptions['sink']
}

export type OpenedOutput = {
  output: NoteOutput
  /**
  Why better outputs were skipped, if any were tried and failed.
  */
  problems: string[]
}

/**
Find the best way to make sound on this machine: a stream player if one is
installed and starts, then a file player, then silence.
*/
export const openOutput = async (
  samples: NoteSamples,
  options: OpenOutputOptions = {}
): Promise<OpenedOutput> => {
  // One output for the whole session: if its player quits later, the sound
  // moves to another without the notes or the loop losing time.
  const sampleRate = options.sampleRate ?? DEFAULT_SAMPLE_RATE
  const mixer = new Mixer(sampleRate)
  // The live stream is the only place the sound goes to tFx: the mixer is
  // rendered through the send, which returns its audio untouched. Export, the
  // file player and silence never send.
  let gate: FxGate | undefined
  const opened = await openAppOutput<FileOutput>(mixer, {
    appName: 'tPiano',
    sampleRate,
    channels: CHANNELS,
    lead: LEAD,
    prefer: options.prefer,
    stream: options.streamCommand,
    latency: options.latency,
    playerBuffer: options.playerBuffer,
    platform: options.platform,
    available: options.available,
    launch: options.launch,
    settleMs: options.settleMs,
    clock: options.clock,
    timers: options.timers,
    fx: options.fx === true && {
      app: 'tpiano',
      sink: options.fxSink,
      wrap(send) {
        gate = new FxGate(mixer, send)
        return gate
      },
    },
    files: {
      command: options.fileCommand,
      open: (player) => new FileOutput(player, samples),
    },
  })
  const { problems } = opened
  if (opened.kind === 'file') {
    return { output: opened.output, problems }
  }

  const app = opened.output
  // Sound is off, but tFx can still hear the keys. Without tFx, or with no
  // player found, there is nothing to mix.
  if (app.kind === 'silent' && (gate === undefined || !app.off)) {
    app.close()
    return {
      output: new SilentOutput(
        app.off
          ? { off: true }
          : { reason: problems.join('; '), failed: app.sound.failed }
      ),
      problems,
    }
  }

  const output = new StreamOutput({
    samples,
    mixer,
    stream: app.stream,
    clock: options.clock,
    release: options.release,
    fx: gate,
    silent: app.kind === 'silent',
    opened: app,
    notes: options.notes,
  })
  app.onChange = (name, message) => {
    output.playerChanged(name, message)
  }

  return { output, problems }
}

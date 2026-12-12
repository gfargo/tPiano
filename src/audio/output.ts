import { Buffer } from 'node:buffer'
import { spawn, type ChildProcess } from 'node:child_process'
import process from 'node:process'
import type { LoopEngine } from '../looper.js'
import { clickSound } from './click.js'
import { CHANNELS, Mixer } from './mixer.js'
import {
  filePlayers,
  isOnPath,
  parseFilePlayer,
  parseStreamPlayer,
  streamPlayers,
  type FilePlayer,
  type PlayerProgress,
  type StreamPlayer,
} from './players.js'
import type { SampleLibrary } from './samples.js'
import { toInt16 } from './wav.js'

/**
The rate tPiano mixes at, which is the rate its piano samples are stored at.
Stream players convert it to whatever the sound card wants.
*/
export const SAMPLE_RATE = 22_050

/**
How long a note takes to die away after its key comes up, in seconds. Long
enough to sound like a damper settling and never click; short enough that
fast playing stays clear.
*/
export const RELEASE_FADE = 0.15

/**
How quickly a ringing note makes way when its key is struck again.
*/
export const RESTRIKE_FADE = 0.03

/**
How far a player may run ahead of the clock (short of audio) before the
clock jumps forward to match. Reports come every few hundredths of a
second, so this keeps small jitter from moving the clock.
*/
const PLAYER_SYNC_TOLERANCE = 0.02

/**
How much audio may wait in front of a player beyond the lead before the
clock pulls back to drain it.
*/
const PLAYER_BACKLOG_TOLERANCE = 0.06

/**
How much audio, besides the lead, tPiano keeps waiting for a player past
what it says it has read. With less, SoX's sound broke up on a test device.
*/
export const READ_HEADROOM = 0.06

/**
How far ahead of the second a player is playing tPiano writes, when the
player reports that rather than how much it has read: enough for its sound
device and the next chunk it decodes, so it never runs dry.
*/
export const PLAY_HEADROOM = 0.12

const NOTE_GAIN = 0.8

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
Low notes sit a little to the left and high notes a little to the right, as
they do from the piano stool.
*/
export const panFor = (midi: number): number =>
  Math.max(-0.35, Math.min(0.35, ((midi - 64) / 44) * 0.35))

export type Clock = () => number

export type Timers = {
  repeat: (callback: () => void, ms: number) => unknown
  clearRepeat: (handle: unknown) => void
}

export const realClock: Clock = () => performance.now() / 1000

export const realTimers: Timers = {
  repeat: (callback, ms) => setInterval(callback, ms),
  clearRepeat(handle) {
    clearInterval(handle as NodeJS.Timeout)
  },
}

export type NoteSamples = Pick<SampleLibrary, 'file' | 'sound'>

export type OutputEvents = {
  /**
  A note has died away, by itself or after its release.
  */
  noteEnd?: (midi: number) => void
  /**
  The output stopped working after it started.
  */
  problem?: (message: string) => void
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
  Whether `noteOff` can stop a note. A file player can only let it ring out.
  */
  readonly canDamp: boolean
  /**
  Report note ends and problems to `events`. Returns a function that stops
  reporting.
  */
  listen(events: OutputEvents): () => void
  noteOn(midi: number): void
  noteOff(midi: number): void
  stopAll(): void
  close(): void
  /**
  Where a looper can schedule notes, for outputs that keep exact time.
  */
  readonly loopEngine?: LoopEngine
}

/**
Something that takes raw 16-bit audio: normally a player's standard input.
*/
export type Sink = {
  write(chunk: Uint8Array): boolean
  onDrain(callback: () => void): void
  close(): void
}

export type StreamOutputOptions = {
  name: string
  sink: Sink
  samples: NoteSamples
  /**
  Seconds of audio to keep rendered ahead of the clock. Every note waits this
  long, plus the player's own buffer, before it is heard.
  */
  lead?: number
  clock?: Clock
  timers?: Timers
  sampleRate?: number
}

/**
Mixes every note in-process and streams the result to one long-running
player, the way tDrums and tBand do. A key press only adds a voice to the
mixer, so the note is heard as soon as the next few milliseconds of audio
reach the player, and a release fades the note out instead of cutting it.
*/
export class StreamOutput implements NoteOutput, LoopEngine {
  readonly kind = 'stream'
  readonly canDamp = true
  readonly name: string
  readonly mixer: Mixer
  readonly sampleRate: number
  onBlock: ((from: number, to: number) => void) | undefined
  private readonly listener = new Listener()
  private readonly sink: Sink
  private readonly samples: NoteSamples
  private readonly lead: number
  private readonly clock: Clock
  private readonly timers: Timers
  private readonly clicks: { high: Float32Array; low: Float32Array }
  private startedAt: number
  private blocked = false
  private readonly interval: unknown

  constructor(options: StreamOutputOptions) {
    this.name = options.name
    this.sink = options.sink
    this.samples = options.samples
    this.lead = options.lead ?? 0.03
    this.clock = options.clock ?? realClock
    this.timers = options.timers ?? realTimers
    this.sampleRate = options.sampleRate ?? SAMPLE_RATE
    this.mixer = new Mixer(this.sampleRate)
    this.mixer.onGroupEnd = (group) => {
      if (!group.startsWith(LOOP_GROUP)) {
        this.listener.events.noteEnd?.(Number(group))
      }
    }

    this.clicks = {
      high: clickSound(this.sampleRate, true),
      low: clickSound(this.sampleRate, false),
    }

    this.startedAt = this.clock()
    this.sink.onDrain(() => {
      this.blocked = false
      // The player fell behind: line the clock back up with what it has.
      this.realign()
    })
    this.pump()
    this.interval = this.timers.repeat(() => {
      this.pump()
    }, 5)
  }

  now(): number {
    return this.clock() - this.startedAt
  }

  get loopEngine(): LoopEngine {
    return this
  }

  /**
  The next frame to be mixed: where a note played now starts.
  */
  get frame(): number {
    return this.mixer.frame
  }

  scheduleNote(midi: number, on: number, off: number): void {
    const sound = this.samples.sound(midi, this.sampleRate)
    if (!sound) {
      return
    }

    const voice = this.mixer.play(sound, on, {
      group: LOOP_GROUP + String(midi),
      gain: NOTE_GAIN,
      pan: panFor(midi),
      replaceFade: RESTRIKE_FADE,
    })
    if (voice) {
      this.mixer.releaseVoice(voice, off, RELEASE_FADE)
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

  listen(events: OutputEvents): () => void {
    return this.listener.listen(events)
  }

  reportProblem(message: string): void {
    this.listener.events.problem?.(message)
  }

  noteOn(midi: number): void {
    const sound = this.samples.sound(midi, this.sampleRate)
    if (!sound) {
      return
    }

    this.mixer.play(sound, this.now() * this.sampleRate, {
      group: String(midi),
      gain: NOTE_GAIN,
      pan: panFor(midi),
      replaceFade: RESTRIKE_FADE,
    })
  }

  noteOff(midi: number): void {
    this.mixer.release(String(midi), this.now() * this.sampleRate, RELEASE_FADE)
  }

  stopAll(): void {
    this.mixer.stopAll()
  }

  close(): void {
    this.timers.clearRepeat(this.interval)
    this.sink.close()
  }

  /**
  Line the clock up with how much audio the player has read so far. The
  clock otherwise runs on wall time alone, so audio written before the player
  starts reading, or while it falls behind, waits in the pipe for good and
  every note plays that much late.
  */
  syncToPlayer(progress: PlayerProgress): void {
    const readSeconds =
      'readSeconds' in progress
        ? progress.readSeconds + READ_HEADROOM
        : 'playingSeconds' in progress
          ? progress.playingSeconds + PLAY_HEADROOM
          : (this.mixer.frame - progress.queuedBytes / (CHANNELS * 2)) /
            this.sampleRate
    const drift = readSeconds - this.now()
    // Catch up at once when the player is short of audio, but pull back only
    // from a real pile-up: nudging back on every report starves the player
    // in between and the sound breaks up.
    if (drift > PLAYER_SYNC_TOLERANCE || drift < -PLAYER_BACKLOG_TOLERANCE) {
      this.startedAt = this.clock() - readSeconds
    }
  }

  /**
  Render audio up to `lead` seconds past the clock and hand it to the sink.
  */
  pump(): void {
    if (this.blocked) {
      return
    }

    const wanted = Math.floor((this.now() + this.lead) * this.sampleRate)
    let frames = wanted - this.mixer.frame
    if (frames <= 0) {
      return
    }

    // After a long stall (a suspended process, say), skip ahead instead of
    // dumping a backlog that would play late.
    const maxFrames = Math.round(this.sampleRate * 0.25)
    if (frames > maxFrames) {
      this.realign(0)
      frames = Math.round(this.lead * this.sampleRate)
    }

    this.onBlock?.(this.mixer.frame, this.mixer.frame + frames)
    const audio = this.mixer.render(frames)
    const pcm = Buffer.alloc(audio.length * 2)
    for (const [index, value] of audio.entries()) {
      pcm.writeInt16LE(toInt16(value), index * 2)
    }

    if (!this.sink.write(pcm)) {
      this.blocked = true
    }
  }

  /**
  Move the clock so that the mixer is `ahead` seconds ahead of it.
  */
  private realign(ahead = this.lead): void {
    this.startedAt = this.clock() - this.mixer.frame / this.sampleRate + ahead
  }
}

/**
A sink that writes to a child process's standard input.
*/
export const processSink = (child: ChildProcess): Sink => {
  const stdin = child.stdin!
  stdin.on('error', () => {
    // The player quit; the exit handler reports it.
  })
  return {
    write: (chunk) => !stdin.writable || stdin.write(chunk),
    onDrain(callback) {
      stdin.on('drain', callback)
    },
    close() {
      stdin.end()
      child.kill()
    },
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
  readonly name = 'off'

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

/**
What to install for quick, clean notes, for when only a file player (or
nothing) was found.
*/
export const installHint = (
  platform: NodeJS.Platform = process.platform
): string => {
  if (platform === 'darwin') {
    return 'brew install sox'
  }

  if (platform === 'win32') {
    return 'winget install sox'
  }

  return 'install pulseaudio-utils, alsa-utils or sox'
}

export type OpenOutputOptions = {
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
  platform?: NodeJS.Platform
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
  const problems: string[] = []
  const { prefer, platform } = options
  if (prefer === 'none' || prefer === 'off') {
    return { output: new SilentOutput(), problems }
  }

  const streamCandidates: StreamPlayer[] = []
  const custom =
    options.streamCommand === undefined
      ? undefined
      : parseStreamPlayer(options.streamCommand)
  if (custom) {
    streamCandidates.push(custom)
  } else if (options.fileCommand === undefined) {
    streamCandidates.push(
      ...streamPlayers(platform).filter(
        (player) => prefer === undefined || player.name === prefer
      )
    )
  }

  for (const player of streamCandidates) {
    if (!isOnPath(player.command)) {
      if (player === custom) {
        problems.push(`Couldn't find ${player.command}`)
      }

      continue
    }

    // eslint-disable-next-line no-await-in-loop -- try players one at a time
    const result = await startStreamPlayer(player, samples)
    if (typeof result === 'string') {
      problems.push(result)
      continue
    }

    return { output: result, problems }
  }

  const fileCandidates: FilePlayer[] = []
  const customFile =
    options.fileCommand === undefined
      ? undefined
      : parseFilePlayer(options.fileCommand)
  if (customFile) {
    fileCandidates.push(customFile)
  } else if (options.streamCommand === undefined) {
    fileCandidates.push(
      ...filePlayers(platform).filter(
        (player) => prefer === undefined || player.name === prefer
      )
    )
  }

  const filePlayer = fileCandidates.find((player) => isOnPath(player.command))
  if (customFile && !filePlayer) {
    problems.push(`Couldn't find ${customFile.command}`)
  }

  if (filePlayer) {
    return { output: new FileOutput(filePlayer, samples), problems }
  }

  if (prefer !== undefined) {
    problems.push(`${prefer} isn't installed or isn't a known player`)
  }

  return { output: new SilentOutput(), problems }
}

/**
Start a stream player and give it a moment: one with no audio device
usually quits straight away.
*/
const startStreamPlayer = async (
  player: StreamPlayer,
  samples: NoteSamples
): Promise<StreamOutput | string> =>
  new Promise((resolve) => {
    let child: ChildProcess
    try {
      child = spawn(player.command, player.args(SAMPLE_RATE, CHANNELS), {
        stdio: ['pipe', 'ignore', 'pipe'],
        windowsHide: true,
      })
    } catch (error) {
      resolve(`${player.name}: ${String(error)}`)
      return
    }

    let errorText = ''
    let partial = ''
    child.stderr?.setEncoding('utf8')
    child.stderr?.on('data', (chunk: string) => {
      const lines = (partial + chunk).split(/[\n\r]/v)
      partial = lines.pop() ?? ''
      for (const line of lines) {
        const progress = player.progress?.(line)
        if (progress) {
          output.syncToPlayer(progress)
        } else if (!settled && line.trim() !== '') {
          errorText += line + '\n'
        }
      }
    })

    let settled = false
    const fail = (reason: string) => {
      if (settled) {
        return
      }

      settled = true
      clearTimeout(timer)
      output.close()
      resolve(`${player.name}: ${reason}`)
    }

    // Start streaming silence at once so the player has data to open with.
    const output = new StreamOutput({
      name: player.name,
      sink: processSink(child),
      samples,
    })

    child.once('error', (error) => {
      fail(error.message)
    })
    child.once('exit', (code) => {
      const lines = errorText.trim().split('\n')
      const reason = lines.find((line) => /fail|error/iv.test(line)) ?? lines[0]
      fail(
        reason === undefined || reason === ''
          ? `quit with code ${String(code)}`
          : reason
      )
    })

    const timer = setTimeout(() => {
      settled = true
      child.once('exit', () => {
        output.reportProblem(`${player.name} stopped, so there's no sound`)
      })
      process.once('exit', () => {
        child.kill()
      })
      resolve(output)
    }, 300)
  })

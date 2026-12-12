import { spawn, type ChildProcess } from 'node:child_process'
import process from 'node:process'
import {
  filePlayers,
  isOnPath,
  parseFilePlayer,
  parseStreamPlayer,
  streamPlayers,
  type FilePlayer,
  type PlayerProgress,
  type StreamPlayer,
} from '@gfargo/tsoundkit/players'
import { Limiter } from '@gfargo/tsoundkit/dsp'
import { Pcm16Encoder } from '@gfargo/tsoundkit/wav'
import type { LoopEngine } from '../looper.js'
import { clickSound } from './click.js'
import { CHANNELS, Mixer } from './mixer.js'
import type { SampleLibrary } from './samples.js'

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

/**
How long a player that has been playing may take no audio, and report no
progress, before it counts as stuck and is replaced.
*/
export const STUCK_SECONDS = 1.5

/**
How long a new player may take to start reading. Opening a sound device can
take a second or more (on macOS especially), and a player ended for that
starts slowly again, so it is given far longer than one that stalls later.
*/
export const STARTUP_SECONDS = 8

/**
How long a player has to start before it counts as working.
*/
export const SETTLE_MS = 300

/**
At most this many moves to another player in `SWITCH_WINDOW` seconds; a
player that keeps quitting after that is left off.
*/
export const MAX_SWITCHES = 3

export const SWITCH_WINDOW = 60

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
  /**
  Stop the player now, dropping what it still holds.
  */
  close(): void
  /**
  End the stream but let the player play what it holds, so a fade written
  last is heard. Sinks without it are closed instead.
  */
  finish?(): void
}

/**
Seconds over which the sound fades out when the output closes, so quitting
with notes still ringing stops without a click.
*/
export const CLOSE_FADE_SECONDS = 0.012

export type StreamOutputOptions = {
  name: string
  /**
  Where the audio goes. Without one, the output keeps time and mixes but
  writes nothing.
  */
  sink: Sink | undefined
  samples: NoteSamples
  /**
  Seconds of audio to keep rendered ahead of the clock. Every note waits this
  long, plus the player's own buffer, before it is heard.
  */
  lead?: number
  clock?: Clock
  timers?: Timers
  sampleRate?: number
  /**
  How long a new player may take to start reading. For tests.
  */
  startupSeconds?: number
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
  /**
  The player sound goes to. It changes when sound moves to another player.
  */
  name: string
  readonly mixer: Mixer
  readonly sampleRate: number
  onBlock: ((from: number, to: number) => void) | undefined
  /**
  Called once when the player has read nothing for `STUCK_SECONDS`.
  */
  onStuck: (() => void) | undefined
  /**
  Called when the output closes.
  */
  onClose: (() => void) | undefined
  private readonly listener = new Listener()
  private sink: Sink | undefined
  private readonly samples: NoteSamples
  private readonly lead: number
  private readonly clock: Clock
  private readonly timers: Timers
  private readonly clicks: { high: Float32Array; low: Float32Array }
  /**
  Keeps big chords under full scale without bending the sound.
  */
  private readonly limiter: Limiter
  private readonly encoder = new Pcm16Encoder()
  private startedAt: number
  private blocked = false
  /**
  When the sink last stopped taking audio, while it is blocked.
  */
  private blockedSince: number | undefined
  private stuckReported = false
  /**
  Whether the current player has shown that it reads: it drained, or
  reported progress.
  */
  private playerReading = false
  /**
  When the current player last reported progress.
  */
  private lastProgressAt: number | undefined
  /**
  When the current player was given the stream.
  */
  private playerStartedAt = 0
  private readonly startupSeconds: number
  /**
  The second of the stream the current player started at: players count what
  they have read from their own start.
  */
  private playerStart = 0
  private closed = false
  private readonly interval: unknown

  constructor(options: StreamOutputOptions) {
    this.name = options.name
    this.sink = options.sink
    this.samples = options.samples
    this.lead = options.lead ?? 0.03
    this.clock = options.clock ?? realClock
    this.timers = options.timers ?? realTimers
    this.sampleRate = options.sampleRate ?? SAMPLE_RATE
    this.startupSeconds = options.startupSeconds ?? STARTUP_SECONDS
    this.playerStartedAt = this.clock()
    this.mixer = new Mixer(this.sampleRate)
    this.limiter = new Limiter({ sampleRate: this.sampleRate })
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
    this.watch(this.sink)
    this.pump()
    this.interval = this.timers.repeat(() => {
      this.pump()
    }, 5)
  }

  now(): number {
    return this.clock() - this.startedAt
  }

  /**
  How many frames the limiter holds audio back to see peaks coming: every
  sound reaches the player this much after its frame is mixed.
  */
  get limiterDelay(): number {
    return this.limiter.latency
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

    this.mixer.play(sound, this.liveFrame(), {
      group: String(midi),
      gain: NOTE_GAIN,
      pan: panFor(midi),
      replaceFade: RESTRIKE_FADE,
    })
  }

  noteOff(midi: number): void {
    this.mixer.release(String(midi), this.liveFrame(), RELEASE_FADE)
  }

  /**
  Where a key played now sounds: one lead after the clock. Starting it at the
  next frame still to be mixed instead would put it anywhere from no time to
  a whole pump interval sooner, depending on when the key came in between
  pumps, so a steady rhythm would come out uneven.
  */
  private liveFrame(): number {
    return (this.now() + this.lead) * this.sampleRate
  }

  stopAll(): void {
    this.mixer.stopAll()
  }

  get isClosed(): boolean {
    return this.closed
  }

  /**
  Send the sound to another player, or to nowhere, without stopping the
  mixer: notes, the loop and its timing carry on as they were.
  */
  replacePlayer(sink: Sink | undefined, name: string): void {
    if (this.closed) {
      sink?.close()
      return
    }

    this.sink = sink
    this.name = name
    this.blocked = false
    this.blockedSince = undefined
    this.stuckReported = false
    this.playerReading = false
    this.lastProgressAt = undefined
    this.playerStartedAt = this.clock()
    this.playerStart = this.mixer.frame / this.sampleRate
    // The new player starts with nothing: write the lead again from now.
    this.realign(0)
    this.watch(sink)
  }

  notify(message: string): void {
    this.listener.events.notice?.(message)
  }

  close(): void {
    if (this.closed) {
      return
    }

    this.closed = true
    this.timers.clearRepeat(this.interval)
    if (this.sink && !this.blocked) {
      this.fadeOut(this.sink)
    } else {
      this.sink?.close()
    }

    this.sink = undefined
    this.onClose?.()
  }

  /**
  Line the clock up with how much audio the player has read so far. The
  clock otherwise runs on wall time alone, so audio written before the player
  starts reading, or while it falls behind, waits in the pipe for good and
  every note plays that much late.
  */
  syncToPlayer(progress: PlayerProgress): void {
    this.playerReading = true
    this.lastProgressAt = this.clock()
    const readSeconds =
      'readSeconds' in progress
        ? this.playerStart + progress.readSeconds + READ_HEADROOM
        : 'playingSeconds' in progress
          ? this.playerStart + progress.playingSeconds + PLAY_HEADROOM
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
      this.checkStuck()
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
    if (!this.sink) {
      // No player: keep time and let notes end, with nowhere to write.
      this.limiter.process(this.mixer.render(frames))
      return
    }

    const audio = this.limiter.process(this.mixer.render(frames))
    if (this.sink.write(this.encoder.encode(audio))) {
      return
    }

    this.blocked = true
    this.blockedSince = this.clock()
  }

  /**
  Write one last stretch of sound that dies away to silence, then end the
  stream. Cutting a player off mid-wave clicks.
  */
  private fadeOut(sink: Sink): void {
    const frames = Math.round(CLOSE_FADE_SECONDS * this.sampleRate)
    const audio = this.limiter.process(this.mixer.render(frames))
    for (let frame = 0; frame < frames; frame++) {
      const gain = 0.5 + 0.5 * Math.cos((Math.PI * (frame + 1)) / frames)
      audio[frame * CHANNELS] = audio[frame * CHANNELS]! * gain
      audio[frame * CHANNELS + 1] = audio[frame * CHANNELS + 1]! * gain
    }

    sink.write(this.encoder.encode(audio))
    if (sink.finish) {
      sink.finish()
    } else {
      sink.close()
    }
  }

  private watch(sink: Sink | undefined): void {
    sink?.onDrain(() => {
      // A player that was replaced may still drain: ignore it.
      if (this.sink !== sink) {
        return
      }

      this.blocked = false
      this.blockedSince = undefined
      this.playerReading = true
      // The player fell behind: line the clock back up with what it has.
      this.realign()
    })
  }

  private checkStuck(): void {
    if (this.stuckReported || this.blockedSince === undefined) {
      return
    }

    // A player still opening its sound device reads nothing yet: give it
    // time. One that has been playing is stuck once it takes nothing and
    // reports nothing for a while.
    const waiting = this.playerReading
      ? this.clock() -
        Math.max(this.blockedSince, this.lastProgressAt ?? -Infinity)
      : this.clock() - this.playerStartedAt
    if (waiting < (this.playerReading ? STUCK_SECONDS : this.startupSeconds)) {
      return
    }

    this.stuckReported = true
    this.onStuck?.()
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
    finish() {
      // Players stop on their own once they have played everything. One
      // that does not is stopped a little later, unless tPiano has quit.
      stdin.end()
      setTimeout(() => {
        child.kill()
      }, 2000).unref()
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
  /**
  `off` when sound was turned off on purpose, `none` when no player was found.
  */
  readonly name: 'off' | 'none'

  constructor({ off = false }: { off?: boolean } = {}) {
    this.name = off ? 'off' : 'none'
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
  /**
  For tests: how players are started, and the clock they are timed on.
  */
  spawnProcess?: typeof spawn
  clock?: Clock
  timers?: Timers
  settleMs?: number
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
    return { output: new SilentOutput({ off: true }), problems }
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
      ...streamPlayers(platform, 'tPiano').filter(
        (player) => prefer === undefined || player.name === prefer
      )
    )
  }

  const available = streamCandidates.filter((player) => {
    if (isOnPath(player.command)) {
      return true
    }

    if (player === custom) {
      problems.push(`Couldn't find ${player.command}`)
    }

    return false
  })
  if (available.length > 0) {
    // One output for the whole session: if its player quits later, the
    // sound moves to another without the notes or the loop losing time.
    const output = new StreamOutput({
      name: available[0]!.name,
      sink: undefined,
      samples,
      clock: options.clock,
      timers: options.timers,
    })
    const stream = new PlayerSwitcher(output, available, {
      clock: options.clock,
      spawnProcess: options.spawnProcess,
      settleMs: options.settleMs,
    })
    for (const player of available) {
      // eslint-disable-next-line no-await-in-loop -- try players one at a time
      const result = await stream.start(player)
      if (result === undefined) {
        return { output, problems }
      }

      problems.push(result)
    }

    output.close()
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

  if (prefer !== undefined && available.length === 0) {
    problems.push(unavailablePlayer(prefer, platform))
  }

  return { output: new SilentOutput(), problems }
}

/**
Why the player asked for with --output can't be used, when it was never
started: it isn't installed, or tPiano doesn't know it.
*/
const unavailablePlayer = (
  prefer: string,
  platform: NodeJS.Platform | undefined
): string => {
  const known = [
    ...streamPlayers(platform, 'tPiano').map((player) => player.name),
    ...filePlayers(platform).map((player) => player.name),
  ]
  return known.includes(prefer)
    ? `${prefer} isn't installed`
    : `${prefer} isn't a player tPiano knows (try ${known.join(', ')}, or none)`
}

/**
Runs the player a StreamOutput writes to, and when that player quits or stops
reading, moves the sound to another one: the same player again first, in
case it only hiccuped, then the others that were found.
*/
export class PlayerSwitcher {
  private child: ChildProcess | undefined
  /**
  The player that was ended for taking no audio, so its exit can say so.
  */
  private stuckChild: ChildProcess | undefined
  private switches: number[] = []
  private switching = false
  private readonly clock: Clock
  private readonly spawnProcess: typeof spawn
  private readonly settleMs: number
  private readonly killOnExit = () => {
    this.child?.kill()
  }

  constructor(
    private readonly output: StreamOutput,
    private readonly candidates: readonly StreamPlayer[],
    options: {
      clock?: Clock
      spawnProcess?: typeof spawn
      settleMs?: number
    } = {}
  ) {
    this.clock = options.clock ?? realClock
    this.spawnProcess = options.spawnProcess ?? spawn
    this.settleMs = options.settleMs ?? SETTLE_MS
    output.onStuck = () => {
      // It has taken nothing for a while: end it, and the exit moves the
      // sound on.
      this.stuckChild = this.child
      this.child?.kill('SIGKILL')
    }

    output.onClose = () => {
      process.off('exit', this.killOnExit)
      this.child?.kill()
      this.child = undefined
    }

    process.once('exit', this.killOnExit)
  }

  /**
  Start `player` and wait to see that it keeps running. Returns why it
  didn't, or nothing once it is playing.
  */
  async start(player: StreamPlayer): Promise<string | undefined> {
    let child: ChildProcess
    try {
      child = this.spawnProcess(
        player.command,
        player.args(SAMPLE_RATE, CHANNELS),
        { stdio: ['pipe', 'ignore', 'pipe'], windowsHide: true }
      )
    } catch (error) {
      return `${player.name}: ${String(error)}`
    }

    this.child = child
    // Stream at once so the player has audio to open its device with.
    this.output.replacePlayer(processSink(child), player.name)

    let settled = false
    let errorText = ''
    // The player's last word that wasn't progress: why it stopped, if it says.
    let lastWord = ''
    let partial = ''
    child.stderr?.setEncoding('utf8')
    child.stderr?.on('data', (chunk: string) => {
      const lines = (partial + chunk).split(/[\n\r]/v)
      partial = lines.pop() ?? ''
      for (const line of lines) {
        const progress = player.progress?.(line)
        if (progress) {
          if (this.child === child) {
            this.output.syncToPlayer(progress)
          }
        } else if (line.trim() !== '') {
          lastWord = line.trim()
          if (!settled) {
            errorText += line + '\n'
          }
        }
      }
    })

    return new Promise((resolve) => {
      const fail = (reason: string) => {
        if (settled) {
          return
        }

        settled = true
        clearTimeout(timer)
        if (this.child === child) {
          this.child = undefined
          this.output.replacePlayer(undefined, player.name)
        }

        child.kill()
        resolve(`${player.name} didn't start: ${reason}`)
      }

      child.once('error', (error) => {
        fail(error.message)
      })
      child.once('exit', (code, signal) => {
        if (settled) {
          this.lost(
            child,
            player,
            this.whyStopped(
              child,
              lastWord,
              code ?? undefined,
              signal ?? undefined
            )
          )
          return
        }

        const lines = errorText.trim().split('\n')
        const reason =
          lines.find((line) => /fail|error/iv.test(line)) ?? lines[0]
        fail(
          reason === undefined || reason === ''
            ? `quit with code ${String(code)}`
            : reason
        )
      })

      const timer = setTimeout(() => {
        if (settled) {
          return
        }

        settled = true
        resolve(undefined)
      }, this.settleMs)
    })
  }

  /**
  Why a player that was playing stopped, as words to follow its name.
  */
  private whyStopped(
    child: ChildProcess,
    lastWord: string,
    code: number | undefined,
    signal: NodeJS.Signals | undefined
  ): string {
    if (this.stuckChild === child) {
      this.stuckChild = undefined
      return 'stopped taking audio'
    }

    if (lastWord !== '') {
      return `stopped (${lastWord})`
    }

    return signal === undefined
      ? `stopped (exit code ${String(code)})`
      : `stopped (${signal})`
  }

  /**
  The player that was playing quit. Move the sound to another one.
  */
  private lost(child: ChildProcess, player: StreamPlayer, why: string): void {
    if (this.child !== child || this.output.isClosed || this.switching) {
      return
    }

    this.child = undefined
    // Keep time with no sound until another player starts.
    this.output.replacePlayer(undefined, player.name)
    void this.switchFrom(player, why)
  }

  private async switchFrom(lost: StreamPlayer, why: string): Promise<void> {
    const now = this.clock()
    this.switches = this.switches.filter((time) => now - time < SWITCH_WINDOW)
    if (this.switches.length >= MAX_SWITCHES) {
      this.giveUp(`${lost.name} keeps stopping, so there's no sound`)
      return
    }

    this.switches.push(now)
    this.switching = true
    const order = [lost, ...this.candidates.filter((player) => player !== lost)]
    try {
      for (const player of order) {
        if (this.output.isClosed) {
          return
        }

        if (!isOnPath(player.command)) {
          continue
        }

        // eslint-disable-next-line no-await-in-loop -- one player at a time
        const result = await this.start(player)
        if (result === undefined) {
          this.output.notify(
            player === lost
              ? `${lost.name} ${why} and started again`
              : `${lost.name} ${why}, so sound moved to ${player.name}`
          )
          return
        }
      }
    } finally {
      this.switching = false
    }

    this.giveUp(
      `${lost.name} ${why} and no other player started, so there's no sound`
    )
  }

  private giveUp(message: string): void {
    if (this.output.isClosed) {
      return
    }

    this.output.replacePlayer(undefined, 'stopped')
    this.output.reportProblem(message)
  }
}

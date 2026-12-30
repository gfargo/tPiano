import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import process from 'node:process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { spawn } from 'node:child_process'
import test from 'ava'
import {
  ffplayProgress,
  filePlayers,
  soxProgress,
  streamPlayers,
} from '@gfargo/tsoundkit/players'
import { clickSound } from '@gfargo/tsoundkit/click'
import { AudioStream, type LaunchPlayer } from '@gfargo/tsoundkit/stream'
import {
  eventually,
  FakeTime,
  nextTurn,
  RecordingSink,
  sine,
  temporaryFolder,
} from '@gfargo/tsoundkit/testing'
import { Mixer } from '../audio/mixer.js'
import {
  FileOutput,
  LEAD,
  openOutput,
  panFor,
  RELEASE_FADE,
  DEFAULT_SAMPLE_RATE,
  SilentOutput,
  StreamOutput,
  type NoteSamples,
} from '../audio/output.js'
import { loadSampleSource, type SampleMode } from '../audio/sample-sets.js'
import { SampleLibrary } from '../audio/samples.js'
import { ACCENT_VELOCITY, PLAIN_VELOCITY } from '../notes.js'
import { biggestJump, pitchOf, saveTestSet } from './helpers.js'

const fakeSamples = (
  sound = sine(440, 2, DEFAULT_SAMPLE_RATE, 0.8)
): NoteSamples => ({
  file: (midi) => `/samples/${midi}.wav`,
  sound: (midi) => (midi === 99 ? undefined : sound),
})

const streamOutput = (samples = fakeSamples(), release?: number) => {
  const time = new FakeTime()
  const sink = new RecordingSink()
  const mixer = new Mixer(DEFAULT_SAMPLE_RATE)
  const stream = new AudioStream({
    renderer: mixer,
    sampleRate: DEFAULT_SAMPLE_RATE,
    name: 'test',
    sink,
    lead: LEAD,
    clock: time.clock,
    timers: time.timers,
  })
  const output = new StreamOutput({ samples, mixer, stream, release })
  // Move time on in 5 ms steps, as the real pump does.
  const run = (seconds: number) => {
    const end = time.time + seconds
    while (time.time < end - 1e-9) {
      time.time = Math.min(end, time.time + 0.005)
      stream.pump()
    }
  }

  return { time, sink, output, run }
}

const firstSound = (samples: number[], from = 0): number =>
  samples.findIndex((value, index) => index >= from && value !== 0)

test('the frame heard now is the one heard at this moment on the clock', (t) => {
  const time = new FakeTime()
  const mixer = new Mixer(DEFAULT_SAMPLE_RATE)
  const stream = new AudioStream({
    renderer: mixer,
    sampleRate: DEFAULT_SAMPLE_RATE,
    name: 'test',
    sink: new RecordingSink(),
    lead: LEAD,
    sinkLatency: 0.08,
    clock: time.clock,
    timers: time.timers,
  })
  const output = new StreamOutput({
    samples: fakeSamples(),
    mixer,
    stream,
    clock: time.clock,
  })
  for (let step = 0; step < 200; step++) {
    time.time += 0.005
    stream.pump()
  }

  const heard = output.heardFrame()
  // A second in, sound from about a tenth of a second ago is being heard.
  t.true(
    heard < DEFAULT_SAMPLE_RATE * 0.92 && heard > DEFAULT_SAMPLE_RATE * 0.9
  )
  t.true(Math.abs(output.heardAt(heard) - time.time) < 1 / DEFAULT_SAMPLE_RATE)
})

test('a note is in the stream within the lead time of the key press', (t) => {
  const { time, sink, output, run } = streamOutput()
  run(0.5)
  const pressedAt = time.time
  output.noteOn(60)
  run(0.1)
  const startFrame = firstSound(sink.mono)
  t.true(startFrame > 0)
  const delay = startFrame / DEFAULT_SAMPLE_RATE - pressedAt
  // The whole wait inside tPiano is the lead; the old player-per-note path
  // added a process start and a sound device open on top of the player.
  t.true(delay >= 0)
  t.true(
    delay <= LEAD + (output.stream.renderDelay + 2) / DEFAULT_SAMPLE_RATE,
    `${delay}`
  )
})

test('keys pressed at any moment between pumps sound one lead later', (t) => {
  const { time, sink, output, run } = streamOutput(
    fakeSamples(new Float32Array(400).fill(0.5))
  )
  const delays: number[] = []
  run(0.2)
  for (let press = 0; press < 20; press++) {
    // Somewhere inside the next 5 ms pump interval, a different spot each time.
    time.time += (press % 7) * 0.0007
    const pressedAt = time.time
    const from = sink.mono.length
    output.noteOn(60)
    run(0.1)
    delays.push(firstSound(sink.mono, from) / DEFAULT_SAMPLE_RATE - pressedAt)
  }

  const spread = Math.max(...delays) - Math.min(...delays)
  t.true(spread <= 1.5 / DEFAULT_SAMPLE_RATE, `${spread * 1000} ms`)
})

test('reads the progress SoX and ffplay print', (t) => {
  t.deepEqual(
    soxProgress(
      'In:0.00% 00:00:01.23 [00:00:00.00] Out:27.1k [      |      ]        Clip:0    '
    ),
    { readSeconds: 1.23 }
  )
  t.deepEqual(soxProgress('In:0.00% 01:02:03.50 [00:00:00.00] Out:0'), {
    readSeconds: 3723.5,
  })
  t.is(soxProgress('  Encoding: Signed PCM'), undefined)
  t.is(soxProgress('play FAIL sox: no default audio device'), undefined)
  t.deepEqual(
    ffplayProgress(
      '   1.23 M-A:  0.000 fd=   0 aq=   12KB vq=    0KB sq=    0B f=0/0   '
    ),
    { playingSeconds: 1.23 }
  )
  t.deepEqual(
    ffplayProgress(
      '    nan M-A:    nan fd=   0 aq=    0KB vq=    0KB sq=    0B f=0/0'
    ),
    { queuedBytes: 0 }
  )
  t.is(ffplayProgress('pipe:: Invalid data found'), undefined)
  // Both players are asked to report progress, or there'd be none to read.
  const [, sox, ffplay] = streamPlayers('darwin')
  t.true(sox?.args(DEFAULT_SAMPLE_RATE, 2).includes('-S'))
  t.false(sox?.args(DEFAULT_SAMPLE_RATE, 2).includes('-q'))
  t.true(ffplay?.args(DEFAULT_SAMPLE_RATE, 2).includes('-stats'))
})

test('SoX keeps a bigger buffer on macOS, where it also feeds the device', (t) => {
  const bufferOf = (platform: NodeJS.Platform) => {
    const playerArguments =
      streamPlayers(platform)
        .find((player) => player.name === 'sox')
        ?.args(DEFAULT_SAMPLE_RATE, 2) ?? []
    return playerArguments[playerArguments.indexOf('--buffer') + 1]
  }

  t.is(bufferOf('darwin'), '2048')
  t.is(bufferOf('linux'), '512')
})

test('releasing a key fades the note out with no click', (t) => {
  const { sink, output, run } = streamOutput()
  output.noteOn(60)
  run(0.2)
  const steady = biggestJump(sink.mono)
  output.noteOff(60)
  run(0.5)
  t.true(biggestJump(sink.mono) <= steady + 1e-3)
  // Quiet again once the fade is done.
  const tail = sink.mono.slice(
    Math.round((0.2 + LEAD + RELEASE_FADE + 0.01) * DEFAULT_SAMPLE_RATE)
  )
  t.true(tail.every((value) => value === 0))
})

test('tapping a key and letting go at once leaves no blip', (t) => {
  const held = streamOutput()
  held.output.noteOn(72)
  held.run(0.4)
  const steady = biggestJump(held.sink.mono)

  for (const holdFor of [0, 0.005, 0.02]) {
    const { sink, output, run } = streamOutput()
    run(0.1)
    output.noteOn(72)
    run(holdFor)
    output.noteOff(72)
    run(0.4)
    t.true(firstSound(sink.mono) > 0)
    t.true(biggestJump(sink.mono) <= steady + 1e-3, `held ${holdFor}s`)
    // A hard cut at the release would jump by most of the wave's height.
    t.true(biggestJump(sink.mono) < 0.2)
  }
})

test('says when a note has died away', (t) => {
  const { output, run } = streamOutput(
    fakeSamples(sine(440, 0.1, DEFAULT_SAMPLE_RATE, 0.8))
  )
  const ended: number[] = []
  output.listen({
    noteEnd(midi) {
      ended.push(midi)
    },
  })

  output.noteOn(60)
  output.noteOn(64)
  output.noteOff(64)
  run(0.05)
  t.deepEqual(ended, [])
  run(0.2)
  t.deepEqual(
    ended.toSorted((a, b) => a - b),
    [60, 64]
  )
})

test('notes are got ready one at a time, and a new set replaces the rest', async (t) => {
  const asked: number[] = []
  const { output } = streamOutput({
    file: (midi) => `/samples/${midi}.wav`,
    sound(midi) {
      asked.push(midi)
      return sine(440, 0.1, DEFAULT_SAMPLE_RATE, 0.8)
    },
  })
  output.prepare([60, 62, 64])
  t.deepEqual(asked, [])
  await nextTurn()
  t.deepEqual(asked, [60])
  output.prepare([72, 74])
  for (let index = 0; index < 4; index++) {
    // eslint-disable-next-line no-await-in-loop
    await nextTurn()
  }

  t.deepEqual(asked, [60, 72, 74])
})

test('a note without a sample is skipped', (t) => {
  const { sink, output, run } = streamOutput()
  output.noteOn(99)
  run(0.1)
  t.is(firstSound(sink.mono), -1)
})

test('closing the stream ends the player', (t) => {
  const { sink, output } = streamOutput()
  output.close()
  t.true(sink.finished)
})

test('low notes lean left and high notes right, gently', (t) => {
  t.true(panFor(36) < 0)
  t.is(panFor(64), 0)
  t.true(panFor(96) > 0)
  t.true(Math.abs(panFor(21)) <= 0.35)
  t.true(Math.abs(panFor(108)) <= 0.35)
})

const fakeSpawn = () => {
  const started: Array<{ args: string[]; killed: boolean; exit: () => void }> =
    []
  const spawnProcess = ((_command: string, commandArguments: string[]) => {
    const child = new EventEmitter()
    const record = {
      args: commandArguments,
      killed: false,
      exit() {
        child.emit('exit', 0)
      },
    }
    started.push(record)
    return Object.assign(child, {
      kill() {
        record.killed = true
        child.emit('exit', null)
        return true
      },
    })
  }) as unknown as typeof spawn
  return { started, spawnProcess }
}

test('the file fallback lets released notes ring instead of cutting them', (t) => {
  const fake = fakeSpawn()
  const output = new FileOutput(
    { name: 'afplay', command: 'afplay', args: (file) => [file] },
    fakeSamples(),
    { spawnProcess: fake.spawnProcess }
  )
  t.false(output.canDamp)
  output.noteOn(60)
  t.deepEqual(fake.started[0]!.args, ['/samples/60.wav'])
  output.noteOff(60)
  t.false(fake.started[0]!.killed)

  const ended: number[] = []
  output.listen({
    noteEnd(midi) {
      ended.push(midi)
    },
  })

  output.noteOn(60)
  fake.started[0]!.exit()
  t.deepEqual(ended, [])
  fake.started[1]!.exit()
  t.deepEqual(ended, [60])
})

test('the file fallback caps how many notes ring at once', (t) => {
  const fake = fakeSpawn()
  const output = new FileOutput(
    { name: 'afplay', command: 'afplay', args: (file) => [file] },
    fakeSamples(),
    { spawnProcess: fake.spawnProcess, maxProcesses: 2 }
  )
  output.noteOn(60)
  output.noteOn(62)
  output.noteOn(64)
  t.true(fake.started[0]!.killed)
  t.false(fake.started[1]!.killed)
  output.stopAll()
  t.true(fake.started.every((record) => record.killed))
})

test('a file player that cannot start ends its note', async (t) => {
  const output = new FileOutput(
    {
      name: 'gone',
      command: 'tpiano-no-such-player',
      args: (file) => [file],
    },
    fakeSamples()
  )
  const ended: number[] = []
  const problems: string[] = []
  output.listen({
    noteEnd(midi) {
      ended.push(midi)
    },
    problem(text) {
      problems.push(text)
    },
  })
  output.noteOn(60)
  await eventually(() => ended.length > 0)

  t.deepEqual(ended, [60])
  t.is(problems.length, 1)
})

test('prefers a stream player on every platform', (t) => {
  t.deepEqual(
    streamPlayers('darwin').map((player) => player.name),
    ['coreaudio', 'sox', 'ffplay']
  )
  t.is(streamPlayers('linux')[0]?.name, 'pacat')
  t.is(filePlayers('darwin')[0]?.name, 'afplay')
  t.is(filePlayers('win32')[0]?.name, 'PowerShell')
})

test('asking for no sound gives the silent output', async (t) => {
  const { output, problems } = await openOutput(fakeSamples(), {
    prefer: 'none',
  })
  t.is(output.kind, 'silent')
  t.is(output.name, 'off')
  t.deepEqual(problems, [])
})

test('finding no player is told apart from turning sound off', (t) => {
  t.is(new SilentOutput().name, 'none')
  t.is(new SilentOutput({ off: true }).name, 'off')
})

test('the output says how the sound stands for the header', async (t) => {
  t.deepEqual(new SilentOutput({ off: true }).soundState, { off: true })
  t.deepEqual(new SilentOutput().soundState, { noPlayer: true })
  t.deepEqual(new SilentOutput({ failed: true }).soundState, { failed: true })
  const off = await openOutput(fakeSamples(), { prefer: 'none' })
  t.deepEqual(off.output.soundState, { off: true })
  const none = await openOutput(fakeSamples(), {
    prefer: 'afplay',
    platform: 'darwin',
    available: () => false,
  })
  t.deepEqual(none.output.soundState, { noPlayer: true })
})

test('a stream player that quits at once is reported, and the sound has failed', async (t) => {
  const { output, problems } = await openOutput(fakeSamples(), {
    streamCommand: 'false',
  })
  t.is(output.kind, 'silent')
  t.deepEqual(output.soundState, { failed: true })
  t.is(problems.length, 1)
  t.regex(problems[0]!, /^false didn't start: /v)
})

test('a known player that is missing is called not installed', async (t) => {
  const { output, problems } = await openOutput(fakeSamples(), {
    prefer: 'afplay',
    platform: 'darwin',
    available: (player) => player.name === 'sox',
  })
  t.is(output.kind, 'silent')
  t.deepEqual(problems, ["afplay isn't installed. Installed here: sox."])
})

test('a known player that is missing, with no other player, says what to install', async (t) => {
  const { output, problems } = await openOutput(fakeSamples(), {
    prefer: 'afplay',
    platform: 'darwin',
    available: () => false,
  })
  t.is(output.kind, 'silent')
  t.deepEqual(problems, [
    "afplay isn't installed. Install SoX (brew install sox) or FFmpeg to hear tPiano.",
  ])
})

test.serial(
  'a known player that is installed but fails says why, not that it is missing',
  async (t) => {
    const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'tpiano-play-'))
    const play = path.join(bin, 'play')
    fs.writeFileSync(
      play,
      '#!/bin/sh\necho "play FAIL no audio device" >&2\nexit 1\n'
    )
    fs.chmodSync(play, 0o755)
    const oldPath = process.env['PATH']
    process.env['PATH'] = `${bin}${path.delimiter}${oldPath ?? ''}`
    try {
      const { output, problems } = await openOutput(fakeSamples(), {
        prefer: 'sox',
        platform: 'linux',
        // On a busy machine the shell can take longer than the usual settle
        // time just to start and fail; a player that quits is told at once.
        settleMs: 5000,
      })
      t.is(output.kind, 'silent')
      t.deepEqual(problems, ["sox didn't start: play FAIL no audio device"])
    } finally {
      process.env['PATH'] = oldPath
      fs.rmSync(bin, { recursive: true, force: true })
    }
  }
)

test('an unknown player name lists the known ones', async (t) => {
  const { problems } = await openOutput(fakeSamples(), {
    prefer: 'banjo',
    platform: 'darwin',
  })
  t.deepEqual(problems, [
    "banjo isn't a player tPiano knows. Try coreaudio, sox, ffplay, afplay, none.",
  ])
})

test('with no player, the silence says why, for the keys that need one', async (t) => {
  const { output } = await openOutput(fakeSamples(), {
    prefer: 'banjo',
    platform: 'darwin',
  })
  t.is(output.kind, 'silent')
  t.is(
    (output as SilentOutput).reason,
    "banjo isn't a player tPiano knows. Try coreaudio, sox, ffplay, afplay, none."
  )
  t.is(new SilentOutput().reason, undefined)
})

test('a stream player that keeps running is used', async (t) => {
  const { output, problems } = await openOutput(fakeSamples(), {
    streamCommand: 'sleep 5',
  })
  t.is(output.kind, 'stream')
  t.is(output.name, 'sleep')
  t.deepEqual(problems, [])
  output.close()
})

test('a latency setting replaces the player’s usual delay', async (t) => {
  const opened = async (latency?: number) => {
    const { output } = await openOutput(fakeSamples(), {
      streamCommand: 'sleep 5',
      latency,
    })
    const { stream } = output as StreamOutput
    output.close()
    return stream.latency
  }

  const short = await opened(0.1)
  const long = await opened(0.25)
  // Everything else in the delay stays the same.
  t.true(Math.abs(long - short - 0.15) < 1e-9)
  t.not(await opened(), long)
})

test('a missing stream player command is called missing', async (t) => {
  const { output, problems } = await openOutput(fakeSamples(), {
    streamCommand: 'tpiano-no-such-player --rate {rate}',
  })
  t.is(output.kind, 'silent')
  t.deepEqual(problems, ["Couldn't find tpiano-no-such-player"])
})

test('a missing file player falls back to no sound', async (t) => {
  const { output, problems } = await openOutput(fakeSamples(), {
    fileCommand: 'tpiano-no-such-player {file}',
  })
  t.is(output.kind, 'silent')
  t.deepEqual(problems, ["Couldn't find tpiano-no-such-player"])
})

const assets = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  'assets',
  'piano-sounds'
)

test('loads each piano sample once, at the mixing rate', (t) => {
  let reads = 0
  const library = new SampleLibrary(assets, (file) => {
    reads++
    return fs.readFileSync(file)
  })
  const a4 = library.sound(69, DEFAULT_SAMPLE_RATE)
  t.truthy(a4)
  t.true(a4!.length > DEFAULT_SAMPLE_RATE)
  t.is(library.sound(69, DEFAULT_SAMPLE_RATE), a4)
  t.is(reads, 1)
  t.is(library.file(69), path.join(assets, 'A4.wav'))
})

test('a missing sample is undefined, not a crash', (t) => {
  const library = new SampleLibrary('/nonexistent')
  t.is(library.sound(60, DEFAULT_SAMPLE_RATE), undefined)
})

test('a loop note is mixed at its frame and fades out from its release', (t) => {
  const { sink, output, run } = streamOutput()
  const on = 2000
  const off = 6000
  output.onBlock = (from, to) => {
    if (from <= on && on < to) {
      output.scheduleNote({
        midi: 60,
        on,
        off,
        velocity: PLAIN_VELOCITY,
      })
    }
  }

  run(0.6)
  // The sine starts at zero, so its first sound is one frame in. Everything
  // reaches the player after the limiter's look-ahead.
  const delay = output.stream.renderDelay
  t.is(firstSound(sink.mono), on + delay + 1)
  const fadeEnd = off + delay + Math.round(RELEASE_FADE * DEFAULT_SAMPLE_RATE)
  t.true(
    sink.mono.slice(off + delay - 200, off + delay).some((value) => value !== 0)
  )
  t.true(sink.mono.slice(fadeEnd, fadeEnd + 2000).every((value) => value === 0))
  t.true(biggestJump(sink.mono) < 0.2)
})

test('with a release set, a let-go note dies away over that long', (t) => {
  // The piano's own release is 0.15 seconds.
  const { sink, output, run } = streamOutput(fakeSamples(), 0.6)
  output.noteOn(60)
  run(0.2)
  output.noteOff(60)
  const from = sink.mono.length
  run(0.7)
  const tail = sink.mono.slice(from)
  // Still sounding 0.4 seconds on, and gone by 0.7.
  t.true(
    tail
      .slice(0.4 * DEFAULT_SAMPLE_RATE, 0.45 * DEFAULT_SAMPLE_RATE)
      .some((value) => Math.abs(value) > 0.01)
  )
  t.is(output.mixer.activeVoices, 0)
  t.true(tail.slice(-DEFAULT_SAMPLE_RATE / 20).every((value) => value === 0))
})

test('with a release set, a loop note dies away over that long', (t) => {
  const release = 0.6
  const { sink, output, run } = streamOutput(fakeSamples(), release)
  const on = 2000
  const off = 6000
  output.onBlock = (from, to) => {
    if (from <= on && on < to) {
      output.scheduleNote({
        midi: 60,
        on,
        off,
        velocity: PLAIN_VELOCITY,
      })
    }
  }

  run(1.2)
  const delay = output.stream.renderDelay
  const fadeEnd = off + delay + Math.round(release * DEFAULT_SAMPLE_RATE)
  // Past the piano's own release, it is still sounding.
  const late = off + delay + Math.round(0.4 * DEFAULT_SAMPLE_RATE)
  t.true(
    sink.mono.slice(late, late + 200).some((value) => Math.abs(value) > 0.01)
  )
  t.true(sink.mono.slice(fadeEnd, fadeEnd + 2000).every((value) => value === 0))
})

test('loop notes never count as the keys being played', (t) => {
  const { output, run } = streamOutput(
    fakeSamples(sine(440, 0.05, DEFAULT_SAMPLE_RATE, 0.8))
  )
  const ended: number[] = []
  output.listen({
    noteEnd(midi) {
      ended.push(midi)
    },
  })
  output.onBlock = (from) => {
    output.onBlock = undefined
    output.scheduleNote({
      midi: 60,
      on: from,
      off: from + 400,
      velocity: PLAIN_VELOCITY,
    })
    output.scheduleClick(from + 100, true)
  }

  run(0.3)
  t.is(output.mixer.activeVoices, 0)
  t.deepEqual(ended, [])
})

test('silencing the loop leaves the keys being played alone', (t) => {
  const { sink, output, run } = streamOutput()
  output.onBlock = (from) => {
    output.onBlock = undefined
    output.scheduleNote({
      midi: 48,
      on: from,
      off: from + 100_000,
      velocity: PLAIN_VELOCITY,
    })
  }

  run(0.1)
  output.noteOn(72)
  run(0.05)
  t.is(output.mixer.activeVoices, 2)
  const steady = biggestJump(sink.mono)
  output.silenceLoop()
  run(0.2)
  // The loop note faded out without a click; the played key rings on.
  t.true(biggestJump(sink.mono) <= steady + 1e-3)
  t.is(output.mixer.activeVoices, 1)
  t.true(output.mixer.hasGroup('72'))
})

test('silencing one loop note leaves the rest of the loop playing', (t) => {
  const { output, run } = streamOutput()
  output.onBlock = (from) => {
    output.onBlock = undefined
    output.scheduleNote({
      midi: 48,
      on: from,
      off: from + 100_000,
      velocity: PLAIN_VELOCITY,
    })
    output.scheduleNote({
      midi: 55,
      on: from,
      off: from + 100_000,
      velocity: PLAIN_VELOCITY,
    })
  }

  run(0.1)
  output.noteOn(48)
  run(0.05)
  t.is(output.mixer.activeVoices, 3)
  output.silenceLoopNote(48)
  run(0.2)
  // The loop's 48 faded out; its 55 and the played 48 ring on.
  t.is(output.mixer.activeVoices, 2)
  t.true(output.mixer.hasGroup('48'))
})

test('the click sounds on its frame', (t) => {
  const { sink, output, run } = streamOutput()
  output.onBlock = (from, to) => {
    if (from <= 3000 && to > 3000) {
      output.scheduleClick(3000, false)
    }
  }

  run(0.3)
  // The click fades in over half a millisecond from silence.
  const start = firstSound(sink.mono) - output.stream.renderDelay
  t.true(start > 3000 && start < 3005, String(start))
})

test('ending the latency check early stops the clicks still to come', (t) => {
  const { sink, output, run } = streamOutput()
  const check = output.calibrationEngine
  check.clickAt(0.1, true)
  check.clickAt(0.4, false)
  run(0.05)
  check.cancel()
  run(0.5)
  t.is(firstSound(sink.mono), -1)
})

test('the click is the one tDrums and tBand play, higher on the bar', (t) => {
  for (const accent of [true, false]) {
    const { sink, output, run } = streamOutput()
    output.onBlock = (from, to) => {
      if (from <= 3000 && to > 3000) {
        output.scheduleClick(3000, accent)
      }
    }

    run(0.3)
    const start = firstSound(sink.mono) - 1
    const shared = clickSound(DEFAULT_SAMPLE_RATE, accent)
    const heard = sink.mono.slice(start, start + shared.length)
    // The same shape at any level: their correlation is 1.
    let both = 0
    let ours = 0
    let theirs = 0
    for (const [index, sample] of shared.entries()) {
      both += sample * heard[index]!
      ours += heard[index]! ** 2
      theirs += sample ** 2
    }

    const correlation = both / Math.sqrt(ours * theirs)
    t.true(correlation > 0.999, `${accent}: ${correlation}`)
  }
})

test('closing while a note rings fades it to silence instead of cutting it', (t) => {
  const { sink, output, run } = streamOutput()
  output.noteOn(60)
  run(0.3)
  output.close()
  t.true(sink.finished, 'the player is left to play the fade')
  t.false(sink.closed)
  const tail = sink.left.slice(-Math.round(0.03 * DEFAULT_SAMPLE_RATE))
  // A 440 Hz sine at this level moves at most about 0.05 a sample: no
  // jump past that, and silence at the very end.
  t.true(biggestJump(tail) < 0.06, String(biggestJump(tail)))
  t.true(Math.abs(sink.left.at(-1)!) < 0.002, String(sink.left.at(-1)))
})

/**
Starts players without processes: each start takes the next outcome, true
for a player that keeps running and a string for why one didn't start.
*/
const fakeLaunch = (outcomes: Array<true | string>) => {
  const running: Array<{ exit: () => void }> = []
  const launch: LaunchPlayer = async (player, { attach }) => {
    const outcome = outcomes.shift() ?? 'no more players'
    attach(new RecordingSink())
    if (outcome !== true) {
      return `${player.name}: ${outcome}`
    }

    const child = new EventEmitter()
    running.push({
      exit() {
        child.emit('exit', 0, null)
      },
    })
    return Object.assign(child, {
      kill: () => true,
    })
  }

  return { launch, running }
}

const openFake = async (outcomes: Array<true | string>) => {
  const time = new FakeTime()
  const fake = fakeLaunch(outcomes)
  const opened = await openOutput(fakeSamples(), {
    streamCommand: 'fake-player',
    available: () => true,
    launch: fake.launch,
    clock: time.clock,
    timers: time.timers,
  })
  const notices: string[] = []
  const later: string[] = []
  opened.output.listen({
    notice(message) {
      notices.push(message)
    },
    problem(message) {
      later.push(message)
    },
  })
  return { ...opened, ...fake, notices, later }
}

test('a stream player that does not start says so the way tPiano does', async (t) => {
  const { output, problems } = await openFake(['no audio device'])
  t.is(output.kind, 'silent')
  t.deepEqual(problems, ["fake-player didn't start: no audio device"])
})

test('a player that starts again after stopping is a notice', async (t) => {
  const { output, running, notices, problems, later } = await openFake([
    true,
    true,
  ])
  t.is(output.kind, 'stream')
  t.is(output.name, 'fake-player')
  t.deepEqual(problems, [])
  running[0]!.exit()
  await nextTurn()
  t.deepEqual(notices, ['fake-player stopped (exit code 0) and started again'])
  t.deepEqual(later, [])
  t.is(output.name, 'fake-player')
  output.close()
})

test('when no player will play, sound stops with a problem', async (t) => {
  const { output, running, notices, later } = await openFake([true, 'gone'])
  running[0]!.exit()
  await nextTurn()
  t.deepEqual(notices, [])
  t.deepEqual(later, [
    "fake-player stopped (exit code 0) and no other player started, so there's no sound",
  ])
  t.is(output.name, 'stopped')
  // The header names the player that gave up: "sound: fake-player failed".
  t.deepEqual(output.soundState, { player: 'fake-player', failed: true })
  output.close()
})

test('a key struck with Shift sounds louder, at the level it was struck', (t) => {
  const peak = (velocity?: number, loop = false) => {
    const { sink, output, run } = streamOutput()
    run(0.2)
    if (loop) {
      output.onBlock = (from) => {
        output.onBlock = undefined
        output.scheduleNote({
          midi: 60,
          on: from,
          off: from + Math.round(0.18 * DEFAULT_SAMPLE_RATE),
          velocity: velocity ?? PLAIN_VELOCITY,
        })
      }
    } else {
      output.noteOn(60, velocity)
    }

    run(0.3)
    return Math.max(...sink.mono.map((value) => Math.abs(value)))
  }

  const plain = peak()
  t.is(peak(PLAIN_VELOCITY), plain)
  const ratio = peak(ACCENT_VELOCITY) / plain
  t.true(Math.abs(ratio - ACCENT_VELOCITY / PLAIN_VELOCITY) < 0.05, `${ratio}`)
  // The loop plays its notes as loud as they were played, to within a
  // 16-bit step: the note's frames fall on other samples of the sine.
  const step = 1.5 / 32_768
  t.true(Math.abs(peak(PLAIN_VELOCITY, true) - plain) < step)
  t.true(Math.abs(peak(ACCENT_VELOCITY, true) - peak(ACCENT_VELOCITY)) < step)
})

test('another sound plays its own notes, and an organ note holds until let go', (t) => {
  const { sink, output, run } = streamOutput()
  const ended: number[] = []
  output.listen({
    noteEnd(midi) {
      ended.push(midi)
    },
  })
  output.setSound('organ')
  output.noteOn(60)
  // Far past the end of the organ note's samples, it is still sounding.
  run(1.5)
  const lastSecond = sink.mono.slice(-DEFAULT_SAMPLE_RATE)
  t.true(lastSecond.some((value) => Math.abs(value) > 0.1))
  t.deepEqual(ended, [])
  const steady = biggestJump(sink.mono)
  output.noteOff(60)
  run(0.3)
  t.true(biggestJump(sink.mono) <= steady + 1e-3)
  t.true(
    sink.mono.slice(-DEFAULT_SAMPLE_RATE / 10).every((value) => value === 0)
  )
  t.deepEqual(ended, [60])
})

test('a pad note dies away slowly after its key comes up', (t) => {
  const { sink, output, run } = streamOutput()
  output.setSound('pad')
  output.noteOn(60)
  run(2)
  output.noteOff(60)
  const from = sink.mono.length
  run(0.6)
  // Half a second after the release it is still fading.
  t.true(
    sink.mono.slice(from + DEFAULT_SAMPLE_RATE / 2).some((value) => value !== 0)
  )
  run(1)
  t.is(output.mixer.activeVoices, 0)
})

test('the piano is back to its own samples after another sound', (t) => {
  const piano = new Float32Array(DEFAULT_SAMPLE_RATE).fill(0.25)
  const { sink, output, run } = streamOutput(fakeSamples(piano))
  output.setSound('electric-piano')
  output.setSound('piano')
  output.noteOn(60)
  run(0.2)
  // The fake piano note is a flat level, which no synth note is.
  const heard = sink.mono.filter((value) => value !== 0)
  t.true(heard.length > 3000)
  const flat = heard.slice(2000, 3000)
  t.true(Math.max(...flat) - Math.min(...flat) < 1e-3)
})

test('the loop plays its notes with the sound being played', (t) => {
  const { sink, output, run } = streamOutput()
  output.setSound('organ')
  const on = Math.round(0.09 * DEFAULT_SAMPLE_RATE)
  const off = on + DEFAULT_SAMPLE_RATE
  output.onBlock = (from, to) => {
    if (from <= on && on < to) {
      output.scheduleNote({
        midi: 60,
        on,
        off,
        velocity: PLAIN_VELOCITY,
      })
    }
  }

  run(1.5)
  const delay = output.stream.renderDelay
  // Held a second, past the end of the organ note's samples.
  t.true(
    sink.mono
      .slice(off + delay - 500, off + delay)
      .some((value) => value > 0.05)
  )
  t.true(
    sink.mono
      .slice(off + delay + Math.round(0.09 * DEFAULT_SAMPLE_RATE))
      .every((value) => value === 0)
  )
})

const sampleSet = (
  t: { teardown: (function_: () => void) => void },
  mode: SampleMode
) => {
  const directory = temporaryFolder('tpiano-output-', t)
  saveTestSet(directory, 'hum', {
    frequencies: [220],
    kind: 'instrument',
    notes: [57],
  })
  return loadSampleSource('hum', mode, {
    sampleRate: DEFAULT_SAMPLE_RATE,
    directory,
  })
}

test('the sampled sound plays the set at each key’s pitch, and dies away by itself', (t) => {
  const { sink, output, run } = streamOutput()
  const ended: number[] = []
  output.listen({
    noteEnd(midi) {
      ended.push(midi)
    },
  })
  output.setSampled(sampleSet(t, 'pitched').instrument)
  output.setSound('sampled')
  output.noteOn(69)
  run(0.2)
  const heard = sink.mono.filter((value) => value !== 0)
  t.true(heard.length > 2000)
  const pitch = pitchOf(heard.slice(200, 2200), DEFAULT_SAMPLE_RATE)
  t.true(Math.abs(pitch - 440) < 15)
  // A third of a second at A3 is a sixth of one an octave up: it ends
  // without a release.
  run(0.5)
  t.deepEqual(ended, [69])
  t.is(output.mixer.activeVoices, 0)
})

test('a key the set does not reach is silent', (t) => {
  const { sink, output, run } = streamOutput()
  output.setSampled(sampleSet(t, 'keys').instrument)
  output.setSound('sampled')
  // Keys mode puts the one slice on middle C alone.
  output.noteOn(61)
  output.noteOn(59)
  run(0.2)
  t.true(sink.mono.every((value) => value === 0))
  output.noteOn(60)
  run(0.2)
  t.true(sink.mono.some((value) => value !== 0))
})

test('without a set the sampled sound plays nothing, and a set can go', (t) => {
  const { sink, output, run } = streamOutput()
  output.setSound('sampled')
  output.noteOn(60)
  run(0.2)
  t.true(sink.mono.every((value) => value === 0))
  output.setSampled(sampleSet(t, 'pitched').instrument)
  output.setSampled(undefined)
  output.noteOn(62)
  run(0.2)
  t.true(sink.mono.every((value) => value === 0))
})

test('a sample set’s notes are got ready ahead too', async (t) => {
  const { output } = streamOutput()
  const { instrument } = sampleSet(t, 'pitched')
  const made: number[] = []
  const soundFor = instrument.soundFor.bind(instrument)
  instrument.soundFor = (midi) => {
    made.push(midi)
    return soundFor(midi)
  }

  output.setSampled(instrument)
  output.setSound('sampled')
  made.length = 0
  output.prepare([62, 64])
  for (let index = 0; index < 3; index++) {
    // eslint-disable-next-line no-await-in-loop
    await nextTurn()
  }

  t.deepEqual(made, [62, 64])
})

test('a set heard in the picker plays once, in place of the last, and stops', (t) => {
  const { sink, output, run } = streamOutput()
  const ended: number[] = []
  output.listen({
    noteEnd(midi) {
      ended.push(midi)
    },
  })
  output.preview(sine(220, 1, DEFAULT_SAMPLE_RATE, 0.5))
  run(0.2)
  t.true(sink.mono.some((value) => value !== 0))
  output.preview(sine(440, 1, DEFAULT_SAMPLE_RATE, 0.5))
  run(0.1)
  // The first has faded out: only the second is still sounding.
  t.is(output.mixer.activeVoices, 1)
  output.preview(undefined)
  run(0.1)
  t.is(output.mixer.activeVoices, 0)
  const end = sink.mono.length
  run(0.1)
  t.true(sink.mono.slice(end).every((value) => value === 0))
  t.true(biggestJump(sink.mono) < 0.2)
  // A preview isn't a key, so no note ends.
  t.deepEqual(ended, [])
})

test('the same pitch on two sounds in the loop plays both', (t) => {
  const { output, run } = streamOutput()
  output.onBlock = (from) => {
    output.onBlock = undefined
    output.scheduleNote({
      midi: 60,
      on: from,
      off: from + 100_000,
      velocity: PLAIN_VELOCITY,
      sound: {
        name: 'piano',
      },
    })
    output.scheduleNote({
      midi: 60,
      on: from,
      off: from + 100_000,
      velocity: PLAIN_VELOCITY,
      sound: {
        name: 'organ',
      },
    })
  }

  run(0.1)
  t.is(output.mixer.activeVoices, 2)
  // Taking back the organ's note leaves the piano's playing.
  output.silenceLoopNote(60, { name: 'organ' })
  run(0.2)
  t.is(output.mixer.activeVoices, 1)
})

test('a loop note plays on its own sound, not the keys’', (t) => {
  const { sink, output, run } = streamOutput(fakeSamples(new Float32Array(0)))
  // The keys play the piano, whose fake samples are silent; the loop note
  // was played on a sample set, kept for the loop.
  const { instrument } = sampleSet(t, 'pitched')
  output.addSampleSet('hum', 'pitched', instrument)
  output.onBlock = (from) => {
    output.onBlock = undefined
    output.scheduleNote({
      midi: 69,
      on: from,
      off: from + 4000,
      velocity: PLAIN_VELOCITY,
      sound: {
        name: 'sampled',
        set: 'hum',
        mode: 'pitched',
      },
    })
  }

  run(0.2)
  const heard = sink.mono.filter((value) => value !== 0)
  t.true(heard.length > 2000)
  const steady = heard.slice(200, 2200)
  t.true(Math.abs(pitchOf(steady, DEFAULT_SAMPLE_RATE) - 440) < 15)
})

test('a loop note on a set that is not kept plays on the piano', (t) => {
  const { sink, output, run } = streamOutput(
    fakeSamples(sine(330, 0.5, DEFAULT_SAMPLE_RATE, 0.8))
  )
  output.setSound('organ')
  output.onBlock = (from) => {
    output.onBlock = undefined
    output.scheduleNote({
      midi: 60,
      on: from,
      off: from + 4000,
      velocity: PLAIN_VELOCITY,
      sound: {
        name: 'sampled',
        set: 'gone',
        mode: 'pitched',
      },
    })
  }

  run(0.2)
  const heard = sink.mono.filter((value) => value !== 0)
  const steady = heard.slice(200, 2200)
  t.true(Math.abs(pitchOf(steady, DEFAULT_SAMPLE_RATE) - 330) < 15)
})

test('loop notes are got ready on their own sounds', async (t) => {
  const { output } = streamOutput()
  const { instrument } = sampleSet(t, 'pitched')
  const made: number[] = []
  const soundFor = instrument.soundFor.bind(instrument)
  instrument.soundFor = (midi) => {
    made.push(midi)
    return soundFor(midi)
  }

  output.addSampleSet('hum', 'pitched', instrument)
  // The keys play the piano.
  output.prepare([
    { midi: 62, sound: { name: 'sampled', set: 'hum', mode: 'pitched' } },
    64,
  ])
  for (let index = 0; index < 3; index++) {
    // eslint-disable-next-line no-await-in-loop
    await nextTurn()
  }

  t.deepEqual(made, [62])
})

const fxSink = () => {
  const log = { closed: 0 }
  return {
    log,
    sink: {
      send: () => true,
      close() {
        log.closed++
      },
      linked: true,
    },
  }
}

const openWithFx = async (fx: boolean | undefined) => {
  const time = new FakeTime()
  const { sink, log } = fxSink()
  const { output } = await openOutput(fakeSamples(), {
    streamCommand: 'fake-player',
    available: () => true,
    launch: fakeLaunch([true]).launch,
    clock: time.clock,
    timers: time.timers,
    fx,
    fxSink: sink,
  })
  return { output, log }
}

test('with fx, quitting closes the send to tFx', async (t) => {
  const { output, log } = await openWithFx(true)
  t.is(output.kind, 'stream')
  t.is(log.closed, 0)
  output.close()
  t.is(log.closed, 1)
})

test('without fx, no send to tFx is made', async (t) => {
  const { output, log } = await openWithFx(false)
  t.is(output.kind, 'stream')
  output.close()
  t.is(log.closed, 0)
})

test('with fx but no player that streams, the send is closed at once', async (t) => {
  const time = new FakeTime()
  const { sink, log } = fxSink()
  const { output } = await openOutput(fakeSamples(), {
    streamCommand: 'fake-player',
    available: () => true,
    launch: fakeLaunch(['no audio device']).launch,
    clock: time.clock,
    timers: time.timers,
    fx: true,
    fxSink: sink,
  })
  t.is(output.kind, 'silent')
  t.is(log.closed, 1)
})

/**
A sink that keeps what is sent to tFx, with how much of it sounds.
*/
const recordingFx = () => {
  const sent: Float32Array[] = []
  return {
    sent,
    sound: () => sent.some((block) => block.some((value) => value !== 0)),
    sink: {
      send(_time: number, audio: Float32Array) {
        sent.push(new Float32Array(audio))
        return true
      },
      close() {
        // Nothing to close.
      },
      linked: true,
    },
  }
}

const silentFx = async (fx: boolean) => {
  const time = new FakeTime()
  const recording = recordingFx()
  const { output } = await openOutput(fakeSamples(), {
    prefer: 'none',
    clock: time.clock,
    timers: time.timers,
    fx,
    fxSink: recording.sink,
  })
  const run = (seconds: number) => {
    const end = time.time + seconds
    while (time.time < end - 1e-9) {
      time.time = Math.min(end, time.time + 0.005)
      if (output instanceof StreamOutput) {
        output.stream.pump()
      }
    }
  }

  return { output, run, recording }
}

test('with --output none and fx, the notes still go to tFx, and sound stays off', async (t) => {
  const { output, run, recording } = await silentFx(true)
  t.is(output.kind, 'silent')
  t.is(output.name, 'off')
  run(0.3)
  output.noteOn(60)
  run(0.5)
  t.true(recording.sound())
  output.close()
})

test('with --output none and no fx, nothing is mixed or sent', async (t) => {
  const { output, recording } = await silentFx(false)
  t.true(output instanceof SilentOutput)
  t.is(output.name, 'off')
  output.noteOn(60)
  t.is(recording.sent.length, 0)
})

test('holding the send keeps clicks out of tFx and the sound goes on', async (t) => {
  const time = new FakeTime()
  const recording = recordingFx()
  const { output: opened } = await openOutput(fakeSamples(), {
    streamCommand: 'fake-player',
    available: () => true,
    launch: fakeLaunch([true]).launch,
    clock: time.clock,
    timers: time.timers,
    fx: true,
    fxSink: recording.sink,
  })
  const output = opened as StreamOutput
  const run = (seconds: number) => {
    const end = time.time + seconds
    while (time.time < end - 1e-9) {
      time.time = Math.min(end, time.time + 0.005)
      output.stream.pump()
    }
  }

  run(0.3)
  output.holdFx(true)
  const before = recording.sent.length
  output.calibrationEngine.clickAt(output.calibrationEngine.now() + 0.05, true)
  run(0.5)
  // Blocks keep rendering, but none went to tFx.
  t.is(recording.sent.length, before)
  t.false(recording.sound())
  output.holdFx(false)
  output.noteOn(60)
  run(0.5)
  t.true(recording.sent.length > before)
  t.true(recording.sound())
  output.close()
})

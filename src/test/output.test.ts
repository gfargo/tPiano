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
import {
  FileOutput,
  installHint,
  openOutput,
  panFor,
  PLAY_HEADROOM,
  READ_HEADROOM,
  RELEASE_FADE,
  SAMPLE_RATE,
  SilentOutput,
  STARTUP_SECONDS,
  StreamOutput,
  STUCK_SECONDS,
  type NoteSamples,
} from '../audio/output.js'
import { SampleLibrary } from '../audio/samples.js'
import { biggestJump, FakeTime, RecordingSink, sine } from './helpers.js'

const LEAD = 0.03

const fakeSamples = (sound = sine(440, 2, SAMPLE_RATE)): NoteSamples => ({
  file: (midi) => `/samples/${midi}.wav`,
  sound: (midi) => (midi === 99 ? undefined : sound),
})

const streamOutput = (samples = fakeSamples()) => {
  const time = new FakeTime()
  const sink = new RecordingSink()
  const output = new StreamOutput({
    name: 'test',
    sink,
    samples,
    lead: LEAD,
    clock: time.clock,
    timers: time.timers,
  })
  // Move time on in 5 ms steps, as the real pump does.
  const run = (seconds: number) => {
    const end = time.time + seconds
    while (time.time < end - 1e-9) {
      time.time = Math.min(end, time.time + 0.005)
      output.pump()
    }
  }

  return { time, sink, output, run }
}

const firstSound = (samples: number[], from = 0): number =>
  samples.findIndex((value, index) => index >= from && value !== 0)

test('a note is in the stream within the lead time of the key press', (t) => {
  const { time, sink, output, run } = streamOutput()
  run(0.5)
  const pressedAt = time.time
  output.noteOn(60)
  run(0.1)
  const startFrame = firstSound(sink.mono)
  t.true(startFrame > 0)
  const delay = startFrame / SAMPLE_RATE - pressedAt
  // The whole wait inside tPiano is the lead; the old player-per-note path
  // added a process start and a sound device open on top of the player.
  t.true(delay >= 0)
  t.true(delay <= LEAD + (output.limiterDelay + 2) / SAMPLE_RATE, `${delay}`)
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
    delays.push(firstSound(sink.mono, from) / SAMPLE_RATE - pressedAt)
  }

  const spread = Math.max(...delays) - Math.min(...delays)
  t.true(spread <= 1.5 / SAMPLE_RATE, `${spread * 1000} ms`)
})

test('a player that starts reading late does not leave every note late', (t) => {
  const { time, sink, output, run } = streamOutput()
  // A second of audio goes out, but the player has only read a fifth of it.
  run(1)
  output.syncToPlayer({ readSeconds: 0.2 })
  t.true(Math.abs(output.now() - (0.2 + READ_HEADROOM)) < 1e-9)
  // Nothing more goes out until the player has caught up.
  const written = sink.mono.length
  run(0.5)
  t.is(sink.mono.length, written)
  run(0.5)
  // From then on the stream stays a little ahead of the player.
  output.syncToPlayer({ readSeconds: 1.2 })
  const pressedAt = output.now()
  output.noteOn(60)
  run(0.1)
  const delay = firstSound(sink.mono) / SAMPLE_RATE - pressedAt
  t.true(delay >= 0)
  t.true(delay <= LEAD + (output.limiterDelay + 2) / SAMPLE_RATE, `${delay}`)
  t.true(time.time > 2 - 1e-9)
})

test('a player with an empty queue gets the next lead of audio at once', (t) => {
  const { sink, output, run } = streamOutput()
  run(1)
  // The player says its queue is empty: it has read everything written.
  output.syncToPlayer({ queuedBytes: 0 })
  t.true(Math.abs(output.now() - sink.mono.length / SAMPLE_RATE) < 1e-9)
  // A full queue reads as the player being that far behind.
  output.syncToPlayer({ queuedBytes: SAMPLE_RATE * 4 * 0.5 })
  t.true(Math.abs(output.now() - (sink.mono.length / SAMPLE_RATE - 0.5)) < 1e-9)
  run(0.1)
})

test('small differences from the player leave the clock alone', (t) => {
  const { output, run } = streamOutput()
  run(1)
  const before = output.now()
  const inStep = before - READ_HEADROOM
  output.syncToPlayer({ readSeconds: inStep - 0.04 })
  output.syncToPlayer({ readSeconds: inStep + 0.01 })
  t.is(output.now(), before)
  // A player short of audio is caught up at once, a real pile-up drained.
  output.syncToPlayer({ readSeconds: inStep + 0.05 })
  t.true(Math.abs(output.now() - (before + 0.05)) < 1e-9)
  output.syncToPlayer({ readSeconds: inStep - 0.2 })
  t.true(Math.abs(output.now() - (before - 0.2)) < 1e-9)
})

test('a player that reports what it is playing gets headroom past it', (t) => {
  const { sink, output, run } = streamOutput()
  run(1)
  // The player is 0.5 s in, with half a second queued up behind it.
  output.syncToPlayer({ playingSeconds: 0.5 })
  t.true(Math.abs(output.now() - (0.5 + PLAY_HEADROOM)) < 1e-9)
  const written = sink.mono.length
  run(0.3)
  t.is(sink.mono.length, written)
  run(0.2)
  t.true(sink.mono.length > written)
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
  const [sox, ffplay] = streamPlayers('darwin')
  t.true(sox?.args(SAMPLE_RATE, 2).includes('-S'))
  t.false(sox?.args(SAMPLE_RATE, 2).includes('-q'))
  t.true(ffplay?.args(SAMPLE_RATE, 2).includes('-stats'))
})

test('SoX keeps a bigger buffer on macOS, where it also feeds the device', (t) => {
  const bufferOf = (platform: NodeJS.Platform) => {
    const playerArguments =
      streamPlayers(platform)
        .find((player) => player.name === 'sox')
        ?.args(SAMPLE_RATE, 2) ?? []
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
    Math.round((0.2 + LEAD + RELEASE_FADE + 0.01) * SAMPLE_RATE)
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
  const { output, run } = streamOutput(fakeSamples(sine(440, 0.1, SAMPLE_RATE)))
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

test('closing a player that has stopped taking audio stops it at once', (t) => {
  const { sink, output, run } = streamOutput()
  sink.write = () => false
  output.noteOn(60)
  run(0.01)
  output.close()
  t.true(sink.closed)
  t.false(sink.finished)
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

test('prefers a stream player on every platform', (t) => {
  t.deepEqual(
    streamPlayers('darwin').map((player) => player.name),
    ['sox', 'ffplay']
  )
  t.is(streamPlayers('linux')[0]?.name, 'pacat')
  t.is(filePlayers('darwin')[0]?.name, 'afplay')
  t.is(filePlayers('win32')[0]?.name, 'PowerShell')
  t.is(installHint('darwin'), 'brew install sox')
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

test('a stream player that quits at once is reported', async (t) => {
  const { output, problems } = await openOutput(fakeSamples(), {
    streamCommand: 'false',
  })
  t.is(output.kind, 'silent')
  t.is(problems.length, 1)
  t.regex(problems[0]!, /^false didn't start: /v)
})

test('a known player that is missing is called not installed', async (t) => {
  const { output, problems } = await openOutput(fakeSamples(), {
    prefer: 'afplay',
    platform: 'darwin',
  })
  t.is(output.kind, 'silent')
  t.deepEqual(problems, ["afplay isn't installed"])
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
    "banjo isn't a player tPiano knows (try sox, ffplay, afplay, or none)",
  ])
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
  const a4 = library.sound(69, SAMPLE_RATE)
  t.truthy(a4)
  t.true(a4!.length > SAMPLE_RATE)
  t.is(library.sound(69, SAMPLE_RATE), a4)
  t.is(reads, 1)
  t.is(library.file(69), path.join(assets, 'A4.wav'))
})

test('a missing sample is undefined, not a crash', (t) => {
  const library = new SampleLibrary('/nonexistent')
  t.is(library.sound(60, SAMPLE_RATE), undefined)
})

test('a loop note is mixed at its frame and fades out from its release', (t) => {
  const { sink, output, run } = streamOutput()
  const on = 2000
  const off = 6000
  output.onBlock = (from, to) => {
    if (from <= on && on < to) {
      output.scheduleNote(60, on, off)
    }
  }

  run(0.6)
  // The sine starts at zero, so its first sound is one frame in. Everything
  // reaches the player after the limiter's look-ahead.
  const delay = output.limiterDelay
  t.is(firstSound(sink.mono), on + delay + 1)
  const fadeEnd = off + delay + Math.round(RELEASE_FADE * SAMPLE_RATE)
  t.true(
    sink.mono.slice(off + delay - 200, off + delay).some((value) => value !== 0)
  )
  t.true(sink.mono.slice(fadeEnd, fadeEnd + 2000).every((value) => value === 0))
  t.true(biggestJump(sink.mono) < 0.2)
})

test('loop notes never count as the keys being played', (t) => {
  const { output, run } = streamOutput(
    fakeSamples(sine(440, 0.05, SAMPLE_RATE))
  )
  const ended: number[] = []
  output.listen({
    noteEnd(midi) {
      ended.push(midi)
    },
  })
  output.onBlock = (from) => {
    output.onBlock = undefined
    output.scheduleNote(60, from, from + 400)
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
    output.scheduleNote(48, from, from + 100_000)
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

test('the click sounds on its frame', (t) => {
  const { sink, output, run } = streamOutput()
  output.onBlock = (from, to) => {
    if (from <= 3000 && to > 3000) {
      output.scheduleClick(3000, false)
    }
  }

  run(0.3)
  // The click fades in over half a millisecond from silence.
  const start = firstSound(sink.mono) - output.limiterDelay
  t.true(start > 3000 && start < 3005, String(start))
})

test('a new player picks up the stream where the old one stopped', (t) => {
  const { output, run } = streamOutput()
  run(2)
  const next = new RecordingSink()
  output.replacePlayer(next, 'next')
  t.is(output.name, 'next')
  run(0.5)
  // The new player counts from its own start, not the session's.
  output.syncToPlayer({ readSeconds: 0.45 })
  const before = next.left.length
  run(0.2)
  // Audio keeps flowing: the clock didn't jump back two seconds.
  t.true(next.left.length - before > 0.15 * SAMPLE_RATE)
})

test('without a player the output keeps time and writes nothing', (t) => {
  const { output, sink, run } = streamOutput()
  run(0.2)
  const written = sink.left.length
  output.replacePlayer(undefined, 'stopped')
  const { frame } = output
  run(0.5)
  t.is(sink.left.length, written)
  t.true(output.frame - frame > 0.4 * SAMPLE_RATE)
})

const stuckSetup = () => {
  const time = new FakeTime()
  let stuck = 0
  let taking = false
  let drain: (() => void) | undefined
  const output = new StreamOutput({
    name: 'player',
    sink: {
      write: () => taking,
      onDrain(callback) {
        drain = callback
      },
      close() {
        // Nothing to close.
      },
    },
    samples: fakeSamples(),
    lead: LEAD,
    clock: time.clock,
    timers: time.timers,
  })
  output.onStuck = () => {
    stuck++
  }

  const run = (seconds: number, each?: (step: number) => void) => {
    for (let step = 0; step < Math.round(seconds / 0.005); step++) {
      time.time += 0.005
      each?.(step)
      output.pump()
    }
  }

  const startTaking = () => {
    taking = true
    drain?.()
  }

  return {
    output,
    run,
    startTaking,
    stopTaking() {
      taking = false
    },
    stuck: () => stuck,
  }
}

test('a player that never starts reading is reported stuck once', (t) => {
  const { output, run, stuck } = stuckSetup()
  run(STARTUP_SECONDS - 0.5)
  t.is(stuck(), 0)
  run(2)
  t.is(stuck(), 1)
  output.close()
})

test('a player slow to open its sound device is given time', (t) => {
  // SoX on macOS can take a few seconds before it reads anything.
  const { output, run, startTaking, stuck } = stuckSetup()
  run(3)
  startTaking()
  run(5)
  t.is(stuck(), 0)
  output.close()
})

test('a player that stops taking audio after playing is stuck soon', (t) => {
  const { output, run, startTaking, stopTaking, stuck } = stuckSetup()
  startTaking()
  run(1)
  stopTaking()
  run(STUCK_SECONDS - 0.2)
  t.is(stuck(), 0)
  run(0.5)
  t.is(stuck(), 1)
  output.close()
})

test('a player that still reports progress is not stuck', (t) => {
  const { output, run, startTaking, stopTaking, stuck } = stuckSetup()
  startTaking()
  run(1)
  stopTaking()
  let read = 1
  run(4, (step) => {
    if (step % 20 !== 0) {
      return
    }

    read += 0.1
    output.syncToPlayer({ readSeconds: read })
  })
  t.is(stuck(), 0)
  output.close()
})

test('closing while a note rings fades it to silence instead of cutting it', (t) => {
  const { sink, output, run } = streamOutput()
  output.noteOn(60)
  run(0.3)
  output.close()
  t.true(sink.finished, 'the player is left to play the fade')
  t.false(sink.closed)
  const tail = sink.left.slice(-Math.round(0.03 * SAMPLE_RATE))
  // A 440 Hz sine at this level moves at most about 0.05 a sample: no
  // jump past that, and silence at the very end.
  t.true(biggestJump(tail) < 0.06, String(biggestJump(tail)))
  t.true(Math.abs(sink.left.at(-1)!) < 0.002, String(sink.left.at(-1)))
})

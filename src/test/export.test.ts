import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'ava'
import { SampledInstrument } from '@gfargo/tsoundkit/instrument'
import { decodeWav, encodeWav, readWavInfo } from '@gfargo/tsoundkit/wav'
import { SAMPLE_RATE } from '../audio/output.js'
import { SOUNDS } from '../audio/sounds.js'
import {
  BUILT_IN_PIANO,
  exportFormat,
  freeBase,
  loopSeconds,
  loopToWav,
  loopToWavInSlices,
  MAX_WAV_SECONDS,
  renderLoop,
  wavLengthProblem,
  type LoopToExport,
} from '../export.js'
import { BAR_TICKS, PPQ } from '../looper.js'
import { pitchOf, sine } from './helpers.js'

const note = (midi: number, tick: number, length: number, velocity = 96) => ({
  midi,
  tick,
  length,
  velocity,
})

/**
One bar at 120 bpm: two seconds.
*/
const oneBar = (notes: LoopToExport['notes']): LoopToExport => ({
  notes,
  loopTicks: BAR_TICKS,
  tempo: 120,
})

const framesPerTick = (SAMPLE_RATE * 60) / (120 * PPQ)

/**
The first frame either channel isn't silent from `from` on, or -1.
*/
const firstSound = (audio: Float32Array, from = 0) => {
  for (let frame = from; frame < audio.length / 2; frame++) {
    if (audio[frame * 2] !== 0 || audio[frame * 2 + 1] !== 0) {
      return frame
    }
  }

  return -1
}

const peak = (audio: Float32Array, from = 0, to = audio.length / 2) => {
  let loudest = 0
  for (let frame = from; frame < to; frame++) {
    loudest = Math.max(
      loudest,
      Math.abs(audio[frame * 2]!),
      Math.abs(audio[frame * 2 + 1]!)
    )
  }

  return loudest
}

test('a loop lasts its bars at its tempo', (t) => {
  t.is(loopSeconds(oneBar([])), 2)
  t.is(loopSeconds({ loopTicks: BAR_TICKS * 4, tempo: 60 }), 16)
})

test('a WAV may be up to twenty minutes long', (t) => {
  const bars = ((MAX_WAV_SECONDS / 60) * 40) / 4
  t.is(wavLengthProblem({ loopTicks: BAR_TICKS * bars, tempo: 40 }), undefined)
  t.is(
    wavLengthProblem({ loopTicks: BAR_TICKS * (bars + 1), tempo: 40 }),
    'Too long for a WAV file: 21 minutes, and the most is 20'
  )
})

test('an empty loop is the loop of silence', (t) => {
  const audio = renderLoop(oneBar([]), 'piano', BUILT_IN_PIANO)
  t.is(audio.length, 2 * SAMPLE_RATE * 2)
  t.is(peak(audio), 0)
})

test('a note starts on its own frame, from the very first', (t) => {
  const first = renderLoop(oneBar([note(60, 0, PPQ)]), 'piano', BUILT_IN_PIANO)
  t.true(firstSound(first) <= 1)
  const later = renderLoop(
    oneBar([note(60, PPQ, PPQ)]),
    'piano',
    BUILT_IN_PIANO
  )
  const start = Math.round(PPQ * framesPerTick)
  t.true(Math.abs(firstSound(later) - start) <= 1)
})

test('the file ends with the loop, or once the last note has died away', (t) => {
  const loopFrames = 2 * SAMPLE_RATE
  // A short organ note let go well inside the bar.
  const inside = renderLoop(oneBar([note(60, 0, PPQ)]), 'organ', BUILT_IN_PIANO)
  t.is(inside.length / 2, loopFrames)
  // A pad note held to the end of the bar swells away after it.
  const past = renderLoop(
    oneBar([note(60, PPQ * 3, PPQ)]),
    'pad',
    BUILT_IN_PIANO
  )
  t.true(past.length / 2 > loopFrames)
  t.true(peak(past, loopFrames) > 0.01)
  // And is let go by its very end.
  t.true(peak(past, past.length / 2 - 8) < 0.01)
})

test('with a release set, the last note dies away over that long', (t) => {
  const loopFrames = 2 * SAMPLE_RATE
  // An organ note held to the very end of the bar: its own release is 0.05
  // seconds.
  const loop = oneBar([note(60, PPQ * 3, PPQ)])
  const own = renderLoop(loop, 'organ', BUILT_IN_PIANO)
  t.is(own.length / 2, loopFrames + Math.ceil(0.05 * SAMPLE_RATE))
  const long = renderLoop(loop, 'organ', BUILT_IN_PIANO, { release: 1 })
  t.is(long.length / 2, loopFrames + SAMPLE_RATE)
  t.true(peak(long, loopFrames + 0.7 * SAMPLE_RATE) > 0.01)
  t.true(peak(long, long.length / 2 - 8) < 0.01)
})

/**
A sample set of one slice, an A3 hum, pitched across the keys.
*/
const humSet = (sampleRate: number) =>
  new SampledInstrument([{ sound: sine(220, 0.5, sampleRate), note: 57 }], {
    sampleRate,
  })

/**
One channel of interleaved stereo.
*/
const leftOf = (audio: Float32Array) =>
  audio.filter((_, index) => index % 2 === 0)

test('every sound plays, within the limiter', (t) => {
  const loop = oneBar([
    note(48, 0, PPQ * 2, 127),
    note(52, 0, PPQ * 2, 127),
    note(55, 0, PPQ * 2, 127),
    note(60, 0, PPQ * 2, 127),
    note(64, 0, PPQ * 2, 127),
  ])
  const sampled = humSet(SAMPLE_RATE)
  for (const sound of SOUNDS) {
    const audio = renderLoop(loop, sound, BUILT_IN_PIANO, { sampled })
    const loudest = peak(audio)
    t.true(loudest > 0.1, sound)
    t.true(loudest <= 1, sound)
  }
})

test('a harder note is louder, and a low note sits to the left', (t) => {
  const soft = renderLoop(
    oneBar([note(40, 0, PPQ, 40)]),
    'piano',
    BUILT_IN_PIANO
  )
  const hard = renderLoop(
    oneBar([note(40, 0, PPQ, 120)]),
    'piano',
    BUILT_IN_PIANO
  )
  t.true(peak(hard) > peak(soft) * 2)
  let left = 0
  let right = 0
  for (let frame = 0; frame < hard.length / 2; frame++) {
    left += Math.abs(hard[frame * 2]!)
    right += Math.abs(hard[frame * 2 + 1]!)
  }

  t.true(left > right)
})

test('the piano plays from the sample files it is given', (t) => {
  const asked: number[] = []
  const audio = renderLoop(oneBar([note(60, 0, PPQ)]), 'piano', {
    sound(midi, sampleRate) {
      asked.push(midi)
      t.is(sampleRate, SAMPLE_RATE)
      return new Float32Array(100).fill(0.5)
    },
  })
  t.deepEqual(asked, [60])
  t.true(peak(audio) > 0.2)
  // A note whose file is missing is left out.
  const missing = renderLoop(oneBar([note(60, 0, PPQ)]), 'piano', {
    sound: () => undefined,
  })
  t.is(peak(missing), 0)
})

test('the sampled sound plays its set at each key’s pitch', (t) => {
  const audio = renderLoop(
    oneBar([note(69, 0, PPQ)]),
    'sampled',
    BUILT_IN_PIANO,
    {
      sampled: humSet(SAMPLE_RATE),
    }
  )
  const heard = leftOf(audio).slice(200, 2200)
  t.true(Math.abs(pitchOf(heard, SAMPLE_RATE) - 440) < 15)
  // Without a set the sampled sound plays nothing.
  const without = renderLoop(
    oneBar([note(69, 0, PPQ)]),
    'sampled',
    BUILT_IN_PIANO
  )
  t.is(peak(without), 0)
})

test('a sampled note with a loop rings for as long as it is held', (t) => {
  const looping = new SampledInstrument(
    [
      {
        sound: sine(220, 0.5, SAMPLE_RATE),
        note: 57,
        loop: { start: 2000, end: 10_000 },
      },
    ],
    { sampleRate: SAMPLE_RATE }
  )
  // Held for four beats, four times as long as the slice.
  const held = oneBar([note(69, 0, PPQ * 4)])
  const audio = leftOf(
    renderLoop(held, 'sampled', BUILT_IN_PIANO, { sampled: looping })
  )
  const heldUntil = Math.round(SAMPLE_RATE * 2)
  const late = audio.slice(heldUntil - 2200, heldUntil - 200)
  t.true(peak(late) > 0.1)
  t.true(Math.abs(pitchOf(late, SAMPLE_RATE) - 440) < 15)
  // Then it fades with the release.
  const sounding = audio.findLastIndex((value) => Math.abs(value) > 1e-3)
  t.true(sounding < heldUntil + SAMPLE_RATE * 0.5)
  // Without the loop the same note stops when its slice runs out.
  const once = leftOf(
    renderLoop(held, 'sampled', BUILT_IN_PIANO, {
      sampled: humSet(SAMPLE_RATE),
    })
  )
  t.true(once.findLastIndex((value) => Math.abs(value) > 1e-3) < heldUntil / 2)
})

test('a set loaded at another rate is played at the render’s', (t) => {
  const audio = renderLoop(
    oneBar([note(69, 0, PPQ)]),
    'sampled',
    BUILT_IN_PIANO,
    {
      sampled: humSet(44_100),
    }
  )
  const heard = leftOf(audio).slice(200, 2200)
  t.true(Math.abs(pitchOf(heard, SAMPLE_RATE) - 440) < 15)
  // Still about a quarter of a second, as at its own rate.
  const sounding = leftOf(audio).findLastIndex(
    (value) => Math.abs(value) > 1e-3
  )
  t.true(Math.abs(sounding / SAMPLE_RATE - 0.25) < 0.03)
})

test('the WAV file is the render, as 16-bit stereo', (t) => {
  // Longer than a second, so it's written in more than one slice.
  const loop: LoopToExport = {
    notes: [note(60, 0, PPQ), note(67, PPQ * 5, PPQ * 2)],
    loopTicks: BAR_TICKS * 2,
    tempo: 120,
  }
  const wav = loopToWav(loop, 'electric-piano', BUILT_IN_PIANO)
  const audio = renderLoop(loop, 'electric-piano', BUILT_IN_PIANO)
  t.deepEqual(wav, encodeWav(audio, SAMPLE_RATE, 2))
  const info = readWavInfo(wav)
  t.is(info.sampleRate, SAMPLE_RATE)
  t.is(info.channels, 2)
  t.is(info.bitsPerSample, 16)
  t.true(info.seconds >= 4)
  t.true(decodeWav(wav).data.some((value) => value !== 0))
})

test('written in slices, the WAV is the same, and other work goes on between', async (t) => {
  const loop: LoopToExport = {
    notes: [note(60, 0, PPQ), note(64, PPQ * 4, PPQ)],
    loopTicks: BAR_TICKS * 2,
    tempo: 120,
  }
  let pauses = 0
  const sliced = await loopToWavInSlices(loop, 'organ', BUILT_IN_PIANO, {
    async pause() {
      pauses++
    },
  })
  t.deepEqual(sliced, loopToWav(loop, 'organ', BUILT_IN_PIANO))
  t.true(pauses > 4)
})

test('only .wav and .mid files are written', (t) => {
  t.is(exportFormat('loop.wav'), 'wav')
  t.is(exportFormat('Loop.WAV'), 'wav')
  t.is(exportFormat('/a/b/loop.mid'), 'mid')
  t.is(exportFormat('loop.midi'), undefined)
  t.is(exportFormat('loop.mp3'), undefined)
  t.is(exportFormat('loop'), undefined)
  t.is(exportFormat('wav'), undefined)
})

test('a free name has neither a MIDI nor a WAV file yet', (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'tpiano-export-'))
  try {
    const extensions = ['.mid', '.wav']
    t.is(freeBase(directory, 'tpiano-loop', extensions), 'tpiano-loop')
    fs.writeFileSync(path.join(directory, 'tpiano-loop.wav'), '')
    t.is(freeBase(directory, 'tpiano-loop', extensions), 'tpiano-loop-2')
    fs.writeFileSync(path.join(directory, 'tpiano-loop-2.mid'), '')
    t.is(freeBase(directory, 'tpiano-loop', extensions), 'tpiano-loop-3')
  } finally {
    fs.rmSync(directory, { recursive: true, force: true })
  }
})

test('each note is rendered on the sound it was played on', (t) => {
  const padNote = { ...note(60, 0, PPQ), sound: { name: 'pad' as const } }
  const plain = oneBar([note(60, 0, PPQ)])
  // A note that kept its sound plays it, whatever the keys play now.
  t.deepEqual(
    renderLoop(oneBar([padNote]), 'organ', BUILT_IN_PIANO),
    renderLoop(plain, 'pad', BUILT_IN_PIANO)
  )
  // The same key on two sounds plays both.
  const both = renderLoop(
    oneBar([padNote, ...plain.notes]),
    'organ',
    BUILT_IN_PIANO
  )
  const organ = renderLoop(plain, 'organ', BUILT_IN_PIANO)
  t.notDeepEqual(both, organ)
  t.true(peak(both) > peak(organ) * 0.5)
})

test('a note on a sample set plays that set, or the piano when it is gone', (t) => {
  const humNote = {
    ...note(69, 0, PPQ),
    sound: { name: 'sampled' as const, set: 'hum', mode: 'pitched' as const },
  }
  const loop = oneBar([humNote])
  const hum = humSet(SAMPLE_RATE)
  const audio = renderLoop(loop, 'piano', BUILT_IN_PIANO, {
    sets: (set, mode) =>
      set === 'hum' && mode === 'pitched' ? hum : undefined,
  })
  const heard = leftOf(audio).slice(200, 2200)
  t.true(Math.abs(pitchOf(heard, SAMPLE_RATE) - 440) < 15)
  const plain = oneBar([note(69, 0, PPQ)])
  t.deepEqual(
    renderLoop(loop, 'organ', BUILT_IN_PIANO),
    renderLoop(plain, 'piano', BUILT_IN_PIANO)
  )
})

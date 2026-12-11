#!/usr/bin/env node
/**
 Generates assets/piano-sounds/*.wav, one file per key of an 88-key piano
 (A0 to C8), with no dependencies.
 
 Each note is a small additive synth: a handful of slightly stretched
 harmonics (real piano strings are a little inharmonic), each decaying faster
 than the one below it, a soft hammer click at the start, and a short fade at
 the end so the sound never stops on a pop.
 
 node scripts/generate-notes.mjs
 */
import { Buffer } from 'node:buffer'
import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

const SAMPLE_RATE = 22_050
const PEAK = 0.55
const NOTE_NAMES = [
  'C',
  'C#',
  'D',
  'D#',
  'E',
  'F',
  'F#',
  'G',
  'G#',
  'A',
  'A#',
  'B',
]

const outputDirectory = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  'assets',
  'piano-sounds'
)

const fileName = (midi) =>
  `${NOTE_NAMES[midi % 12].replace('#', 'sharp')}${Math.floor(midi / 12) - 1}.wav`

const frequency = (midi) => 440 * 2 ** ((midi - 69) / 12)

// Small deterministic PRNG so regenerating gives identical files.
const random = (() => {
  let seed = 0x9e_37_79_b9
  return () => {
    seed ^= seed << 13
    seed ^= seed >>> 17
    seed ^= seed << 5
    return ((seed >>> 0) / 0xff_ff_ff_ff) * 2 - 1
  }
})()

const synthesize = (midi) => {
  const f0 = frequency(midi)
  const position = (midi - 21) / 87 // 0 = A0, 1 = C8
  const seconds = 3.2 - position * 1.8
  const length = Math.round(seconds * SAMPLE_RATE)
  const samples = new Float64Array(length)

  // Low strings ring longer and are richer in overtones.
  const baseDecay = 0.35 + (1 - position) ** 1.5 * 1.6
  const harmonics = Math.max(2, Math.round(10 - position * 7))
  const inharmonicity = 0.0001 + position * 0.0008

  for (let h = 1; h <= harmonics; h++) {
    const f = h * f0 * Math.sqrt(1 + inharmonicity * h * h)
    if (f >= SAMPLE_RATE * 0.45) {
      break
    }

    const amplitude = 1 / h ** (1.1 + position * 0.8)
    const decay = baseDecay / (1 + 0.5 * (h - 1))
    const phase = random() * Math.PI
    const step = (2 * Math.PI * f) / SAMPLE_RATE
    for (let index = 0; index < length; index++) {
      const t = index / SAMPLE_RATE
      samples[index] +=
        amplitude * Math.exp(-t / decay) * Math.sin(step * index + phase)
    }
  }

  // Hammer: a few milliseconds of low-passed noise.
  const hammerLength = Math.round(0.012 * SAMPLE_RATE)
  let smoothed = 0
  for (let index = 0; index < hammerLength; index++) {
    smoothed += (random() - smoothed) * 0.25
    samples[index] += smoothed * 0.25 * (1 - index / hammerLength)
  }

  // Attack and tail envelopes.
  const attack = Math.round(0.003 * SAMPLE_RATE)
  const fade = Math.round(0.04 * SAMPLE_RATE)
  for (let index = 0; index < attack; index++) {
    samples[index] *= index / attack
  }

  for (let index = 0; index < fade; index++) {
    samples[length - 1 - index] *= index / fade
  }

  let peak = 0
  for (const value of samples) {
    peak = Math.max(peak, Math.abs(value))
  }

  const gain = (PEAK / peak) * 32_767
  const pcm = Buffer.alloc(length * 2)
  for (let index = 0; index < length; index++) {
    pcm.writeInt16LE(Math.round(samples[index] * gain), index * 2)
  }

  return pcm
}

const wavFile = (pcm) => {
  const header = Buffer.alloc(44)
  header.write('RIFF', 0)
  header.writeUInt32LE(36 + pcm.length, 4)
  header.write('WAVE', 8)
  header.write('fmt ', 12)
  header.writeUInt32LE(16, 16) // PCM chunk size
  header.writeUInt16LE(1, 20) // PCM
  header.writeUInt16LE(1, 22) // Mono
  header.writeUInt32LE(SAMPLE_RATE, 24)
  header.writeUInt32LE(SAMPLE_RATE * 2, 28) // Byte rate
  header.writeUInt16LE(2, 32) // Block align
  header.writeUInt16LE(16, 34) // Bits per sample
  header.write('data', 36)
  header.writeUInt32LE(pcm.length, 40)
  return Buffer.concat([header, pcm])
}

fs.mkdirSync(outputDirectory, { recursive: true })
for (const file of fs.readdirSync(outputDirectory)) {
  if (file.endsWith('.wav')) {
    fs.rmSync(path.join(outputDirectory, file))
  }
}

for (let midi = 21; midi <= 108; midi++) {
  fs.writeFileSync(
    path.join(outputDirectory, fileName(midi)),
    wavFile(synthesize(midi))
  )
}

console.log(
  `Wrote 88 notes to ${path.relative(process.cwd(), outputDirectory)}`
)

import { NOTE_NAMES } from './notes.js'

/**
A chord's notes as semitones above its root, within one octave, and how to
write it after the root's name.
*/
type ChordShape = {
  readonly steps: readonly number[]
  readonly symbol: string
  /**
  How a triad in root position is written in words, as "C major".
  */
  readonly words?: string
}

/**
The chords tPiano names, most common first: when the same notes make more
than one chord, the one whose root is in the bass wins, then the first here.
*/
const SHAPES: readonly ChordShape[] = [
  { steps: [0, 4, 7], symbol: '', words: 'major' },
  { steps: [0, 3, 7], symbol: 'm', words: 'minor' },
  { steps: [0, 4, 7, 10], symbol: '7' },
  { steps: [0, 3, 7, 10], symbol: 'm7' },
  { steps: [0, 4, 7, 11], symbol: 'maj7' },
  { steps: [0, 3, 6], symbol: 'dim' },
  { steps: [0, 4, 8], symbol: 'aug' },
  { steps: [0, 5, 7], symbol: 'sus4' },
  { steps: [0, 2, 7], symbol: 'sus2' },
  { steps: [0, 3, 6, 10], symbol: 'm7b5' },
  { steps: [0, 3, 6, 9], symbol: 'dim7' },
  { steps: [0, 4, 7, 9], symbol: '6' },
  { steps: [0, 3, 7, 9], symbol: 'm6' },
  { steps: [0, 5, 7, 10], symbol: '7sus4' },
  { steps: [0, 3, 7, 11], symbol: 'm(maj7)' },
  { steps: [0, 4, 8, 10], symbol: '7#5' },
  { steps: [0, 2, 4, 7], symbol: 'add9' },
  { steps: [0, 2, 3, 7], symbol: 'm(add9)' },
  { steps: [0, 2, 4, 7, 10], symbol: '9' },
  { steps: [0, 2, 3, 7, 10], symbol: 'm9' },
  { steps: [0, 2, 4, 7, 11], symbol: 'maj9' },
  // Sevenths played without their fifth, as pianists often voice them.
  { steps: [0, 4, 10], symbol: '7' },
  { steps: [0, 3, 10], symbol: 'm7' },
  { steps: [0, 4, 11], symbol: 'maj7' },
]

/**
Two different notes, by the semitones from the lower one up to the higher,
within an octave.
*/
const INTERVALS = [
  'octave',
  'minor 2nd',
  'major 2nd',
  'minor 3rd',
  'major 3rd',
  'perfect 4th',
  'tritone',
  'perfect 5th',
  'minor 6th',
  'major 6th',
  'minor 7th',
  'major 7th',
] as const

const pitchClass = (midi: number): number => ((midi % 12) + 12) % 12

const sameSteps = (a: readonly number[], b: readonly number[]): boolean =>
  a.length === b.length && a.every((step, index) => step === b[index])

/**
What the notes sounding together make, for the header: a chord such as
"C major", "Am7" or "G7/B", or for two notes the interval between them,
such as "perfect 5th". Nothing for one note, or for notes that make no chord
tPiano knows.
*/
export const chordName = (notes: readonly number[]): string | undefined => {
  if (notes.length < 2) {
    return undefined
  }

  const bass = pitchClass(Math.min(...notes))
  const classes = [...new Set(notes.map((midi) => pitchClass(midi)))]
  if (classes.length < 3) {
    const top = classes.find((other) => other !== bass) ?? bass
    return INTERVALS[pitchClass(top - bass)]
  }

  let best: { root: number; shape: ChordShape; rank: number } | undefined
  for (const root of classes) {
    const steps = classes
      .map((other) => pitchClass(other - root))
      .toSorted((a, b) => a - b)
    const index = SHAPES.findIndex((shape) => sameSteps(shape.steps, steps))
    if (index === -1) {
      continue
    }

    // A chord with its root in the bass beats any slash chord.
    const rank = index + (root === bass ? 0 : SHAPES.length)
    if (best === undefined || rank < best.rank) {
      best = { root, shape: SHAPES[index]!, rank }
    }
  }

  if (best === undefined) {
    return undefined
  }

  const root = NOTE_NAMES[best.root]!
  if (best.root === bass) {
    return best.shape.words === undefined
      ? `${root}${best.shape.symbol}`
      : `${root} ${best.shape.words}`
  }

  return `${root}${best.shape.symbol}/${NOTE_NAMES[bass]!}`
}

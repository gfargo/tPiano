/**
 The readme's screenshots, taken by tsoundkit-shots (yarn screenshots).
 Each scene: name (name.svg, or name.gif filmed frame by frame), size
 [columns, rows], args, keys ('a', 'S-a', '+a'/'-a' held with kitty, 250 ms,
 'frame:N'), and wait, start, kitty, files, sound, trim, title. See
 tSoundKit's readme for the whole list.
 */
export const APP = 'tpiano'
export const OUTPUT = 'docs/screenshots'

// A loop kept from last time, for the looper shot: two bars at 96 bpm in two
// layers, a C major arpeggio and a bass line. 96 ticks to the beat.
const DEMO_LOOP = {
  version: 1,
  ticksPerQuarter: 96,
  tempo: 96,
  quantize: 'off',
  click: true,
  bars: 2,
  layers: [
    [60, 64, 67, 72, 67, 64, 65, 69, 72, 77, 72, 69].map((midi, index) => ({
      midi,
      tick: index * 64,
      length: 56,
      velocity: index % 3 === 0 ? 120 : 80,
    })),
    [
      { midi: 48, tick: 0, length: 360, velocity: 80 },
      { midi: 55, tick: 384, length: 360, velocity: 80 },
    ],
  ],
}

// Keys for a GIF: press each key, show a frame for `ms`, and let it go.
const play = (keys, ms) => [
  ...keys.map((key) => `+${key}`),
  `frame:${ms}`,
  ...keys.map((key) => `-${key}`),
]

export const SCENES = [
  {
    name: 'demo.gif',
    size: [80, 12],
    kitty: true,
    args: ['--fresh'],
    keys: [
      'frame:900',
      // A short melody.
      ...['d', 'f', 'g', 'g', 'f', 'd', 's', 'a'].flatMap((key) =>
        play([key], 260)
      ),
      'frame:400',
      // C, F and G major.
      ...play(['a', 'd', 'g'], 800),
      ...play(['f', 'h', 'k'], 800),
      ...play(['g', 'j', 'l'], 800),
      ...play(['a', 'd', 'g'], 900),
      'frame:400',
      // An arpeggio with the pedal (N) down.
      '+n',
      ...['a', 'd', 'g', 'k', 'g', 'd'].flatMap((key) => play([key], 220)),
      'frame:700',
      '-n',
      'frame:400',
      // A run an octave higher.
      'x',
      'frame:500',
      ...['a', 's', 'd', 'f', 'g', 'h', 'j', 'k'].flatMap((key) =>
        play([key], 160)
      ),
      'frame:1200',
    ],
  },
  {
    name: 'octaves.gif',
    size: [148, 12],
    kitty: true,
    args: ['--fresh'],
    keys: [
      'frame:1000',
      'Right',
      'frame:800',
      'Right',
      'frame:900',
      'z',
      'frame:600',
      'z',
      'frame:900',
      ...['a', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l'].flatMap((key) =>
        play([key], 200)
      ),
      'x',
      'frame:500',
      ...['a', 's', 'd', 'f', 'g', 'h', 'j', 'k'].flatMap((key) =>
        play([key], 200)
      ),
      'frame:1500',
    ],
  },
  {
    name: 'held-chord',
    size: [80, 12],
    kitty: true,
    args: ['--fresh'],
    keys: ['+a', '+d', '+g'],
    wait: 250,
  },
  {
    name: 'sustain-pedal',
    size: [114, 12],
    kitty: true,
    args: ['--fresh', '--octaves', '3'],
    keys: ['+n', 'a', 60, 'f', 60, 'h', 60, 'k', 60, '+;'],
    wait: 250,
  },
  {
    name: 'four-octaves',
    size: [148, 12],
    kitty: true,
    args: ['--fresh', '--octave', '2', '--octaves', '4'],
    keys: [],
    wait: 300,
  },
  {
    name: 'estimated-mode',
    size: [80, 12],
    kitty: false,
    args: ['--fresh'],
    keys: ['g'],
    wait: 150,
  },
  {
    name: 'looper',
    size: [78, 14],
    kitty: true,
    files: { 'config/tpiano/loop.json': DEMO_LOOP },
    args: ['--last-loop'],
    keys: ['Space', 1500, 'Enter', 500, '+a', 300, '+d', 300, '+g'],
    wait: 300,
  },
  {
    name: 'help-screen',
    size: [80, 30],
    kitty: true,
    args: ['--fresh'],
    keys: ['a', 'S-/'],
    wait: 300,
  },
  {
    name: 'calibrate',
    size: [80, 10],
    kitty: true,
    args: ['--calibrate'],
    keys: [3000, 'Space', 650, 'Space', 650, 'Space'],
    wait: 200,
  },
  {
    name: 'help',
    title: 'tpiano --help',
    // Wide enough that no line wraps, then cut down to the text.
    size: [200, 140],
    // --help is read only on its own, so this one goes without --stream.
    sound: false,
    trim: true,
    args: ['--help'],
    keys: [],
    wait: 800,
  },
]

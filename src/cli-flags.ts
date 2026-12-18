/**
The flags tPiano reads, as meow takes them. The launch check in bin.ts reads
the same list, so a yes/no flag never takes the word after it as its value
there either. Kept free of imports: bin.ts loads it before React.
*/
export const FLAGS = {
  octave: { type: 'number', shortFlag: 'o' },
  octaves: { type: 'number' },
  mute: { type: 'boolean', shortFlag: 'm' },
  tempo: { type: 'number', shortFlag: 't' },
  beatsPerBar: { type: 'number' },
  quantize: { type: 'string' },
  click: { type: 'boolean' },
  undo: { type: 'number' },
  roll: { type: 'string' },
  sound: { type: 'string' },
  slices: { type: 'string' },
  sliceMode: { type: 'string' },
  output: { type: 'string' },
  stream: { type: 'string' },
  player: { type: 'string' },
  latency: { type: 'number' },
  calibrate: { type: 'boolean', default: false },
  sync: { type: 'boolean', default: false },
  fx: { type: 'boolean', default: true },
  lastLoop: { type: 'boolean', default: false },
  fresh: { type: 'boolean', default: false },
  force: { type: 'boolean', default: false },
} as const

/**
What the launch check in bin.ts needs to know: `export` writes a file and
exits, so it works in a script, and --help and --version print only alone.
*/
export const LAUNCH = {
  name: 'tpiano',
  plainCommands: ['export'],
  // Yes/no flags such as --sync never take the next word as a value.
  flags: FLAGS,
  // The CLI reads --help and --version only when they come alone.
  printFlagsAlone: true,
} as const

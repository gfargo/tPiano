/**
The rates tPiano can mix at, which the sampleRate setting and --sample-rate
take. Every note is made at the rate it is mixed at, so a higher rate has
more highs: 22,050 Hz has nothing above about 10 kHz.
*/
export const SAMPLE_RATES = [22_050, 44_100, 48_000] as const

export type SampleRate = (typeof SAMPLE_RATES)[number]

export const isSampleRate = (value: number): value is SampleRate =>
  (SAMPLE_RATES as readonly number[]).includes(value)

/**
The rate tPiano mixes at unless the settings say otherwise: the rate the
other apps and tFx mix at. Stream players convert it to whatever the sound
card wants.
*/
export const DEFAULT_SAMPLE_RATE: SampleRate = 44_100

/**
The default rate, by its old name, for code that mixes tPiano's notes
itself, such as the web demo.

@deprecated Use DEFAULT_SAMPLE_RATE, or the output's own `sampleRate`.
*/
export const SAMPLE_RATE = DEFAULT_SAMPLE_RATE

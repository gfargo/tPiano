import type { SampledInstrument } from '@gfargo/tsoundkit/instrument'
import type { SampleMode } from './sample-sets.js'
import { SOUND_LABELS, SOUND_PROGRAMS, type SoundName } from './sounds.js'

/**
The sound a loop note was played on, which it keeps: one of tPiano's own,
or a sample set by its name and how the keys played it. V and I change what
the keys play from then on; notes already in the loop keep theirs.
*/
export type NoteSound =
  | { readonly name: Exclude<SoundName, 'sampled'> }
  | {
      readonly name: 'sampled'
      readonly set: string
      readonly mode: SampleMode
    }

/**
The sound the keys play now, as a loop note keeps it: the sampled sound
with the set it plays. Undefined for the sampled sound with no set, which
plays nothing.
*/
export const noteSoundOf = (
  name: SoundName,
  sampled?: { readonly name: string; readonly mode: SampleMode }
): NoteSound | undefined => {
  if (name !== 'sampled') {
    return { name }
  }

  return sampled === undefined
    ? undefined
    : { name, set: sampled.name, mode: sampled.mode }
}

/**
A sample set as one key, for keeping the sets a loop plays.
*/
export const setKey = (set: string, mode: SampleMode): string =>
  `sampled ${mode} ${set}`

/**
One key for each sound: two notes on the same key play the same way.
*/
export const soundKey = (sound: NoteSound): string =>
  sound.name === 'sampled' ? setKey(sound.set, sound.mode) : sound.name

/**
What messages call a sound: a sample set by its name.
*/
export const soundText = (sound: NoteSound): string =>
  sound.name === 'sampled'
    ? `the sample set "${sound.set}"`
    : `the ${SOUND_LABELS[sound.name]}`

/**
The General MIDI program a sound is saved with. A MIDI file can't carry a
sample set, so the piano stands in for one.
*/
export const soundProgram = (sound: NoteSound): number =>
  SOUND_PROGRAMS[sound.name]

/**
The sounds `notes` are played on, each once, in the order they were first
played. A note without a sound of its own, from a loop kept before notes
kept theirs, plays on `selected`.
*/
export const soundsOf = (
  notes: Iterable<{ readonly sound?: NoteSound }>,
  selected: NoteSound | undefined
): NoteSound[] => {
  const seen = new Set<string>()
  const sounds: NoteSound[] = []
  for (const note of notes) {
    const sound = note.sound ?? selected
    if (!sound || seen.has(soundKey(sound))) {
      continue
    }

    seen.add(soundKey(sound))
    sounds.push(sound)
  }

  return sounds
}

/**
Finds a loaded sample set by its name and how it plays.
*/
export type SetLookup = (
  set: string,
  mode: SampleMode
) => SampledInstrument | undefined

/**
A sound ready to play: the sound, and for the sampled sound the set.
*/
export type PlayedSound = {
  readonly name: SoundName
  readonly sampled?: SampledInstrument
}

/**
What a loop note plays: its own sound, or `selected` for a note that has
none. A sample set that isn't loaded, because it has gone since the loop
was kept, plays on the piano, and `missing` names it.
*/
export const playedSound = (
  sound: NoteSound | undefined,
  selected: PlayedSound,
  sets: SetLookup
): PlayedSound & { readonly missing?: string } => {
  if (sound === undefined) {
    return selected
  }

  if (sound.name !== 'sampled') {
    return { name: sound.name }
  }

  const instrument = sets(sound.set, sound.mode)
  return instrument
    ? { name: 'sampled', sampled: instrument }
    : { name: 'piano', missing: sound.set }
}

/**
The sample sets `notes` play, each once, by name and mode.
*/
export const setsOf = (
  notes: Iterable<{ readonly sound?: NoteSound }>
): Array<{ set: string; mode: SampleMode }> =>
  soundsOf(notes, undefined)
    .filter((sound) => sound.name === 'sampled')
    .map((sound) => ({ set: sound.set, mode: sound.mode }))

/**
The sounds a loop plays, for a message: `the pad`, `the pad and the piano`,
`the organ, the pad and the sample set "drums"`.
*/
export const soundsText = (sounds: readonly NoteSound[]): string => {
  const texts = sounds.map((sound) => soundText(sound))
  return texts.length <= 1
    ? (texts[0] ?? 'the piano')
    : `${texts.slice(0, -1).join(', ')} and ${texts.at(-1)!}`
}

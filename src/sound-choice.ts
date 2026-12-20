import { installHint } from '@gfargo/tsoundkit/players'
import { SilentOutput, type NoteOutput } from './audio/output.js'
import type { SampleSource } from './audio/sample-sets.js'
import { SOUND_LABELS, type SoundName } from './audio/sounds.js'

/*
The sound the keys play, which V moves on and ` picks a sample set for: what
it starts on, what messages call it, and why it can't change.
*/

/**
Why V can't change the sound: a player that plays the piano's sample files
has only the piano, and without a player there's no sound to change.
*/
export const otherSoundsText = (output: NoteOutput): string => {
  if (output.kind === 'silent') {
    if (output.name === 'off') {
      return "Sound is off (--output none), so there's no sound to change"
    }

    const reason = output instanceof SilentOutput ? output.reason : undefined
    return `No sound player, so there's no sound to change. ${
      reason ?? installHint('tPiano')
    }`
  }

  return `${output.name} plays only the piano. ${installHint("tPiano's other sounds")}`
}

/**
Why the sound tPiano was asked to start with can't play, if it can't.
Without a player the start's notice already says why there's no sound.
*/
export const soundMissing = (
  wanted: SoundName | undefined,
  output: NoteOutput
): string | undefined =>
  wanted === undefined ||
  wanted === 'piano' ||
  output.setSound !== undefined ||
  output.kind === 'silent'
    ? undefined
    : otherSoundsText(output)

/**
The sound the keys start on: the one asked for, unless the player has only
the piano, which plays its files as they are, or it's the sampled sound
with no set to play.
*/
export const startingSound = (
  wanted: SoundName | undefined,
  output: NoteOutput,
  sampled: SampleSource | undefined
): SoundName =>
  wanted === undefined ||
  output.setSound === undefined ||
  (wanted === 'sampled' && sampled === undefined)
    ? 'piano'
    : wanted

/**
The sample set playing now, if the sampled sound is.
*/
export const playingSet = (
  sound: SoundName,
  sampled: SampleSource | undefined
): string | undefined => (sound === 'sampled' ? sampled?.name : undefined)

/**
What messages call a sound: a sample set by its name.
*/
export const soundLabel = (
  sound: SoundName,
  sampled: SampleSource | undefined
): string =>
  sound === 'sampled' && sampled
    ? `${sampled.name} (sampled, ${sampled.mode})`
    : SOUND_LABELS[sound]

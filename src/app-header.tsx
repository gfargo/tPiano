import React from 'react'
import { copyTitle } from '@gfargo/tsoundkit/copies'
import { NOTE_EDIT_HINTS } from '@gfargo/tsoundkit/note-edit'
import { cellWidth } from '@gfargo/tsoundkit/text'
import {
  fxPart,
  headerParts,
  soundPart,
  type HeaderPart,
} from '@gfargo/tsoundkit/header'
import { Box, Text } from '@gfargo/tsoundkit/ink'
import { midiPart } from '@gfargo/tsoundkit/midi-input'
import { keyPart } from '@gfargo/tsoundkit/scales'
import { syncPart, type SyncShown } from '@gfargo/tsoundkit/sync'
import type { NoteOutput } from './audio/output.js'
import { SOUND_LABELS, type SoundName } from './audio/sounds.js'
import { pickerFooter, type PickerState } from './components/sample-picker.js'
import { footerText } from './keys.js'
import { noteLabel } from './notes.js'
import { SYNC_APP } from './sync.js'

/*
The lines around the keyboard: the header, with the chord at its right, the
line of notes playing under the keys, and the line under everything.
*/

/**
A take being recorded with C: waiting for its first note, or under way.
*/
export type Taking = 'off' | 'waiting' | 'recording'

type PlayingLineProps = {
  readonly notes: readonly number[]
  /**
  Playable notes past the keyboard's right edge.
  */
  readonly pastEdge: readonly number[]
}

/**
Columns the chord name takes at the right of the header, with its gap.
*/
export const chordWidth = (chord: string | undefined): number =>
  chord === undefined ? 0 : cellWidth(chord) + 2

/**
What the held notes make, at the right of the header, where it never moves
the rest of the line. Nothing for one note.
*/
export function ChordName({ chord }: { readonly chord: string | undefined }) {
  return chord === undefined ? null : (
    <Box flexShrink={0} marginLeft={2}>
      <Text bold>{chord}</Text>
    </Box>
  )
}

/**
The notes sounding now. Notes past the right edge are marked, so a narrow
window doesn't leave the player guessing what L, ; and ' just played.
*/
export function PlayingLine({ notes, pastEdge }: PlayingLineProps) {
  const offScreen = notes.filter((midi) => pastEdge.includes(midi))
  const labels = notes.map(
    (midi) => `${noteLabel(midi)}${offScreen.includes(midi) ? '›' : ''}`
  )
  return (
    <Text wrap="truncate-end">
      <Text bold>{labels.length > 0 ? labels.join(' ') : ' '}</Text>
      {offScreen.length > 0 ? (
        <Text dimColor>{'  › off screen to the right'}</Text>
      ) : null}
    </Text>
  )
}

const footer = (width: number): string => {
  const { full, narrow } = footerText()
  return width >= full.length ? full : narrow
}

const editFooter = (width: number): string =>
  NOTE_EDIT_HINTS.find((text) => cellWidth(text) <= width) ??
  NOTE_EDIT_HINTS.at(-1)!

/**
The line under everything: the picker's keys, the help's, or the piano's.
*/
export const bottomLine = ({
  picker,
  helpFooter,
  editing = false,
  width,
}: {
  readonly picker: PickerState | undefined
  /**
  The help's footer, while it is open.
  */
  readonly helpFooter: string | undefined
  /**
  Whether the loop's notes are being edited.
  */
  readonly editing?: boolean
  readonly width: number
}): string =>
  picker
    ? pickerFooter(picker, width)
    : (helpFooter ?? (editing ? editFooter(width) : footer(width)))

/**
Shorter names for the sounds, for a narrow header.
*/
const SHORT_LABELS: Record<SoundName, string> = {
  ...SOUND_LABELS,
  'grand-piano': 'grand',
  'electric-piano': 'e-piano',
  'felt-piano': 'felt',
  'reed-piano': 'reed',
  harpsichord: 'harpsi',
  vibraphone: 'vibes',
}

type HeaderOptions = {
  readonly octave: number
  readonly sustain: boolean
  readonly taking: Taking
  readonly sound: SoundName
  /**
  The sample set the sampled sound plays.
  */
  readonly sampled?: { readonly name: string }
  readonly muted: boolean
  /**
  Whether the keys go to tFx, which M can hold even with sound off.
  */
  readonly sends?: boolean
  /**
  The player, which the header names only when something is wrong with it.
  */
  readonly output: Pick<NoteOutput, 'kind' | 'name' | 'soundState'>
  /**
  The MIDI devices that play the piano, by name.
  */
  readonly midi?: readonly string[]
  /**
  The other app in the jam that they play now, if one does.
  */
  readonly playingOn?: string | undefined
  /**
  What tFx says of tPiano's strip while it is linked.
  */
  readonly fx?: Parameters<typeof fxPart>[0]
  /**
  How tPiano is linked with --sync, if it is, and whether it can play at the
  grid's tempo.
  */
  readonly sync?: { link: SyncShown; inTime?: boolean }
}

/**
The header's parts. It shows only what is unusual: the octave always, the
pedal only while it's down, a take being recorded, a sound other than the
piano, mute, and the player only when there's something wrong with it,
which is never left out. Where they don't all fit, the tFx link goes
first, then the MIDI keyboard's name, then the sync status shortens and goes, then the sound takes its
short name, then the title goes.
*/
export const pianoHeader = ({
  octave,
  sustain,
  taking,
  sound,
  sampled,
  muted,
  sends = false,
  output,
  midi = [],
  playingOn,
  fx,
  sync,
}: HeaderOptions): HeaderPart[] => {
  const named = sound === 'sampled' && sampled !== undefined
  return headerParts([
    { text: copyTitle('tPiano'), bold: true, color: 'cyan', drop: 3 },
    { text: `octave ${octave}` },
    sustain && { text: 'sustain', bold: true, color: 'yellow' },
    taking !== 'off' && {
      text: taking === 'recording' ? '● take' : '○ take',
      color: 'record',
    },
    sound !== 'piano' &&
      (named
        ? { text: `${sampled.name} (sampled)`, short: sampled.name, shorten: 4 }
        : {
            text: SOUND_LABELS[sound],
            short: SHORT_LABELS[sound],
            shorten: 4,
          }),
    soundPart({
      ...output.soundState,
      // Without sound tPiano is muted from the start, which is no news,
      // unless it still sends to tFx.
      muted: muted && (output.kind !== 'silent' || sends),
    }),
    // The sound part shows off before muted, but with sound off a mute still
    // stops what goes to tFx, so say both.
    output.kind === 'silent' &&
      output.name === 'off' &&
      muted &&
      sends && { text: 'muted', color: 'muted' },
    sync !== undefined &&
      syncPart(sync.link, {
        self: SYNC_APP,
        inTime: sync.inTime,
        shorten: 6,
        drop: 5,
      }),
    keyPart(),
    midiPart(midi, { playing: playingOn }),
    fxPart(fx),
  ])
}

import { useMemo } from 'react'
import { normalizeKey } from '@gfargo/tsoundkit/keys'
import { scheduleLoopNote } from '@gfargo/tsoundkit/looper'
import { NoteEditor } from '@gfargo/tsoundkit/note-edit'
import type { Key } from 'ink'
import type { NoteSound } from './audio/note-sound.js'
import type { NoteOutput } from './audio/output.js'
import type { Looper } from './looper.js'
import { HIGHEST_MIDI, LOWEST_MIDI, noteLabel } from './notes.js'

/**
How long a note picked while editing sounds, in seconds.
*/
const HEAR_SECONDS = 0.35

/**
Keys that act once however long they are held.
*/
const ONCE: ReadonlySet<string> = new Set([
  'backspace',
  'escape',
  'return',
  'tab',
  'i',
])

export type NoteEditing = {
  /**
  Undefined where no loop can play.
  */
  readonly editor: NoteEditor<NoteSound> | undefined
  readonly editing: boolean
  /**
  A key, while the loop's notes are edited: whether the editor took it. The
  others, such as the notes and Space, do what they always do.
  */
  readonly editKey: (input: string, key: Key) => boolean
}

/**
Editing the loop's notes, one or several at once. `said` hears what there is to tell the
player after each key the editor takes.
*/
export const useNoteEditing = (
  looper: Looper | undefined,
  { loopEngine }: Pick<NoteOutput, 'loopEngine'>,
  said: (text: string | undefined) => void
): NoteEditing => {
  const editor = useMemo(() => {
    if (!looper || !loopEngine) {
      return undefined
    }

    return new NoteEditor<NoteSound>(looper, {
      lowest: LOWEST_MIDI,
      highest: HIGHEST_MIDI,
      label: noteLabel,
      hear({ midi, velocity, sound }) {
        // One at a time, however fast they are picked.
        loopEngine.silenceLoop()
        const on = loopEngine.frame
        scheduleLoopNote(loopEngine, {
          midi,
          on,
          off: on + Math.round(HEAR_SECONDS * loopEngine.sampleRate),
          velocity,
          sound,
        })
      },
    })
  }, [looper, loopEngine])

  const editKey = (input: string, key: Key): boolean => {
    if (!editor?.active || key.eventType === 'release' || key.ctrl) {
      return false
    }

    const press = normalizeKey(input, key)
    if (key.eventType === 'repeat' && ONCE.has(press.name ?? press.char)) {
      return true
    }

    const result = editor.press(press)
    if (result === 'other') {
      return false
    }

    said(result.say)
    return true
  }

  return { editor, editing: editor?.active === true, editKey }
}

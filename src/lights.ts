import type { LooperState } from '@gfargo/tsoundkit/looper'
import { useEffect } from 'react'
import {
  appScreen,
  type MidiInput,
  type MidiShow,
} from '@gfargo/tsoundkit/midi-input'
import type { SoundName } from './audio/sounds.js'
import { soundLabel } from './sound-choice.js'

/**
What a controller with a screen shows of the piano.
*/
export const controllerShow = ({
  loop,
  muted,
  sound,
}: {
  /**
  The looper's state. Undefined without one.
  */
  readonly loop: LooperState | undefined
  readonly muted: boolean
  readonly sound: string
}): MidiShow => ({
  screen: appScreen('tPiano', {
    recording: loop === 'first' || loop === 'overdub',
    playing: loop === 'playing',
    muted,
    idle: loop === 'armed' ? 'ready to record' : sound,
  }),
  picked: sound,
})

/**
Keep the controller's screen saying what the piano is doing.
*/
export const useControllerShow = (
  midi: Partial<Pick<MidiInput, 'show'>> | undefined,
  {
    looper,
    muted,
    sound,
    sampled,
  }: {
    readonly looper: { readonly state: LooperState } | undefined
    readonly muted: boolean
    readonly sound: SoundName
    readonly sampled: { readonly name: string } | undefined
  }
): void => {
  const loop = looper?.state
  const name =
    sound === 'sampled' && sampled ? sampled.name : soundLabel(sound, undefined)
  useEffect(() => {
    midi?.show?.(controllerShow({ loop, muted, sound: name }))
  }, [midi, loop, muted, name])
}

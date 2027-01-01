import { copyTitle } from '@gfargo/tsoundkit/copies'
import type { LooperState } from '@gfargo/tsoundkit/looper'
import { useEffect } from 'react'
import {
  appScreen,
  type MidiInput,
  type MidiShow,
} from '@gfargo/tsoundkit/midi-input'
import { layersText, loopName } from '@gfargo/tsoundkit/loop-text'
import type { Looper } from './looper.js'
import type { SoundName } from './audio/sounds.js'
import { soundLabel } from './sound-choice.js'

/**
What a controller with a screen shows of the piano.
*/
export const controllerShow = ({
  loop,
  muted,
  sound,
  loops = [],
}: {
  /**
  The looper's state. Undefined without one.
  */
  readonly loop: LooperState | undefined
  readonly muted: boolean
  readonly sound: string
  /**
  Which loop it is and how many layers it has, when there is a looper.
  */
  readonly loops?: readonly string[]
}): MidiShow => ({
  screen: appScreen(copyTitle('tPiano'), {
    recording: loop === 'first' || loop === 'overdub',
    playing: loop === 'playing',
    muted,
    idle: loop === 'armed' ? 'ready to record' : sound,
  }),
  picked: [sound, ...loops],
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
    readonly looper: Looper | undefined
    readonly muted: boolean
    readonly sound: SoundName
    readonly sampled: { readonly name: string } | undefined
  }
): void => {
  const loop = looper?.state
  const place = looper && loopName(looper)
  const layers = looper && layersText(looper)
  const name =
    sound === 'sampled' && sampled ? sampled.name : soundLabel(sound, undefined)
  useEffect(() => {
    midi?.show?.(
      controllerShow({
        loop,
        muted,
        sound: name,
        loops: [place ?? '', layers ?? ''],
      })
    )
  }, [midi, loop, muted, name, place, layers])
}

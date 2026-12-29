import test from 'ava'
import { controllerShow } from '../lights.js'

test('the controller says what the loop is doing', (t) => {
  const line = (loop: Parameters<typeof controllerShow>[0]['loop']) =>
    controllerShow({ loop, muted: false, sound: 'Organ' }).screen
  t.deepEqual(line('stopped'), ['tPiano', 'Organ'])
  t.is(line('armed')?.[1], 'ready to record')
  t.is(line('first')?.[1], '* RECORDING')
  t.is(line('overdub')?.[1], '* RECORDING')
  t.is(line('playing')?.[1], '> playing')
})

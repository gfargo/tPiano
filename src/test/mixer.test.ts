import test from 'ava'
import { Mixer, softClip } from '../audio/mixer.js'
import { biggestJump, sine } from './helpers.js'

const RATE = 22_050

const leftChannel = (stereo: Float32Array): number[] =>
  [...stereo].filter((_, index) => index % 2 === 0)

test('a released sound fades out over the given time instead of stopping dead', (t) => {
  const mixer = new Mixer(RATE)
  const sound = sine(440, 1, RATE)
  mixer.play(sound, 0, { group: 'a' })
  const before = leftChannel(mixer.render(1015))
  // Release at a peak of the wave, where a hard cut would click loudest.
  mixer.release('a', 1015, 0.1)
  const after = leftChannel(mixer.render(4000))
  const steady = biggestJump(before)
  t.true(biggestJump([...before, ...after]) <= steady + 1e-6)
  // Silent once the 0.1 s fade is over, and gone from the mixer.
  t.true(after.slice(Math.round(RATE * 0.1) + 1).every((value) => value === 0))
  t.is(mixer.activeVoices, 0)
})

test('a quick tap still fades out smoothly', (t) => {
  const mixer = new Mixer(RATE)
  mixer.play(sine(1000, 1, RATE), 0, { group: 'tap' })
  mixer.release('tap', 30, 0.15)
  const audio = leftChannel(mixer.render(5000))
  t.true(biggestJump(audio) <= biggestJump(sine(1000, 0.01, RATE)) * 0.9 + 1e-6)
})

test('striking a ringing key again fades the old note under the new one', (t) => {
  const mixer = new Mixer(RATE)
  const sound = sine(440, 1, RATE)
  mixer.play(sound, 0, { group: 'a' })
  mixer.render(777)
  mixer.play(sound, 777, { group: 'a', replaceFade: 0.03 })
  t.is(mixer.activeVoices, 2)
  mixer.render(Math.round(RATE * 0.03) + 1)
  t.is(mixer.activeVoices, 1)
})

test('a shorter fade cutting in on a longer one starts from where it is', (t) => {
  const mixer = new Mixer(RATE)
  mixer.play(sine(440, 2, RATE), 0, { group: 'a' })
  const start = leftChannel(mixer.render(500))
  mixer.release('a', 500, 0.2)
  const first = [...start, ...leftChannel(mixer.render(Math.round(RATE * 0.1)))]
  mixer.stopAll()
  const rest = leftChannel(mixer.render(1000))
  t.true(biggestJump([...first, ...rest]) <= biggestJump(first) + 1e-6)
  t.is(mixer.activeVoices, 0)
})

test('a longer fade never stretches one that is already ending', (t) => {
  const mixer = new Mixer(RATE)
  mixer.play(sine(440, 2, RATE), 0, { group: 'a' })
  mixer.render(10)
  mixer.release('a', 10, 0.01)
  mixer.release('a', 10, 0.5)
  mixer.render(Math.round(RATE * 0.01) + 1)
  t.is(mixer.activeVoices, 0)
})

test('reports a group once its last sound has ended', (t) => {
  const mixer = new Mixer(RATE)
  const ended: string[] = []
  mixer.onGroupEnd = (group) => {
    ended.push(group)
  }

  mixer.play(new Float32Array(100).fill(0.1), 0, { group: 'a' })
  mixer.play(new Float32Array(300).fill(0.1), 0, { group: 'b' })
  mixer.render(200)
  t.deepEqual(ended, ['a'])
  t.true(mixer.hasGroup('b'))
  mixer.render(200)
  t.deepEqual(ended, ['a', 'b'])
})

test('a sound scheduled in the past starts at once', (t) => {
  const mixer = new Mixer(RATE)
  mixer.render(500)
  mixer.play(new Float32Array(10).fill(0.5), 100)
  const audio = mixer.render(10)
  t.true(audio[0]! > 0)
})

test('soft clipping keeps loud chords inside full scale', (t) => {
  t.is(softClip(0.5), 0.5)
  t.true(softClip(3) < 1)
  t.true(softClip(-3) > -1)
})

test('a key let go in the same moment it went down still fades out', (t) => {
  const mixer = new Mixer(RATE)
  mixer.play(sine(440, 2, RATE), 0, { group: 'a' })
  mixer.release('a', 0, 0.05)
  mixer.render(Math.round(RATE * 0.05) + 1)
  t.is(mixer.activeVoices, 0)
})

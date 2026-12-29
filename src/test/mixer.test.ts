import test from 'ava'
import { detectPitch } from '@gfargo/tsoundkit/instrument'
import { sine } from '@gfargo/tsoundkit/testing'
import { Mixer } from '../audio/mixer.js'
import { biggestJump } from './helpers.js'

const RATE = 22_050

const leftChannel = (stereo: Float32Array): number[] =>
  [...stereo].filter((_, index) => index % 2 === 0)

test('a released sound fades out over the given time instead of stopping dead', (t) => {
  const mixer = new Mixer(RATE)
  const sound = sine(440, 1, RATE, 0.8)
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
  mixer.play(sine(1000, 1, RATE, 0.8), 0, { group: 'tap' })
  mixer.release('tap', 30, 0.15)
  const audio = leftChannel(mixer.render(5000))
  t.true(
    biggestJump(audio) <= biggestJump(sine(1000, 0.01, RATE, 0.8)) * 0.9 + 1e-6
  )
})

test('striking a ringing key again fades the old note under the new one', (t) => {
  const mixer = new Mixer(RATE)
  const sound = sine(440, 1, RATE, 0.8)
  mixer.play(sound, 0, { group: 'a' })
  mixer.render(777)
  mixer.play(sound, 777, { group: 'a', replaceFade: 0.03 })
  t.is(mixer.activeVoices, 2)
  mixer.render(Math.round(RATE * 0.03) + 1)
  t.is(mixer.activeVoices, 1)
})

test('a shorter fade cutting in on a longer one starts from where it is', (t) => {
  const mixer = new Mixer(RATE)
  mixer.play(sine(440, 2, RATE, 0.8), 0, { group: 'a' })
  const start = leftChannel(mixer.render(500))
  mixer.release('a', 500, 0.2)
  const first = [...start, ...leftChannel(mixer.render(Math.round(RATE * 0.1)))]
  mixer.stopAll()
  const rest = leftChannel(mixer.render(1000))
  t.true(biggestJump([...first, ...rest]) <= biggestJump(first) + 1e-6)
  t.is(mixer.activeVoices, 0)
})

test('striking a key again while its note dies away never jumps back up', (t) => {
  // As played: let go, then struck again within the release, the restrike
  // landing a lead after the render already under way.
  const mixer = new Mixer(RATE)
  const sound = sine(440, 2, RATE, 0.8)
  mixer.play(sound, 0, { group: 'a' })
  const audio = leftChannel(mixer.render(2000))
  mixer.release('a', 2100, 0.15)
  audio.push(...leftChannel(mixer.render(1000)))
  mixer.play(sound, 3700, { group: 'a', replaceFade: 0.03 })
  audio.push(...leftChannel(mixer.render(5000)))
  // Never a bigger step than the tone's own, where the restrike cut in
  // (frame 3000) or where it starts (3700).
  t.true(
    biggestJump(audio.slice(0, 3690)) <=
      biggestJump(sine(440, 0.1, RATE, 0.8)) + 1e-6,
    `${biggestJump(audio.slice(0, 3690))}`
  )
  // The old note keeps falling from where it was until the new one starts.
  const level = (from: number) =>
    Math.max(...audio.slice(from, from + 60).map((value) => Math.abs(value)))
  t.true(level(3000) <= level(2900) + 1e-6)
  t.true(level(3600) <= level(3000))
})

test('a sound dropped for a new one while it fades never jumps back up', (t) => {
  const mixer = new Mixer(RATE, 1)
  mixer.play(sine(440, 2, RATE, 0.8), 0, { group: 'a' })
  const audio = leftChannel(mixer.render(2000))
  mixer.release('a', 2000, 0.3)
  audio.push(...leftChannel(mixer.render(1000)))
  // One voice at most: the fading one makes room, a little after now.
  mixer.play(sine(440, 2, RATE, 0), 3500, { group: 'b' })
  audio.push(...leftChannel(mixer.render(3000)))
  t.true(
    biggestJump(audio) <= biggestJump(sine(440, 0.1, RATE, 0.8)) + 1e-6,
    `${biggestJump(audio)}`
  )
})

test('a longer fade never stretches one that is already ending', (t) => {
  const mixer = new Mixer(RATE)
  mixer.play(sine(440, 2, RATE, 0.8), 0, { group: 'a' })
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

test('a key let go in the same moment it went down still fades out', (t) => {
  const mixer = new Mixer(RATE)
  mixer.play(sine(440, 2, RATE, 0.8), 0, { group: 'a' })
  mixer.release('a', 0, 0.05)
  mixer.render(Math.round(RATE * 0.05) + 1)
  t.is(mixer.activeVoices, 0)
})

test('one sound can be released ahead of time, apart from its group', (t) => {
  const mixer = new Mixer(RATE)
  const first = mixer.play(sine(440, 2, RATE, 0.8), 100, { group: 'a' })!
  mixer.releaseVoice(first, 1000, 0.01)
  const audio = leftChannel(mixer.render(4000))
  t.true(audio.slice(900, 1000).some((value) => value !== 0))
  const fadeEnd = 1000 + Math.round(RATE * 0.01)
  t.true(audio.slice(fadeEnd).every((value) => value === 0))
  t.true(biggestJump(audio) < 0.2)
})

test('stopping groups drops sounds that have not started yet', (t) => {
  const mixer = new Mixer(RATE)
  const ended: string[] = []
  mixer.onGroupEnd = (group) => {
    ended.push(group)
  }

  mixer.play(sine(440, 2, RATE, 0.8), 0, { group: 'loop 60' })
  mixer.play(sine(440, 2, RATE, 0.8), 0, { group: '60' })
  mixer.render(500)
  // Scheduled for later: it must never start, not even half-faded.
  mixer.play(sine(440, 2, RATE, 0.8), 510, { group: 'loop 62' })
  mixer.stopGroups((group) => group.startsWith('loop'), 0.01)
  t.is(mixer.activeVoices, 2)
  mixer.render(Math.round(RATE * 0.01) + 1)
  t.is(mixer.activeVoices, 1)
  t.true(mixer.hasGroup('60'))
  t.deepEqual(ended.toSorted(), ['loop 60', 'loop 62'])
})

test('stopping everything drops sounds that have not started yet', (t) => {
  const mixer = new Mixer(RATE)
  mixer.render(100)
  mixer.play(sine(440, 2, RATE, 0.8), 102)
  mixer.stopAll()
  t.is(mixer.activeVoices, 0)
  t.true(leftChannel(mixer.render(100)).every((value) => value === 0))
})

test('a repeating sound plays its repeat until it is released', (t) => {
  const mixer = new Mixer(RATE)
  // A rise, then a steady stretch that repeats.
  const sound = Float32Array.from({ length: 300 }, (_, index) =>
    index < 100 ? index / 100 : 0.5 + 0.1 * ((index - 100) % 50)
  )
  let ended = 0
  mixer.onGroupEnd = () => {
    ended++
  }

  mixer.play(sound, 0, { group: 'held', loopFrom: 100 })
  const audio = leftChannel(mixer.render(1000))
  const gain = audio[50]! / sound[50]!
  // Past the end of the sound it goes round from sample 100.
  t.true(Math.abs(audio[300]! / gain - sound[100]!) < 1e-6)
  t.true(
    Math.abs(audio[777]! / gain - sound[100 + ((777 - 100) % 200)]!) < 1e-6
  )
  t.is(mixer.activeVoices, 1)
  t.is(ended, 0)
  mixer.release('held', 1000, 0.01)
  const after = leftChannel(mixer.render(1000))
  t.true(after.slice(Math.round(RATE * 0.01) + 1).every((value) => value === 0))
  t.is(mixer.activeVoices, 0)
  t.is(ended, 1)
})

test('a repeat that starts outside the sound is ignored', (t) => {
  const mixer = new Mixer(RATE)
  mixer.play(new Float32Array(100).fill(0.5), 0, { group: 'a', loopFrom: 100 })
  mixer.render(200)
  t.is(mixer.activeVoices, 0)
})

test('a new note is never the one dropped to make room', (t) => {
  const mixer = new Mixer(RATE, 3)
  const tone = sine(440, 2, RATE, 0.8)
  // Loop notes are let go ahead of time, at the end of their length.
  const looped = [RATE, RATE / 2, RATE * 1.5].map((end, index) => {
    const voice = mixer.play(tone, 0, { group: `loop${index}` })!
    mixer.releaseVoice(voice, end, 0.15)
    return voice
  })
  const played = mixer.play(tone, 100, { group: '60' })!
  t.is(played.stopAt, undefined)
  // The loop note ending soonest makes room, the others ring on.
  t.is(looped[1]!.stopAt, 100)
  t.is(looped[1]!.fade, Math.round(RATE * 0.02))
  t.is(looped[0]!.stopAt, RATE)
  t.is(looped[2]!.stopAt, RATE * 1.5)
})

test('a sound already fading makes room before a held one', (t) => {
  const mixer = new Mixer(RATE, 3)
  const tone = sine(440, 2, RATE, 0.8)
  const held = mixer.play(tone, 0, { group: '60' })!
  const later = mixer.play(tone, 0, { group: '62' })!
  const sooner = mixer.play(tone, 0, { group: '64' })!
  mixer.releaseVoice(later, 0, 1)
  mixer.releaseVoice(sooner, 0, 0.5)
  mixer.render(100)
  mixer.play(tone, 100, { group: '65' })
  t.is(held.stopAt, undefined)
  t.is(later.stopAt, 0)
  // Cut in on where its fade has got to.
  t.is(sooner.stopAt, 100)
  t.true(sooner.fadeFrom < 1)
})

test('with nothing fading, the oldest note makes room, one for each new note', (t) => {
  const mixer = new Mixer(RATE, 3)
  const tone = sine(440, 2, RATE, 0.8)
  const first = mixer.play(tone, 0, { group: '60' })!
  const second = mixer.play(tone, 10, { group: '62' })!
  const third = mixer.play(tone, 20, { group: '64' })!
  mixer.play(tone, 30, { group: '65' })
  t.is(first.stopAt, 30)
  t.is(second.stopAt, undefined)
  // The first is already on its way out, so the next goes too.
  mixer.play(tone, 30, { group: '67' })
  t.is(second.stopAt, 30)
  t.is(third.stopAt, undefined)
})

// The biggest step of a tone a little higher than 440 Hz bent two semitones.
const HIGHEST_JUMP = biggestJump(sine(500, 0.1, RATE, 0.8))

const noteOf = (audio: readonly number[]) =>
  detectPitch(Float32Array.from(audio), RATE)?.note

/**
The left channel of the next frames.
*/
const next = (mixer: Mixer, frames: number) => leftChannel(mixer.render(frames))

test('the pitch wheel bends the sounds that follow it, without a jump', (t) => {
  const mixer = new Mixer(RATE)
  mixer.play(sine(440, 4, RATE, 0.8), 0, { group: 'a', bends: true })
  const audio = next(mixer, 2000)
  mixer.bend = 2
  audio.push(...next(mixer, 2000))
  const up = next(mixer, 8000)
  t.is(noteOf(up), 71)
  audio.push(...up)
  mixer.bend = -2
  audio.push(...next(mixer, 2000))
  t.is(noteOf(next(mixer, 8000)), 67)
  mixer.bend = 0
  mixer.render(2000)
  t.is(noteOf(next(mixer, 8000)), 69)
  // No bigger step than a tone as high as it went.
  t.true(biggestJump(audio) <= HIGHEST_JUMP)
})

test('the loop stays on pitch while the wheel is bent', (t) => {
  const mixer = new Mixer(RATE)
  const straight = new Mixer(RATE)
  mixer.bend = 2
  for (const each of [mixer, straight]) {
    each.play(sine(440, 1, RATE, 0.8), 0, { group: 'loop a' })
  }

  t.deepEqual(mixer.render(5000), straight.render(5000))
})

test('a bent sound ends once it has been read to its end', (t) => {
  const mixer = new Mixer(RATE)
  mixer.bend = 2
  mixer.play(sine(440, 0.5, RATE, 0.8), 0, { group: 'a', bends: true })
  mixer.render(Math.round(RATE * 0.44))
  t.is(mixer.activeVoices, 1)
  mixer.render(Math.round(RATE * 0.05))
  t.is(mixer.activeVoices, 0)
})

test('a bent sound that repeats goes on, still in tune', (t) => {
  const mixer = new Mixer(RATE)
  // A whole number of waves, so it repeats without a seam.
  const sound = sine(440, 0.1, RATE, 0.8)
  mixer.play(sound, 0, { group: 'a', bends: true, loopFrom: 0 })
  mixer.bend = 2
  mixer.render(RATE)
  const audio = next(mixer, 8000)
  t.is(noteOf(audio), 71)
  t.true(biggestJump(audio) <= HIGHEST_JUMP)
  mixer.release('a', mixer.frame, 0.05)
  mixer.render(2000)
  t.is(mixer.activeVoices, 0)
})

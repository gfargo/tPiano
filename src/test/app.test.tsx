import os from 'node:os'
import path from 'node:path'
import test from 'ava'
import { delay, eventually, kittyKey, resize } from '@gfargo/tsoundkit/testing'
import { MIN_COLUMNS, MIN_ROWS } from '../app.js'
import { helpSections } from '../keys.js'
import { SilentOutput } from '../audio/output.js'
import { type SoundName } from '../audio/sounds.js'
import {
  LAST_LOOP,
  fakeLoopEngine,
  pedalDown,
  reading,
  recordingOutput,
  renderApp,
  reportReleases,
} from './app-helpers.js'
import { fakeLink } from './helpers.js'

const PAGE_DOWN = '\u{1B}[6~'

const PAGE_UP = '\u{1B}[5~'

test('renders the piano and controls', (t) => {
  const { lastFrame, unmount } = renderApp()
  const frame = lastFrame() ?? ''
  t.true(frame.includes('tPiano'))
  t.true(frame.includes('octave 4'))
  t.true(frame.includes('sound: no player'))
  t.true(frame.includes('? help'))
  unmount()
})

test('says sound is off, not missing, when it was turned off', (t) => {
  const { lastFrame, unmount } = renderApp({
    output: new SilentOutput({ off: true }),
  })
  const frame = lastFrame() ?? ''
  t.true(frame.includes('sound: off'))
  t.false(frame.includes('sound: no player'))
  unmount()
})

test('opens and closes the help', async (t) => {
  const { lastFrame, stdin, unmount } = renderApp()
  await delay(20)
  stdin.write('?')
  t.true(
    await eventually(() =>
      lastFrame()?.includes('tap it on, tap again to let go')
    )
  )
  t.true(lastFrame()?.includes('play notes (Shift: louder)'))
  stdin.write(PAGE_DOWN)
  t.true(await eventually(() => lastFrame()?.includes('Ctrl+Z')))
  // The notes are on the last page: releases are estimated here.
  t.true(lastFrame()?.includes('Key releases: estimated'))
  stdin.write('\u{1B}')
  await delay(60)
  t.false(lastFrame()?.includes('Ctrl+Z'))
  unmount()
})

test('/ opens and closes the help as well as ?', async (t) => {
  const { lastFrame, stdin, unmount } = renderApp()
  await delay(20)
  stdin.write('/')
  t.true(await eventually(() => lastFrame()?.includes('play notes')))
  stdin.write('/')
  await delay(60)
  t.false(lastFrame()?.includes('play notes'))
  unmount()
})

test('the help says to hold the pedal where releases are reported', async (t) => {
  const { lastFrame, stdin, unmount } = renderApp()
  await delay(20)
  stdin.write(kittyKey('a')) // A down, with key events
  stdin.write(kittyKey('a', 'release')) // A up
  await delay(20)
  stdin.write(kittyKey('/', 'press', { shift: true })) // ? (Shift+/) down
  await delay(20)
  t.true(await eventually(() => lastFrame()?.includes('(hold it')))
  // Releases work as they should, so the help says nothing of them.
  stdin.write(PAGE_DOWN)
  t.true(await eventually(() => lastFrame()?.includes('Ctrl+Z')))
  t.false(lastFrame()?.includes('Key releases'))
  unmount()
})

test('holds and releases notes with real key events', async (t) => {
  const { lastFrame, stdin, unmount } = renderApp()
  t.true(await reportReleases(stdin))
  stdin.write(kittyKey('a')) // A down
  stdin.write(kittyKey('d')) // D down
  t.true(await eventually(() => lastFrame()?.includes('C4 E4')))
  t.false(lastFrame()?.includes('Key releases'))
  stdin.write(kittyKey('a', 'release')) // A up
  t.true(await eventually(() => !lastFrame()?.includes('C4 E4')))
  t.true(lastFrame()?.includes('E4'))
  unmount()
})

test('a key stays held past the estimate once releases are reported', async (t) => {
  const { lastFrame, stdin, unmount } = renderApp()
  t.true(await reportReleases(stdin))
  stdin.write(kittyKey('a')) // A down
  stdin.write(kittyKey('d')) // D down
  t.true(await eventually(() => lastFrame()?.includes('C4 E4')))
  // Longer than an estimated key is held for.
  await delay(800)
  t.true(lastFrame()?.includes('C4 E4'))
  stdin.write(kittyKey('a', 'release')) // A up
  stdin.write(kittyKey('d', 'release')) // D up
  t.true(await eventually(() => !lastFrame()?.includes('E4')))
  unmount()
})

test('names the chord being held on the header, and nothing for one note', async (t) => {
  const { lastFrame, stdin, unmount } = renderApp()
  t.true(await reportReleases(stdin))
  const header = () => (lastFrame() ?? '').split('\n', 2)[1] ?? ''
  stdin.write(kittyKey('a')) // A down
  t.true(await eventually(() => lastFrame()?.includes('C4')))
  t.false(header().includes('major'))
  stdin.write(kittyKey('d')) // D down
  t.true(await eventually(() => header().includes('major 3rd')))
  stdin.write(kittyKey('g')) // G down
  t.true(await eventually(() => header().includes('C major')))
  // The chord sits at the right, after everything else on the line.
  t.regex(header(), /octave 4.+C major\s*$/v)
  stdin.write(kittyKey('a', 'release')) // A up
  stdin.write(kittyKey('d', 'release')) // D up
  stdin.write(kittyKey('g', 'release')) // G up
  t.true(await eventually(() => !header().includes('major')))
  unmount()
})

test('names the chord the pedal keeps sounding', async (t) => {
  const { lastFrame, stdin, unmount } = renderApp()
  await delay(20)
  stdin.write(kittyKey('n')) // N down: pedal
  for (const key of ['h', 'k', 'd', 'g']) {
    stdin.write(kittyKey(key)) // H K D G down: A C E G
    stdin.write(kittyKey(key, 'release')) // And up, ringing on the pedal
  }

  t.true(await eventually(() => lastFrame()?.includes('Am7/E')))
  stdin.write(kittyKey('n', 'release')) // Pedal up
  t.true(await eventually(() => !lastFrame()?.includes('Am7')))
  unmount()
})

test('N holds the pedal down while it is held, as Space used to', async (t) => {
  const { events, output } = recordingOutput()
  const { lastFrame, stdin, unmount } = renderApp({ output })
  t.true(await reportReleases(stdin))
  stdin.write(kittyKey('n')) // N down: pedal
  t.true(await eventually(() => pedalDown(lastFrame())))
  stdin.write(kittyKey('a')) // A down
  stdin.write(kittyKey('a', 'release')) // A up, ringing on the pedal
  await delay(20)
  t.true(pedalDown(lastFrame()))
  t.false(events.includes('off 60'))
  stdin.write(kittyKey('n', 'release')) // N up
  t.true(await eventually(() => !pedalDown(lastFrame())))
  t.true(await eventually(() => events.includes('off 60')))
  // N plays no note of its own.
  t.deepEqual(
    events.filter((event) => event.startsWith('on')),
    ['on 60']
  )
  unmount()
})

test('Shift+N leaves the pedal alone, and N comes up with Shift held', async (t) => {
  const { lastFrame, stdin, unmount } = renderApp()
  t.true(await reportReleases(stdin))
  stdin.write(kittyKey('n', 'press', { shift: true })) // Shift+N down
  stdin.write(kittyKey('n', 'release', { shift: true })) // And up
  await delay(40)
  t.false(pedalDown(lastFrame()))
  stdin.write(kittyKey('n')) // N down: pedal
  t.true(await eventually(() => pedalDown(lastFrame())))
  stdin.write(kittyKey('n', 'release', { shift: true })) // N up, with Shift pressed since
  t.true(await eventually(() => !pedalDown(lastFrame())))
  unmount()
})

test('Space plays and stops the loop, and leaves the pedal alone', async (t) => {
  const engine = fakeLoopEngine()
  const { output } = recordingOutput('stream', engine)
  const { lastFrame, stdin, unmount } = renderApp({ output })
  t.true(await reportReleases(stdin))
  t.true(await eventually(() => lastFrame()?.includes('Enter records')))
  stdin.write(kittyKey('Space')) // Space down: with no loop, it counts in
  t.true(await eventually(() => lastFrame()?.includes('counting in')))
  t.false(pedalDown(lastFrame()))
  stdin.write(kittyKey('Space', 'release')) // Space up does nothing
  await delay(20)
  t.true(lastFrame()?.includes('counting in'))
  t.false(pedalDown(lastFrame()))
  unmount()
})

test('Tab moves the piano roll on, as R does, and Shift+Tab back', async (t) => {
  const engine = fakeLoopEngine()
  const { output } = recordingOutput('stream', engine)
  const kept: string[] = []
  const { lastFrame, stdin, unmount } = renderApp({
    output,
    onRollChange(roll) {
      kept.push(roll)
      return undefined
    },
  })
  t.true(await reportReleases(stdin))
  t.true(await eventually(() => lastFrame()?.includes('Enter records')))
  stdin.write(kittyKey('Tab')) // Tab down
  stdin.write(kittyKey('Tab', 'release')) // Tab up
  t.true(
    await eventually(() =>
      lastFrame()?.includes('Piano roll: below the keyboard')
    )
  )
  stdin.write(kittyKey('Tab', 'press', { shift: true })) // Shift+Tab down
  stdin.write(kittyKey('Tab', 'release', { shift: true })) // Shift+Tab up
  t.true(await eventually(() => kept.length === 2))
  stdin.write(kittyKey('Tab', 'press', { shift: true })) // Shift+Tab again: back past auto to off
  t.true(await eventually(() => lastFrame()?.includes('Piano roll: off')))
  t.deepEqual(kept, ['below', 'auto', 'off'])
  unmount()
})

test('names a note played past the right edge of one octave', async (t) => {
  const { lastFrame, stdin, unmount } = renderApp({ initialOctaves: 1 })
  t.true(await reportReleases(stdin))
  t.true(await eventually(() => lastFrame()?.includes('›')))
  stdin.write(kittyKey('l')) // L down: D5, past C5 on screen
  t.true(await eventually(() => lastFrame()?.includes('D5›')))
  const frame = lastFrame() ?? ''
  t.true(frame.includes('D5›'))
  t.true(frame.includes('off screen to the right'))
  t.true(frame.includes('▸'))
  stdin.write(kittyKey('l', 'release')) // L up
  t.true(await eventually(() => !lastFrame()?.includes('off screen')))
  unmount()
})

test('changes octave once per key press', async (t) => {
  const { lastFrame, stdin, unmount } = renderApp()
  await delay(20)
  stdin.write(kittyKey('x')) // X down
  stdin.write(kittyKey('x', 'release')) // X up
  await delay(20)
  t.true(await eventually(() => lastFrame()?.includes('octave 5')))
  unmount()
})

test('[ and ] move the octave as Z and X do, with Shift too', async (t) => {
  const { lastFrame, stdin, unmount } = renderApp()
  t.true(await reading(stdin))
  stdin.write(kittyKey(']')) // ] down
  stdin.write(kittyKey(']', 'release')) // ] up
  t.true(await eventually(() => lastFrame()?.includes('octave 5')))
  stdin.write(kittyKey('[')) // [ down
  stdin.write(kittyKey('[', 'release')) // [ up
  t.true(await eventually(() => lastFrame()?.includes('octave 4')))
  stdin.write(kittyKey('[', 'press', { shift: true })) // Shift+[ down
  stdin.write(kittyKey('[', 'release', { shift: true })) // Shift+[ up
  t.true(await eventually(() => lastFrame()?.includes('octave 3')))
  stdin.write('}') // Shift+] in a terminal without key events
  t.true(await eventually(() => lastFrame()?.includes('octave 4')))
  unmount()
})

test.serial('estimates releases in terminals without them', async (t) => {
  const { lastFrame, stdin, unmount } = renderApp()
  t.true(await reading(stdin))
  stdin.write('g')
  // Said once, as the first key shows it.
  t.true(
    await eventually(() => lastFrame()?.includes('Key releases: estimated')),
    lastFrame()
  )
  t.true(lastFrame()?.includes('G4'))
  // The estimate lets go about half a second after the last character.
  t.true(await eventually(() => !lastFrame()?.includes('G4'), { ms: 3000 }))
  unmount()
})

test('keys that arrive in one read all play', async (t) => {
  const { events, output } = recordingOutput()
  const { lastFrame, stdin, unmount } = renderApp({ output })
  t.true(await reading(stdin))
  stdin.write('adg') // A chord typed in a terminal without key events
  t.true(await eventually(() => events.length >= 3))
  t.deepEqual(events.slice(0, 3), ['on 60', 'on 64', 'on 67'])
  t.true(await eventually(() => lastFrame()?.includes('C major')))
  unmount()
})

test('a key and Enter in one read both act', async (t) => {
  const { events, output } = recordingOutput('stream', fakeLoopEngine())
  const { lastFrame, stdin, unmount } = renderApp({ output })
  t.true(await reading(stdin))
  stdin.write('a\r') // A, then Enter before the next frame
  t.true(await eventually(() => events.includes('on 60')))
  t.true(await eventually(() => lastFrame()?.includes('counting in')))
  unmount()
})

test('a key and N in one read both act', async (t) => {
  const { events, output } = recordingOutput()
  const { lastFrame, stdin, unmount } = renderApp({ output })
  t.true(await reading(stdin))
  stdin.write('an') // A, then the sustain pedal
  t.true(await eventually(() => events.includes('on 60')))
  t.true(await eventually(() => pedalDown(lastFrame())))
  unmount()
})

test('plays a note on key down and releases it on key up', async (t) => {
  const { events, output } = recordingOutput()
  const { lastFrame, stdin, unmount } = renderApp({ output })
  t.true(await reportReleases(stdin))
  t.true(await eventually(() => lastFrame()?.includes('octave 4')))
  stdin.write(kittyKey('a')) // A down
  t.true(await eventually(() => events.length > 0))
  t.deepEqual(events, ['on 60'])
  stdin.write(kittyKey('a', 'release')) // A up
  t.true(await eventually(() => events.length > 1))
  t.deepEqual(events, ['on 60', 'off 60'])
  unmount()
})

test('Shift plays a note louder, and a plain key a little softer', async (t) => {
  const { events, velocities, output } = recordingOutput()
  const { lastFrame, stdin, unmount } = renderApp({ output })
  await delay(20)
  t.true(await eventually(() => lastFrame()?.includes('octave 4')))
  stdin.write(kittyKey('a')) // A down
  stdin.write(kittyKey('d', 'press', { shift: true })) // Shift+D down
  stdin.write('\u{1B}[102;65u') // F down with Caps Lock on: no Shift
  t.true(await eventually(() => events.length === 3))
  t.deepEqual(events, ['on 60', 'on 64', 'on 65'])
  t.deepEqual(velocities, [80, 120, 80])
  unmount()
})

test("without key releases, capitals and shifted ; and ' play louder", async (t) => {
  const { events, velocities, output } = recordingOutput()
  const { stdin, unmount } = renderApp({ output })
  await delay(20)
  stdin.write('g')
  stdin.write('H')
  stdin.write(':')
  stdin.write('"')
  t.true(await eventually(() => events.length === 4))
  t.deepEqual(events, ['on 67', 'on 69', 'on 76', 'on 77'])
  t.deepEqual(velocities, [80, 120, 120, 120])
  unmount()
})

test('clears a ringing note from the screen when the output says it ended', async (t) => {
  const { output, end } = recordingOutput()
  const { lastFrame, stdin, unmount } = renderApp({ output })
  await delay(20)
  stdin.write(kittyKey('n')) // N down: pedal
  stdin.write(kittyKey('a')) // A down
  stdin.write(kittyKey('a', 'release')) // A up, still ringing on the pedal
  await delay(20)
  const playingLine = () =>
    (lastFrame() ?? '').split('\n').some((line) => line.trim() === 'C4')
  t.true(await eventually(playingLine))
  end(60)
  t.true(await eventually(() => !playingLine()))
  unmount()
})

test('shows the notice about faster sound', (t) => {
  const { output } = recordingOutput('file')
  const { lastFrame, unmount } = renderApp({
    output,
    notice:
      'Notes start late through afplay. For instant notes: brew install sox',
  })
  t.true(lastFrame()?.includes('brew install sox'))
  unmount()
})

test('without a stream player, the loop keys say what to install', async (t) => {
  const { lastFrame, stdin, unmount } = renderApp()
  await delay(20)
  stdin.write('\r')
  await delay(20)
  t.true(
    await eventually(() =>
      lastFrame()?.includes('Looping needs a player that streams audio')
    )
  )
  unmount()
})

test('with sound turned off, the loop keys say so instead of what to install', async (t) => {
  const { lastFrame, stdin, unmount } = renderApp({
    output: new SilentOutput({ off: true }),
  })
  await delay(20)
  stdin.write('\r')
  await delay(20)
  const frame = lastFrame() ?? ''
  t.true(frame.includes("Sound is off (--output none), so the loop can't play"))
  t.false(frame.includes('install'))
  unmount()
})

test('with only a file player, the loop keys say what to install', async (t) => {
  const { output } = recordingOutput('file')
  const { lastFrame, stdin, unmount } = renderApp({ output })
  await delay(20)
  stdin.write('\r')
  await delay(20)
  t.true(
    await eventually(() =>
      lastFrame()?.includes('Looping needs a player that streams audio')
    )
  )
  unmount()
})

test('V moves on through the sounds, shows which and keeps the choice', async (t) => {
  const { sounds, output } = recordingOutput()
  const kept: SoundName[] = []
  const { lastFrame, stdin, unmount } = renderApp({
    output,
    onSoundChange(sound) {
      kept.push(sound)
      return sound === 'pad' ? "Couldn't save it" : undefined
    },
  })
  t.true(await reading(stdin))
  t.true(await eventually(() => sounds.includes('piano')))
  const header = () => lastFrame()?.split('\n', 2)[1] ?? ''
  t.false(header().includes('organ'))
  stdin.write(kittyKey('v')) // V down
  t.true(await eventually(() => header().includes('octave 4  grand piano')))
  stdin.write(kittyKey('v', 'release')) // V up
  stdin.write(kittyKey('v')) // V down
  t.true(await eventually(() => header().includes('octave 4  electric piano')))
  t.true(lastFrame()?.includes('Sound: electric piano'))
  stdin.write(kittyKey('v', 'release')) // V up
  stdin.write(kittyKey('v')) // V down
  t.true(await eventually(() => header().includes('octave 4  organ')))
  stdin.write(kittyKey('v', 'release')) // V up
  stdin.write(kittyKey('v')) // V down
  t.true(await eventually(() => header().includes('octave 4  pad')))
  t.true(lastFrame()?.includes("Sound: pad. Couldn't save it"))
  stdin.write(kittyKey('v', 'release')) // V up
  stdin.write(kittyKey('v')) // V down: round to the piano
  t.true(await eventually(() => lastFrame()?.includes('Sound: piano')))
  t.false(header().includes('pad'))
  t.deepEqual(kept, ['grand-piano', 'electric-piano', 'organ', 'pad', 'piano'])
  t.deepEqual(sounds, [
    'piano',
    'grand-piano',
    'electric-piano',
    'organ',
    'pad',
    'piano',
  ])
  unmount()
})

test('Shift+V goes back through the sounds the way V goes on', async (t) => {
  const { sounds, output } = recordingOutput()
  const kept: SoundName[] = []
  const { lastFrame, stdin, unmount } = renderApp({
    output,
    onSoundChange(sound) {
      kept.push(sound)
      return undefined
    },
  })
  t.true(await reading(stdin))
  t.true(await eventually(() => sounds.includes('piano')))
  const header = () => lastFrame()?.split('\n', 2)[1] ?? ''
  stdin.write(kittyKey('v', 'press', { shift: true })) // Shift+V down: round to the pad
  t.true(await eventually(() => header().includes('octave 4  pad')))
  t.true(lastFrame()?.includes('Sound: pad'))
  stdin.write(kittyKey('v', 'release', { shift: true })) // Shift+V up
  stdin.write(kittyKey('v', 'press', { shift: true }))
  t.true(await eventually(() => header().includes('octave 4  organ')))
  stdin.write(kittyKey('v', 'release', { shift: true }))
  stdin.write(kittyKey('v')) // V down: on again
  t.true(await eventually(() => header().includes('octave 4  pad')))
  t.deepEqual(kept, ['pad', 'organ', 'pad'])
  unmount()
})

test('Shift+V without key releases goes back too', async (t) => {
  const { sounds, output } = recordingOutput()
  const { lastFrame, stdin, unmount } = renderApp({ output })
  t.true(await eventually(() => sounds.includes('piano')))
  stdin.write('V')
  t.true(await eventually(() => lastFrame()?.includes('Sound: pad') ?? false))
  unmount()
})

test('a silent output that feeds tFx still gets the notes', async (t) => {
  const { events, output } = recordingOutput('silent')
  const { stdin, unmount } = renderApp({ output })
  t.true(await reading(stdin))
  stdin.write(kittyKey('a')) // A down
  t.true(await eventually(() => events.includes('on 60')))
  unmount()
})

test('starts with the sound it was given', async (t) => {
  const { sounds, output } = recordingOutput()
  const { lastFrame, unmount } = renderApp({ output, sound: 'organ' })
  t.true(await eventually(() => sounds.includes('organ')))
  t.true(lastFrame()?.includes('octave 4  organ'))
  unmount()
})

test('a file player has only the piano, and says what to install', async (t) => {
  const { output } = recordingOutput('file')
  const kept: SoundName[] = []
  const { lastFrame, stdin, unmount } = renderApp({
    output,
    sound: 'pad',
    onSoundChange(sound) {
      kept.push(sound)
      return undefined
    },
  })
  t.true(
    await eventually(() =>
      lastFrame()?.includes('afplay plays only the piano. Install ')
    )
  )
  t.false(lastFrame()?.includes('octave 4  pad'))
  t.true(await reading(stdin))
  stdin.write(kittyKey('Enter')) // Enter: a loop key, to clear the message
  await delay(20)
  stdin.write('v')
  t.true(
    await eventually(() =>
      lastFrame()?.includes('afplay plays only the piano. Install ')
    )
  )
  t.deepEqual(kept, [])
  unmount()
})

test('without a player, the start says why and V says there is no sound to change', async (t) => {
  const reason =
    "nosuch isn't a player tPiano knows. Try pacat, aplay, sox, ffplay, none."
  const { lastFrame, stdin, unmount } = renderApp({
    output: new SilentOutput({ reason }),
    sound: 'pad',
    notice: `Sound: ${reason}`,
  })
  t.true(await eventually(() => lastFrame()?.includes(`Sound: ${reason}`)))
  t.false(lastFrame()?.includes('plays only the piano') ?? true)
  t.true(await reading(stdin))
  stdin.write('\u{1B}') // Esc puts the problem away
  await delay(60)
  stdin.write('v')
  t.true(
    await eventually(() =>
      lastFrame()?.includes(
        "No sound player, so there's no sound to change. nosuch isn't a player"
      )
    )
  )
  unmount()
})

test('with no player found, V says what to install', async (t) => {
  const { lastFrame, stdin, unmount } = renderApp({ sound: 'organ' })
  t.true(await reading(stdin))
  t.false(lastFrame()?.includes('plays only the piano') ?? true)
  stdin.write('v')
  t.true(
    await eventually(() =>
      lastFrame()?.includes(
        "No sound player, so there's no sound to change. Install "
      )
    )
  )
  unmount()
})

test('with sound turned off, V says so', async (t) => {
  const { lastFrame, stdin, unmount } = renderApp({
    output: new SilentOutput({ off: true }),
    sound: 'pad',
  })
  t.true(await reading(stdin))
  t.false(lastFrame()?.includes('plays only the piano') ?? true)
  stdin.write('v')
  t.true(
    await eventually(() =>
      lastFrame()?.includes(
        "Sound is off (--output none), so there's no sound to change"
      )
    )
  )
  unmount()
})

test('without key releases, an organ note stops when the key is let go', async (t) => {
  const { events, output } = recordingOutput()
  const { stdin, unmount } = renderApp({ output, sound: 'organ' })
  t.true(await reading(stdin))
  stdin.write('g')
  t.true(await eventually(() => events.includes('on 67')))
  // The estimate lets go about half a second after the last character.
  t.true(await eventually(() => events.includes('off 67'), { ms: 3000 }))
  unmount()
})

test('started muted, the count-in click is muted too', async (t) => {
  const engine = fakeLoopEngine()
  const { output } = recordingOutput('stream', engine)
  const { lastFrame, stdin, unmount } = renderApp({ output, muted: true })
  await delay(20)
  t.true(await eventually(() => lastFrame()?.includes('octave 4  muted')))
  stdin.write('\r')
  await delay(20)
  engine.advance(9600 * 4)
  t.is(engine.clicks, 0)
  unmount()
})

test('a problem stays until Esc, and the help recalls it', async (t) => {
  const { output, problem } = recordingOutput('stream', fakeLoopEngine())
  const { lastFrame, stdin, unmount } = renderApp({ output })
  await delay(20)
  problem('sox stopped')
  t.true(await eventually(() => lastFrame()?.includes('! sox stopped')))
  stdin.write('\u{7F}') // Backspace with nothing recorded
  await delay(40)
  // A newer notice shows over the problem for its time.
  t.true(lastFrame()?.includes('Nothing to undo'))
  t.false(lastFrame()?.includes('sox stopped'))
  stdin.write('\u{1B}') // Esc puts the problem away, and keeps the notice
  await delay(40)
  t.true(lastFrame()?.includes('Nothing to undo'))
  // The help still lists it, on its last page.
  stdin.write('?')
  t.true(await eventually(() => lastFrame()?.includes('1/')))
  stdin.write('\u{1B}[F') // End: no page key, so it stays
  for (let page = 0; page < 3; page++) {
    stdin.write(PAGE_DOWN)
    // eslint-disable-next-line no-await-in-loop
    await delay(30)
  }

  t.true(await eventually(() => lastFrame()?.includes('! sox stopped')))
  unmount()
})

test('with no sound, estimated releases do not leave notes ringing', async (t) => {
  const { lastFrame, stdin, unmount } = renderApp()
  await delay(20)
  stdin.write('a')
  stdin.write('s')
  await delay(700)
  stdin.write('n') // Pedal on
  await delay(20)
  const frame = lastFrame() ?? ''
  t.true(pedalDown(frame))
  // The line under the keyboard lists what's playing: nothing.
  t.false(frame.includes('C4 D4'))
  unmount()
})

test.serial(
  'a move to another player is a message, and a later failure shows over it',
  async (t) => {
    const { output, notice, problem, listening } = recordingOutput(
      'stream',
      fakeLoopEngine()
    )
    const { lastFrame, unmount } = renderApp({ output })
    t.true(await eventually(listening))
    notice('sox stopped, so sound moved to ffplay')
    t.true(
      await eventually(() => lastFrame()?.includes('sound moved to ffplay'))
    )
    problem(
      'Sound players keep stopping, so sound is off. Restart tPiano to try again.'
    )
    t.true(
      await eventually(() =>
        lastFrame()?.includes('Sound players keep stopping')
      )
    )
    t.false(lastFrame()?.includes('sound moved to ffplay'))
    unmount()
  }
)

test.serial(
  'without key releases, quick taps on N turn the pedal on and off',
  async (t) => {
    const { lastFrame, stdin, unmount } = renderApp()
    await delay(20)
    stdin.write('n')
    await delay(20)
    t.true(await eventually(() => pedalDown(lastFrame())))
    await delay(280)
    stdin.write('n')
    await delay(200)
    t.true(await eventually(() => !pedalDown(lastFrame())))
    await delay(100)
    stdin.write('n')
    await delay(200)
    t.true(await eventually(() => pedalDown(lastFrame())))
    unmount()
  }
)

test.serial(
  'without key releases, holding N down keeps the pedal on',
  async (t) => {
    const { lastFrame, stdin, unmount } = renderApp()
    await delay(20)
    stdin.write('n')
    await delay(450)
    // Auto-repeat: a first repeat after a delay, then a quick steady stream.
    for (let index = 0; index < 8; index++) {
      stdin.write('n')
      // eslint-disable-next-line no-await-in-loop -- repeats come one by one
      await delay(35)
    }

    await delay(250)
    t.true(await eventually(() => pedalDown(lastFrame())))
    unmount()
  }
)

test.serial(
  'without key releases, Space and a capital N leave the pedal off',
  async (t) => {
    const { lastFrame, stdin, unmount } = renderApp()
    await delay(20)
    stdin.write('N') // Shift+N
    await delay(200)
    t.false(pedalDown(lastFrame()))
    stdin.write(' ')
    await delay(200)
    t.false(pedalDown(lastFrame()))
    unmount()
  }
)

test.serial(
  'without key releases, holding X moves up one octave',
  async (t) => {
    const { lastFrame, stdin, unmount } = renderApp()
    await delay(20)
    stdin.write('x')
    await delay(450)
    for (let index = 0; index < 8; index++) {
      stdin.write('x')
      // eslint-disable-next-line no-await-in-loop -- repeats come one by one
      await delay(35)
    }

    await delay(250)
    t.true(await eventually(() => lastFrame()?.includes('octave 5')))
    unmount()
  }
)

/**
Make the test terminal `columns` wide, as a resize does.
*/
const widen = (
  stdout: ReturnType<typeof renderApp>['stdout'],
  columns: number
) => {
  Object.defineProperty(stdout, 'columns', {
    get: () => columns,
    configurable: true,
  })
  stdout.emit('resize')
}

test('two arrow presses in one read move two octaves', async (t) => {
  const { lastFrame, stdin, stdout, unmount } = renderApp({
    initialOctaves: 4,
  })
  widen(stdout, 160)
  t.true(await reading(stdin))
  t.true(await eventually(() => lastFrame()?.includes('C8')))
  stdin.write('\u{1B}[D\u{1B}[D') // ← twice
  t.true(await eventually(() => !lastFrame()?.includes('C7')))
  t.true(lastFrame()?.includes('C6'))
  stdin.write('\u{1B}[C\u{1B}[C') // → twice
  t.true(await eventually(() => lastFrame()?.includes('C8')))
  unmount()
})

test('→ in a narrow window keeps the octaves asked for', async (t) => {
  const { lastFrame, stdin, stdout, unmount } = renderApp({
    initialOctaves: 4,
  })
  widen(stdout, 160)
  t.true(await reading(stdin))
  t.true(await eventually(() => lastFrame()?.includes('C8')))
  // Two octaves fit.
  widen(stdout, 100)
  t.true(await eventually(() => !lastFrame()?.includes('C7')))
  stdin.write('\u{1B}[C') // →
  await delay(40)
  widen(stdout, 160)
  t.true(await eventually(() => lastFrame()?.includes('C8')))
  unmount()
})

test('` opens the sample sets and leaves the roll where it is', async (t) => {
  const kept: string[] = []
  const { output } = recordingOutput('stream', fakeLoopEngine())
  const { lastFrame, stdin, unmount } = renderApp({
    output,
    sampleDirectory: path.join(os.tmpdir(), 'tpiano-no-sets-here'),
    onRollChange(roll) {
      kept.push(roll)
      return undefined
    },
  })
  t.true(await reading(stdin))
  stdin.write(kittyKey('`') + kittyKey('`', 'release')) // ` down and up
  t.true(await eventually(() => lastFrame()?.includes('Play a sample set')))
  stdin.write(kittyKey('`') + kittyKey('`', 'release')) // ` again closes it
  t.true(await eventually(() => !lastFrame()?.includes('Play a sample set')))
  stdin.write(
    kittyKey('`', 'press', { shift: true }) +
      kittyKey('`', 'release', { shift: true })
  ) // Shift+` down and up
  await delay(50)
  t.false(lastFrame()?.includes('Play a sample set'))
  t.false(lastFrame()?.includes('Piano roll:'))
  t.deepEqual(kept, [])
  unmount()
})

test('two R presses in one read move the roll on twice', async (t) => {
  const kept: string[] = []
  const { output } = recordingOutput('stream', fakeLoopEngine())
  const { lastFrame, stdin, unmount } = renderApp({
    output,
    onRollChange(roll) {
      kept.push(roll)
      return undefined
    },
  })
  t.true(await reading(stdin))
  // R down and up, twice
  stdin.write(
    kittyKey('r') +
      kittyKey('r', 'release') +
      kittyKey('r') +
      kittyKey('r', 'release')
  )
  t.true(
    await eventually(() =>
      lastFrame()?.includes('Piano roll: beside the keyboard')
    )
  )
  t.deepEqual(kept, ['below', 'beside'])
  unmount()
})

test('the help fits on one page in a tall window', async (t) => {
  const { lastFrame, stdin, stdout, unmount } = renderApp()
  resize(stdout, 100, 30)
  t.true(await reading(stdin))
  stdin.write('?')
  t.true(await eventually(() => lastFrame()?.includes('Ctrl+C')))
  t.true(lastFrame()?.includes("A–'"))
  t.false(lastFrame()?.includes('1/2'))
  t.true(lastFrame()?.includes('? or Esc closes help'))
  t.false(lastFrame()?.includes('PgUp'))
  unmount()
})

/**
The help's page line, "2/3", if the frame has one.
*/
const helpPage = (frame = '') => {
  const [page, pages] =
    frame
      .split('\n')
      .map((line) => line.trim())
      .find((line) => /^\d+\/\d+$/v.test(line))
      ?.split('/') ?? []
  return page === undefined ? undefined : { page, pages }
}

for (const [columns, rows] of [
  [80, 24],
  [60, 20],
  [MIN_COLUMNS, MIN_ROWS],
] as const) {
  test(`every key in the help can be reached at ${columns}×${rows}`, async (t) => {
    const { lastFrame, stdin, stdout, unmount } = renderApp()
    resize(stdout, columns, rows)
    t.true(await reading(stdin))
    stdin.write('?')
    t.true(await eventually(() => helpPage(lastFrame())?.page === '1'))
    t.true(lastFrame()?.includes('turn pages'))
    let seen = lastFrame() ?? ''
    for (
      let page = 0;
      page < 12 && helpPage(lastFrame())?.page !== helpPage(lastFrame())?.pages;
      page++
    ) {
      const before = lastFrame()
      stdin.write(PAGE_DOWN)
      // eslint-disable-next-line no-await-in-loop
      t.true(await eventually(() => lastFrame() !== before))
      seen += lastFrame() ?? ''
    }

    for (const [keys] of helpSections().flatMap(([, keyRows]) => keyRows)) {
      t.true(seen.includes(keys), keys)
    }

    unmount()
  })
}

test('↑ ↓ and Page Up and Down turn the help, and other keys wait', async (t) => {
  const { events, output } = recordingOutput()
  const { lastFrame, stdin, stdout, unmount } = renderApp({ output })
  resize(stdout, 60, 20)
  t.true(await reading(stdin))
  stdin.write('?')
  t.true(await eventually(() => lastFrame()?.includes('1/4')))
  stdin.write('\u{1B}[B') // ↓
  t.true(await eventually(() => lastFrame()?.includes('2/4')))
  t.true(lastFrame()?.includes('octave 4'))
  stdin.write(PAGE_DOWN + PAGE_DOWN + PAGE_DOWN) // One past the end
  t.true(await eventually(() => lastFrame()?.includes('4/4')))
  stdin.write('\u{1B}[A') // ↑
  t.true(await eventually(() => lastFrame()?.includes('3/4')))
  stdin.write(PAGE_UP + PAGE_UP)
  t.true(await eventually(() => lastFrame()?.includes('1/4')))
  // Keys behind the help don't act: no note, no octave.
  stdin.write('a')
  stdin.write('x')
  await delay(40)
  t.deepEqual(events, [])
  t.true(lastFrame()?.includes('octave 4'))
  // Closed and opened again, the help starts on its first page.
  stdin.write('?')
  t.true(await eventually(() => lastFrame()?.includes("A–' play")))
  stdin.write('?')
  t.true(await eventually(() => lastFrame()?.includes('1/4')))
  unmount()
})

test('Page Down and Esc in the help leave the last loop offered', async (t) => {
  const { output } = recordingOutput('stream', fakeLoopEngine())
  const { lastFrame, stdin, stdout, unmount } = renderApp({
    output,
    lastLoop: LAST_LOOP,
  })
  resize(stdout, 60, 20)
  t.true(await reading(stdin))
  stdin.write('?')
  t.true(await eventually(() => lastFrame()?.includes('1/4')))
  stdin.write(PAGE_DOWN)
  t.true(await eventually(() => lastFrame()?.includes('2/4')))
  t.false(lastFrame()?.includes('Starting fresh'))
  stdin.write('\u{1B}')
  t.true(await eventually(() => lastFrame()?.includes('Space plays')))
  t.false(lastFrame()?.includes('Starting fresh'))
  unmount()
})

test('the help says how --sync works under its keys', async (t) => {
  const link = fakeLink('follower', {}, ['tdrums', 'tpiano'])
  const { lastFrame, stdin, stdout, unmount } = renderApp({ sync: link })
  resize(stdout, 100, 30)
  t.true(await reading(stdin))
  stdin.write('?')
  t.true(
    await eventually(() =>
      lastFrame()?.includes('In time with other apps (--sync)')
    )
  )
  t.true(lastFrame()?.includes('Key releases: estimated'))
  t.true(lastFrame()?.includes('Piano roll: ● a note of the newest layer'))
  unmount()
})

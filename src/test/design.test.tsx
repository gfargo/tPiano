import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'ava'
import { headerLayout, playerText } from '../app.js'
import { cutAtWord, firstFitting, textWidth } from '../fit.js'
import { loopLineParts, type LoopView } from '../components/loop-line.js'
import { layoutPianoRoll } from '../components/piano-roll.js'
import {
  modeLine,
  PICKER_FOOTER,
  pickerFooter,
} from '../components/sample-picker.js'
import type { KeptLoop } from '../loop-file.js'
import { BAR_TICKS } from '../looper.js'
import {
  eventually,
  reading,
  recordingOutput,
  renderSized,
} from './app-helpers.js'
import { FakeEngine } from './helpers.js'

/*
What the screens show as the window narrows: lines lose their least useful
parts rather than being cut off mid-word.
*/

const STATE = { octave: 4, sustain: false, taking: 'off' as const }

test('the first choice that fits is taken, or the last', (t) => {
  t.is(
    firstFitting(['a long one', 'short'], 5, (text) => text),
    'short'
  )
  t.is(
    firstFitting(['a long one', 'short'], 10, (text) => text),
    'a long one'
  )
  t.is(
    firstFitting(['a long one', 'still long'], 3, (text) => text),
    'still long'
  )
  t.is(textWidth('━━ ● ▶'), 6)
})

test('a long message is cut at the end of a word', (t) => {
  const text = 'Opened your last loop: 2 bars, 14 notes at 96 bpm'
  t.is(cutAtWord(text, 60), text)
  t.is(cutAtWord(text, 42), 'Opened your last loop: 2 bars, 14 notes…')
  t.is(cutAtWord(text, 30), 'Opened your last loop: 2 bars…')
  // A path has no word to end on.
  t.is(
    cutAtWord('Saved /a/very/long/path/to/a/file.mid', 20),
    'Saved /a/very/long/…'
  )
  t.is(cutAtWord(' ', 42), ' ')
})

test('the header drops the release note, then the title, then the player', (t) => {
  const output = playerText({ hasSound: true, muted: false, name: 'sox' })
  // "tPiano  octave 4  sustain off  sound: sox  releases estimated" is 61.
  t.deepEqual(
    headerLayout({
      ...STATE,
      width: 61,
      sound: 'piano',
      output,
      estimated: true,
    }),
    {
      title: true,
      output: 'sound: sox',
      estimated: true,
    }
  )
  t.deepEqual(
    headerLayout({
      ...STATE,
      width: 60,
      sound: 'piano',
      output,
      estimated: true,
    }),
    {
      title: true,
      output: 'sound: sox',
    }
  )
  // "tPiano  octave 4  sustain off  sound: sox" is 41.
  t.deepEqual(headerLayout({ ...STATE, width: 40, sound: 'piano', output }), {
    title: false,
    output: 'sound: sox',
  })
  // The player's name goes last of all.
  t.deepEqual(
    headerLayout({
      ...STATE,
      taking: 'recording',
      width: 42,
      sound: 'electric-piano',
      output,
    }),
    { title: false, label: 'e-piano' }
  )
})

test('the header always says when there is no sound', (t) => {
  const muted = playerText({ hasSound: true, muted: true, name: 'sox' })
  const none = playerText({ hasSound: false, muted: true, name: 'sox' })
  const off = playerText({ hasSound: false, muted: true, name: 'off' })
  t.deepEqual(muted, { full: 'sound: muted', short: 'muted' })
  t.deepEqual(none, {
    full: 'sound: no player found (see --help)',
    short: 'no player',
  })
  t.deepEqual(off, { full: 'sound: off', short: 'sound: off' })
  t.deepEqual(
    headerLayout({ ...STATE, width: 42, sound: 'piano', output: none }),
    { title: false, output: 'no player' }
  )
  t.deepEqual(
    headerLayout({
      ...STATE,
      taking: 'recording',
      width: 42,
      sound: 'electric-piano',
      output: muted,
    }),
    { title: false, label: 'e-piano', output: 'muted' }
  )
})

const VIEW: LoopView = {
  state: 'playing',
  tempo: 96,
  bars: 2,
  recordedBars: 0,
  closingBars: 1,
  layers: 2,
  position: 0.3,
  bar: 1,
  beat: 3,
  metronome: false,
  quantize: '1/8',
}

const line = (parts: ReturnType<typeof loopLineParts>) =>
  [`${parts.mark} ${parts.text}`, parts.dim].filter(Boolean).join('  ')

test('the loop line drops its settings, layers and tempo before its hint', (t) => {
  t.is(
    line(loopLineParts(VIEW, 90)),
    '▶ ━━━━──────── 1.3  2 bars  2 layers  96 bpm  click off  snap 1/8  Enter overdubs'
  )
  t.is(
    line(loopLineParts(VIEW, 60)),
    '▶ ━━━━──────── 1.3  2 bars  2 layers  96 bpm  Enter overdubs'
  )
  t.is(
    line(loopLineParts(VIEW, 50)),
    '▶ ━━━━──────── 1.3  2 bars  96 bpm  Enter overdubs'
  )
  t.is(
    line(loopLineParts(VIEW, 42)),
    '▶ ━━━━──────── 1.3  2 bars  Enter overdubs'
  )
  t.is(line(loopLineParts(VIEW, 30)), '▶ ━━━━──────── 1.3  2 bars')
  // Counting in and recording keep a shorter hint before losing it.
  t.is(
    line(
      loopLineParts(
        { ...VIEW, state: 'armed', beat: 2, metronome: true, quantize: 'off' },
        42
      )
    ),
    '● counting in  beat 2  play to start'
  )
  t.is(
    line(
      loopLineParts(
        { ...VIEW, state: 'first', recordedBars: 1, quantize: 'off' },
        42
      )
    ),
    '● recording bar 1  96 bpm  Enter closes'
  )
  t.is(
    line(loopLineParts({ ...VIEW, state: 'stopped', bars: 0, layers: 0 }, 42)),
    '○ loop  96 bpm  click off  Enter records'
  )
  // Space plays a stopped loop, as in the other apps.
  t.is(
    line(loopLineParts({ ...VIEW, state: 'stopped' }, 60)),
    '■ loop stopped  2 bars  2 layers  96 bpm  Space plays'
  )
})

/**
Play waits for the shared bar, two and a half beats away at 96 bpm.
*/
const WAIT = { startsAt: 1001.5625, now: 1000, tempo: 96 }

test('waiting for the shared bar, the loop line counts down the beats', (t) => {
  const waiting = { ...VIEW, wait: WAIT }
  t.is(
    line(loopLineParts(waiting, 100)),
    '▶ starts on the next bar, in 3 beats  2 bars  2 layers  96 bpm  click off  snap 1/8  Enter overdubs'
  )
  t.is(
    line(loopLineParts(waiting, 60)),
    '▶ starts on the next bar, in 3 beats  96 bpm  Enter overdubs'
  )
  t.is(line(loopLineParts(waiting, 40)), '▶ starts on the next bar, in 3 beats')
  // Narrower, the countdown shortens as it does in the other apps, and
  // keeps the beat count.
  t.is(line(loopLineParts(waiting, 30)), '▶ starts in 3 beats')
  t.is(line(loopLineParts(waiting, 20)), '▶ starts in 3 beats')
  t.is(loopLineParts(waiting, 60).textColor, 'yellow')
  t.is(
    line(loopLineParts({ ...waiting, state: 'overdub' }, 60)),
    '● starts on the next bar, in 3 beats  96 bpm  Enter stops'
  )
  // From the downbeat on, the line is as it was.
  t.is(
    line(loopLineParts({ ...VIEW, wait: { ...WAIT, now: 1001.5625 } }, 42)),
    '▶ ━━━━──────── 1.3  2 bars  Enter overdubs'
  )
  t.is(loopLineParts(VIEW, 60).textColor, undefined)
})

test('every loop line fits, in every state, at every width from the smallest', (t) => {
  const states: LoopView[] = [
    { ...VIEW, state: 'stopped', bars: 0, layers: 0 },
    { ...VIEW, state: 'stopped' },
    { ...VIEW, state: 'armed' },
    { ...VIEW, state: 'first', recordedBars: 12, closingBars: 16 },
    VIEW,
    { ...VIEW, state: 'overdub', layers: 12 },
    { ...VIEW, wait: WAIT },
    { ...VIEW, state: 'overdub', layers: 12, wait: WAIT },
  ]
  for (const view of states) {
    for (let width = 34; width <= 100; width++) {
      const parts = loopLineParts(view, width)
      t.true(textWidth(line(parts)) <= width, `${view.state} at ${width}`)
      t.false(line(parts).endsWith('  '))
    }
  }
})

test('an empty roll draws the longest hint that fits, or none', (t) => {
  const hint = ['The roll fills in when the loop closes', 'Fills in']
  const middle = (width: number) =>
    layoutPianoRoll({
      notes: [],
      loopTicks: 0,
      position: undefined,
      width,
      height: 4,
      hint,
    })[2]!
      .map((cell) => cell.char)
      .join('')
  t.true(middle(60).includes(' The roll fills in when the loop closes '))
  t.true(middle(30).includes(' Fills in '))
  t.false(middle(30).includes('The roll'))
  t.false(middle(12).includes('Fills'))
})

test('the picker footer fits, and offers only Esc with no sets', (t) => {
  const sets = [{ name: 'hum' }] as unknown as Parameters<
    typeof pickerFooter
  >[0]['sets']
  t.is(pickerFooter({ sets }, 80), PICKER_FOOTER)
  t.is(pickerFooter({ sets }, 50), '↑ ↓ hear  Tab mode  Enter play  Esc close')
  t.is(pickerFooter({ sets }, 40), 'Tab mode  Enter play  Esc close')
  t.is(pickerFooter({ sets: [] }, 80), 'Esc close')
  t.deepEqual(modeLine('pitched', 80), {
    mode: 'pitched: one sound on every key, higher or lower',
    tab: true,
  })
  t.deepEqual(modeLine('pitched', 58), {
    mode: 'pitched: one sound on every key, higher or lower',
    tab: false,
  })
  t.deepEqual(modeLine('keys', 42), {
    mode: 'keys: a slice on each key',
    tab: false,
  })
})

const LOOP: KeptLoop = {
  tempo: 110,
  quantize: 'off',
  click: false,
  beatsPerBar: 4,
  loopTicks: BAR_TICKS * 2,
  layers: [
    [
      { midi: 60, tick: 0, length: 96, velocity: 80 },
      { midi: 64, tick: 192, length: 96, velocity: 80 },
    ],
    [{ midi: 67, tick: 384, length: 96, velocity: 80 }],
  ],
}

test('at the smallest window no line of the piano is cut off', async (t) => {
  const engine = new FakeEngine()
  const { output } = recordingOutput('stream', engine)
  const { lastFrame, unmount } = renderSized(
    {
      output,
      muted: true,
      lastLoop: LOOP,
      openLastLoop: true,
    },
    44,
    12
  )
  t.true(
    await eventually(() =>
      // At 44 columns the tempo makes way for the hint.
      lastFrame()?.includes('■ loop stopped  2 bars  Space plays')
    )
  )
  const lines = () => lastFrame()?.split('\n') ?? []
  t.true(
    await eventually(() =>
      lines().includes(' Opened your last loop: 2 bars, 3 notes at…')
    ),
    lastFrame()
  )
  t.is(lines()[0]?.trim(), 'octave 4  sustain off  sound: muted')
  t.is(lines().at(-1)?.trim(), 'N pedal  Z X octave  ? help')
  unmount()
})

test('with no sets saved, the picker offers only Esc', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'tpiano-design-'))
  t.teardown(() => {
    fs.rmSync(directory, { recursive: true, force: true })
  })
  const { output } = recordingOutput()
  const { lastFrame, stdin, unmount } = renderSized(
    { output, sampleDirectory: directory },
    60,
    20
  )
  t.true(await reading(stdin))
  stdin.write('`')
  t.true(await eventually(() => lastFrame()?.includes('No sample sets')))
  t.is(lastFrame()?.trimEnd().split('\n').at(-1)?.trim(), 'Esc close')
  unmount()
})

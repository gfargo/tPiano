import test from 'ava'
import { offerText, type AppProps } from '../app.js'
import { type KeptLoop } from '../loop-file.js'
import { BAR_TICKS, type Looper } from '../looper.js'
import {
  LAST_LOOP,
  delay,
  eventually,
  fakeLoopEngine,
  reading,
  recordingOutput,
  renderApp,
} from './app-helpers.js'
import { FakeLink, LINK_START } from './helpers.js'

/**
Waits up to a second for the screen to show `text`: a busy test run can
take longer than a fixed delay to redraw.
*/
const shows = async (
  lastFrame: () => string | undefined,
  text: string
): Promise<boolean> => {
  for (let tries = 0; tries < 50; tries++) {
    if (lastFrame()?.includes(text)) {
      return true
    }

    // eslint-disable-next-line no-await-in-loop
    await delay(20)
  }

  return false
}

test.serial(
  'with --sync, the status line says who leads and who plays',
  async (t) => {
    const link = new FakeLink('follower', {}, ['tdrums', 'tpiano'])
    const { lastFrame, unmount } = renderApp({ sync: link })
    t.true(await shows(lastFrame, 'sync: following tdrums'))
    // The leader quit and tPiano took over.
    link.announce(['tpiano'], 'leader')
    t.true(await shows(lastFrame, 'sync: leading, no other apps yet'))
    link.announce(['tpiano', 'tband'])
    t.true(await shows(lastFrame, 'sync: leading (tband)'))
    unmount()
  }
)

test.serial(
  'with --sync, the tempo goes to and comes from the other apps',
  async (t) => {
    const engine = fakeLoopEngine()
    const { output } = recordingOutput('stream', engine)
    const link = new FakeLink('follower', { tempo: 110 }, ['tdrums', 'tpiano'])
    const { lastFrame, stdin, unmount } = renderApp({
      output: {
        ...output,
        loopEngine: engine,
        frameClock: {
          heardAt: (frame) => LINK_START + frame / engine.sampleRate,
          frameHeardAt: (time) => (time - LINK_START) * engine.sampleRate,
        },
      },
      sync: link,
    })
    // Following, tPiano starts at the leader's tempo.
    t.true(await shows(lastFrame, '110 bpm'))
    link.change(125, 'tdrums')
    t.true(await shows(lastFrame, '125 bpm'))
    t.true(lastFrame()?.includes('tdrums set the tempo to 125 BPM'))
    t.deepEqual(link.tempos, [])
    stdin.write('=')
    t.true(await shows(lastFrame, '126 bpm'))
    t.deepEqual(link.tempos, [126])
    unmount()
  }
)

test('a new sound gets the loop’s notes ready first, then the keys’', async (t) => {
  const { output, preparedNotes } = recordingOutput('stream', fakeLoopEngine())
  const { lastFrame, stdin, unmount } = renderApp({
    output,
    lastLoop: {
      ...LAST_LOOP,
      layers: [
        [
          { midi: 30, tick: 0, length: 96, velocity: 80 },
          { midi: 100, tick: 192, length: 96, velocity: 80 },
        ],
        [{ midi: 30, tick: 384, length: 96, velocity: 80 }],
      ],
    },
    openLastLoop: true,
  })
  t.true(await reading(stdin))
  const asked = preparedNotes.length
  stdin.write('v')
  t.true(await shows(lastFrame, 'Sound: '))
  t.true(await eventually(() => preparedNotes.length > asked))
  const notes = preparedNotes.at(-1)!
  t.deepEqual(notes.slice(0, 2), [30, 100])
  t.true(notes.includes(60), 'the keys’ notes follow')
  unmount()
})

test('offers the last loop, and Space opens and plays it', async (t) => {
  const engine = fakeLoopEngine()
  const { output } = recordingOutput('stream', engine)
  const { lastFrame, stdin, unmount } = renderApp({
    output,
    lastLoop: LAST_LOOP,
  })
  t.true(
    await shows(
      lastFrame,
      'Your last loop is kept (2 bars, 3 notes at 110 bpm): Space plays it, any other key starts fresh'
    )
  )
  t.true(lastFrame()?.includes('Enter records'))
  await reading(stdin)
  stdin.write('\u{1B}[32u') // Space
  t.true(
    await shows(lastFrame, 'Opened your last loop: 2 bars, 3 notes at 110 bpm')
  )
  t.true(lastFrame()?.includes('2 bars  2 layers'))
  t.true(lastFrame()?.includes('110 bpm'))
  t.true(lastFrame()?.includes('Enter overdubs'))
  t.false(lastFrame()?.includes('any other key starts fresh'))
  unmount()
})

test('any other key starts fresh, and still plays', async (t) => {
  const engine = fakeLoopEngine()
  const { output, events } = recordingOutput('stream', engine)
  const { lastFrame, stdin, unmount } = renderApp({
    output,
    lastLoop: LAST_LOOP,
  })
  t.true(await shows(lastFrame, 'Space plays it'))
  await reading(stdin)
  // The help leaves the offer open.
  stdin.write('?')
  t.true(await shows(lastFrame, '? or Esc closes help'))
  t.true(lastFrame()?.includes('any other key starts fresh'))
  stdin.write('?')
  t.true(await shows(lastFrame, "A–' play"))
  t.true(lastFrame()?.includes('any other key starts fresh'))
  stdin.write('\u{1B}[97u') // A down
  t.true(await shows(lastFrame, 'Starting fresh'))
  t.true(events.includes('on 60'))
  stdin.write('\u{1B}[97;1:3u') // A up
  // Space is the loop's play key again: with no loop, it counts in.
  stdin.write('\u{1B}[32u')
  t.true(await shows(lastFrame, 'counting in'))
  unmount()
})

test('with --last-loop the last loop is open from the start', async (t) => {
  const engine = fakeLoopEngine()
  const { output } = recordingOutput('stream', engine)
  const { lastFrame, unmount } = renderApp({
    output,
    lastLoop: LAST_LOOP,
    openLastLoop: true,
  })
  t.true(
    await shows(lastFrame, 'Opened your last loop: 2 bars, 3 notes at 110 bpm')
  )
  t.true(lastFrame()?.includes('loop stopped  2 bars  2 layers'))
  t.false(lastFrame()?.includes('any other key starts fresh'))
  unmount()
})

test('the notice from the start shows once the offer is answered', async (t) => {
  const engine = fakeLoopEngine()
  const { output } = recordingOutput('stream', engine)
  const notice = 'settings.json: tempo 999 is out of range, so it was left out'
  const { lastFrame, stdin, unmount } = renderApp({
    output,
    lastLoop: LAST_LOOP,
    notice,
  })
  t.true(await shows(lastFrame, 'Space plays it'))
  await reading(stdin)
  stdin.write('\u{1B}[97u') // A down
  // What just happened shows over the problem; Esc puts the problem away.
  t.true(await shows(lastFrame, 'Starting fresh'))
  t.false(lastFrame()?.includes(notice))
  stdin.write('\u{1B}')
  t.true(await eventually(() => !lastFrame()?.includes(notice)))
  unmount()
})

test('the notice from the start shows with a loop opened by --last-loop', async (t) => {
  const engine = fakeLoopEngine()
  const { output } = recordingOutput('stream', engine)
  const { lastFrame, stdin, unmount } = renderApp({
    output,
    lastLoop: LAST_LOOP,
    openLastLoop: true,
    notice: "Couldn't reach the other apps to sync, so tPiano plays on its own",
  })
  t.true(await reading(stdin))
  // What just happened shows over what went wrong, for its time.
  t.true(await shows(lastFrame, 'Opened your last loop'))
  // Esc puts away what the line shows.
  stdin.write('\u{1B}')
  t.true(await eventually(() => !lastFrame()?.includes("Couldn't reach")))
  unmount()
})

test.serial(
  'following with --sync, Space opens the last loop at the leader tempo',
  async (t) => {
    const engine = fakeLoopEngine()
    const { output } = recordingOutput('stream', engine)
    const link = new FakeLink('follower', { tempo: 124 }, ['tdrums', 'tpiano'])
    const { lastFrame, stdin, unmount } = renderApp({
      output: {
        ...output,
        loopEngine: engine,
        frameClock: {
          heardAt: (frame) => LINK_START + frame / engine.sampleRate,
          frameHeardAt: (time) => (time - LINK_START) * engine.sampleRate,
        },
      },
      sync: link,
      lastLoop: LAST_LOOP,
    })
    t.true(await shows(lastFrame, 'Space plays it'))
    await reading(stdin)
    stdin.write('\u{1B}[32u') // Space
    t.true(
      await shows(
        lastFrame,
        'Opened your last loop: 2 bars, 3 notes at 124 bpm'
      )
    )
    t.true(lastFrame()?.includes('124 bpm'))
    // The band's tempo is the leader's to set.
    t.deepEqual(link.tempos, [])
    unmount()
  }
)

test.serial(
  'leading with --sync, Space opens the last loop at its own tempo',
  async (t) => {
    const engine = fakeLoopEngine()
    const { output } = recordingOutput('stream', engine)
    const link = new FakeLink('leader', { tempo: 96 }, ['tpiano', 'tdrums'])
    const { lastFrame, stdin, unmount } = renderApp({
      output: {
        ...output,
        loopEngine: engine,
        frameClock: {
          heardAt: (frame) => LINK_START + frame / engine.sampleRate,
          frameHeardAt: (time) => (time - LINK_START) * engine.sampleRate,
        },
      },
      loop: { tempo: 96 },
      sync: link,
      lastLoop: LAST_LOOP,
    })
    t.true(await shows(lastFrame, 'Space plays it'))
    await reading(stdin)
    stdin.write('\u{1B}[32u') // Space
    t.true(
      await shows(
        lastFrame,
        'Opened your last loop: 2 bars, 3 notes at 110 bpm'
      )
    )
    t.deepEqual(link.tempos, [110])
    unmount()
  }
)

/**
A one-bar loop at 60 bpm, opened stopped: Space plays it.
*/
const ONE_BAR: KeptLoop = {
  tempo: 60,
  quantize: 'off',
  click: false,
  beatsPerBar: 4,
  loopTicks: BAR_TICKS,
  layers: [[{ midi: 60, tick: 0, length: 96, velocity: 80 }]],
}

test.serial(
  'with --sync, Space counts down the beats to the shared bar, then plays',
  async (t) => {
    const engine = fakeLoopEngine()
    const { output } = recordingOutput('stream', engine)
    // Frame 0 is heard at 1000 s, and the next shared bar is at 1003.5 s,
    // heard from frame 33 600: three and a half beats away at 60 bpm.
    const link = new FakeLink(
      'leader',
      { tempo: 60, anchor: LINK_START + 3.5 },
      ['tpiano', 'tdrums']
    )
    const { lastFrame, stdin, unmount } = renderApp({
      output: {
        ...output,
        loopEngine: engine,
        frameClock: {
          heardAt: (frame) => LINK_START + frame / engine.sampleRate,
          frameHeardAt: (time) => (time - LINK_START) * engine.sampleRate,
        },
      },
      loop: { tempo: 60 },
      sync: link,
      lastLoop: ONE_BAR,
      openLastLoop: true,
    })
    t.true(await shows(lastFrame, 'Space plays'))
    await reading(stdin)
    stdin.write('\u{1B}[32u') // Space
    t.true(await shows(lastFrame, 'starts on the next bar, in 4 beats'))
    // The screen redraws as the beats go by.
    engine.advance(engine.sampleRate)
    t.true(await shows(lastFrame, 'starts on the next bar, in 3 beats'))
    engine.advance(2 * engine.sampleRate)
    t.true(await shows(lastFrame, 'starts on the next bar, in 1 beat'))
    // From the downbeat on, the line shows where the loop is.
    engine.advance(engine.sampleRate)
    t.true(await shows(lastFrame, '1.1  1 bar'))
    t.false(lastFrame()?.includes('next bar'))
    unmount()
  }
)

test('without --sync, Space plays at once with no countdown', async (t) => {
  const engine = fakeLoopEngine()
  const { output } = recordingOutput('stream', engine)
  const { lastFrame, stdin, unmount } = renderApp({
    output,
    loop: { tempo: 60 },
    lastLoop: ONE_BAR,
    openLastLoop: true,
  })
  t.true(await shows(lastFrame, 'Space plays'))
  await reading(stdin)
  stdin.write('\u{1B}[32u') // Space
  t.true(await shows(lastFrame, 'Enter overdubs'))
  // The engine's clock stands still, 10 ms before the loop starts, over
  // more than one redraw: still no countdown.
  await delay(250)
  const frame = lastFrame() ?? ''
  t.true(frame.includes('Enter overdubs'))
  t.false(frame.includes('next bar'))
  t.notRegex(frame, /\bin \d/v)
  unmount()
})

test('without a stream player there is no loop to offer', async (t) => {
  const { output } = recordingOutput('file')
  const { lastFrame, unmount } = renderApp({ output, lastLoop: LAST_LOOP })
  await delay(20)
  t.false(lastFrame()?.includes('Space plays it'))
  unmount()
})

test('keeps the loop through keepLoop, and says how it went', async (t) => {
  const engine = fakeLoopEngine()
  const { output } = recordingOutput('stream', engine)
  const given: Looper[] = []
  let closed = 0
  let report: Parameters<NonNullable<AppProps['keepLoop']>>[1] | undefined
  const { lastFrame, unmount } = renderApp({
    output,
    keepLoop(looper, told) {
      given.push(looper)
      report = told
      return () => {
        closed++
      }
    },
  })
  t.true(await eventually(() => report !== undefined))
  t.is(given.length, 1)
  report!.note('Your loop is kept for next time (it saves as you go)')
  t.true(await shows(lastFrame, 'Your loop is kept for next time'))
  report!.problem("Couldn't keep the loop: disk full")
  t.true(await shows(lastFrame, "Couldn't keep the loop: disk full"))
  unmount()
  t.is(closed, 1)
})

test('the offer says as much as the window has room for', (t) => {
  t.is(
    offerText(LAST_LOOP, 98),
    'Your last loop is kept (2 bars, 3 notes at 110 bpm): Space plays it, any other key starts fresh'
  )
  t.is(
    offerText(LAST_LOOP, 78),
    'Last loop (2 bars, 110 bpm): Space plays it, any other key starts fresh'
  )
  t.is(
    offerText(LAST_LOOP, 58),
    'Space plays your last loop, any other key starts fresh'
  )
  t.is(offerText(LAST_LOOP, 42), 'Space: last loop. Other keys: start fresh')
})

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import test from 'ava'
import type { StreamPlayer } from '@gfargo/tsoundkit/players'
import {
  PlayerSwitcher,
  SAMPLE_RATE,
  StreamOutput,
  type NoteSamples,
} from '../audio/output.js'
import { sine } from './helpers.js'

const samples: NoteSamples = {
  file: (midi) => `/samples/${midi}.wav`,
  sound: () => sine(440, 1, SAMPLE_RATE),
}

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'tpiano-switch-'))

/**
A fake player: a small Node script run with this Node. `once` makes later
runs quit at once, as a player whose sound device went away would.
*/
const fakePlayer = (
  name: string,
  behaviour: 'read' | 'quit' | 'stall' | 'fail',
  { once = false, quitMs = 400, say = '' } = {}
): StreamPlayer => {
  const marker = path.join(directory, `${name}.ran`)
  const script = path.join(directory, `${name}.mjs`)
  fs.writeFileSync(
    script,
    `import fs from 'node:fs'
if (${once} && fs.existsSync(${JSON.stringify(marker)})) process.exit(1)
fs.writeFileSync(${JSON.stringify(marker)}, '')
const behaviour = ${JSON.stringify(behaviour)}
if (behaviour === 'fail') process.exit(1)
if (behaviour === 'stall') { process.stdin.pause(); setInterval(() => {}, 1000) }
else process.stdin.resume()
if (behaviour === 'quit') setTimeout(() => {
  if (${JSON.stringify(say)}) console.error(${JSON.stringify(say)})
  process.exit(${say === '' ? 0 : 2})
}, ${quitMs})
`
  )
  return {
    name,
    command: process.execPath,
    args: () => [script],
    latency: 0.05,
  }
}

const wait = async (ms: number) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms)
  })

const until = async (check: () => boolean, ms = 6000) => {
  const end = Date.now() + ms
  while (!check() && Date.now() < end) {
    // eslint-disable-next-line no-await-in-loop -- polling
    await wait(20)
  }

  return check()
}

const setUp = (players: StreamPlayer[]) => {
  const output = new StreamOutput({
    name: players[0]!.name,
    sink: undefined,
    samples,
    startupSeconds: 1,
  })
  const notices: string[] = []
  const problems: string[] = []
  output.listen({
    notice(message) {
      notices.push(message)
    },
    problem(message) {
      problems.push(message)
    },
  })
  const switcher = new PlayerSwitcher(output, players, { settleMs: 100 })
  return { output, switcher, notices, problems }
}

test.serial(
  'sound moves to the next player when the first one quits',
  async (t) => {
    const first = fakePlayer('quits-once', 'quit', { once: true })
    const second = fakePlayer('keeps-reading', 'read')
    const { output, switcher, notices, problems } = setUp([first, second])
    t.is(await switcher.start(first), undefined)
    t.is(output.name, 'quits-once')
    t.true(await until(() => notices.length > 0))
    t.is(output.name, 'keeps-reading')
    t.deepEqual(notices, [
      'quits-once stopped (exit code 0), so sound moved to keeps-reading',
    ])
    t.deepEqual(problems, [])
    // The mixer, and so the loop, keeps going.
    const { frame } = output
    await wait(200)
    t.true(output.frame > frame)
    output.close()
  }
)

test.serial('the message says why a player stopped', async (t) => {
  const first = fakePlayer('complains', 'quit', {
    once: true,
    say: 'play FAIL coreaudio: can not open audio device',
  })
  const second = fakePlayer('carries-on', 'read')
  const { output, switcher, notices } = setUp([first, second])
  t.is(await switcher.start(first), undefined)
  t.true(await until(() => notices.length > 0))
  t.deepEqual(notices, [
    'complains stopped (play FAIL coreaudio: can not open audio device), so sound moved to carries-on',
  ])
  output.close()
})

test.serial('the same player is tried again first', async (t) => {
  const first = fakePlayer('hiccups', 'quit', { quitMs: 300 })
  const second = fakePlayer('spare', 'read')
  const { output, switcher, notices } = setUp([first, second])
  t.is(await switcher.start(first), undefined)
  t.true(await until(() => notices.length > 0))
  t.is(notices[0], 'hiccups stopped (exit code 0) and started again')
  t.is(output.name, 'hiccups')
  output.close()
})

test.serial('a player that stops reading is replaced', async (t) => {
  const first = fakePlayer('stalls', 'stall', { once: true })
  const second = fakePlayer('reads-on', 'read')
  const { output, switcher, notices } = setUp([first, second])
  t.is(await switcher.start(first), undefined)
  t.true(await until(() => notices.length > 0, 8000))
  t.is(output.name, 'reads-on')
  t.deepEqual(notices, [
    'stalls stopped taking audio, so sound moved to reads-on',
  ])
  output.close()
})

test.serial('with no player left, time goes on with no sound', async (t) => {
  const first = fakePlayer('only-once', 'quit', { once: true })
  const second = fakePlayer('broken', 'fail')
  const { output, switcher, notices, problems } = setUp([first, second])
  t.is(await switcher.start(first), undefined)
  t.true(await until(() => problems.length > 0))
  t.deepEqual(problems, [
    "only-once stopped (exit code 0) and no other player started, so there's no sound",
  ])
  t.deepEqual(notices, [])
  t.is(output.name, 'stopped')
  const { frame } = output
  await wait(200)
  t.true(output.frame > frame)
  output.close()
})

test.serial('a player that keeps quitting is given up on', async (t) => {
  const flaky = fakePlayer('flaky', 'quit', { quitMs: 150 })
  const { output, switcher, notices, problems } = setUp([flaky])
  t.is(await switcher.start(flaky), undefined)
  t.true(await until(() => problems.length > 0))
  t.is(notices.length, 3)
  t.deepEqual(problems, ["flaky keeps stopping, so there's no sound"])
  t.is(output.name, 'stopped')
  output.close()
})

test.serial('closing ends the player and moves nowhere', async (t) => {
  const first = fakePlayer('closes', 'read')
  const second = fakePlayer('never-used', 'read')
  const { output, switcher, notices, problems } = setUp([first, second])
  t.is(await switcher.start(first), undefined)
  output.close()
  await wait(300)
  t.deepEqual(notices, [])
  t.deepEqual(problems, [])
  t.false(fs.existsSync(path.join(directory, 'never-used.ran')))
})

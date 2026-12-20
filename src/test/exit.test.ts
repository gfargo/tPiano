import { spawn } from 'node:child_process'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import test from 'ava'
import { delay } from '@gfargo/tsoundkit/testing'
import { endProcess } from '../exit.js'

const child = fileURLToPath(new URL('exit-child.js', import.meta.url))

/**
Run the child that ends as tPiano does, and how it ended: its status, or
`hung` when it was still running after `ms`.
*/
const runChild = async (how: 'end' | 'exit', ms: number) =>
  new Promise<number | 'hung'>((resolve) => {
    const run = spawn(
      process.execPath,
      ['--stress-concurrent-allocation', child, how],
      { stdio: 'ignore' }
    )
    const timer = setTimeout(() => {
      run.kill('SIGKILL')
      resolve('hung')
    }, ms)
    run.once('exit', (code) => {
      clearTimeout(timer)
      resolve(code ?? -1)
    })
  })

test('ending sets the status and leaves the process to end on its own', async (t) => {
  const target: { exitCode?: typeof process.exitCode } = {}
  const exits: number[] = []
  endProcess(143, {
    target,
    exit(code) {
      exits.push(code)
    },
    ms: 30,
  })
  t.is(target.exitCode, 143)
  t.deepEqual(exits, [])
  // The process is made to end only when something still holds it open.
  await delay(80)
  t.deepEqual(exits, [143])
})

/*
On Node 22 on Linux, one run of twelve forced this short of memory hung even
ending on its own, where Node waits for V8's threads at the end of the event
loop (nodejs/node#54918). There process.exit() doesn't hang in tPiano's own
runs, 0 of 450, so the test is for Node 24 and later.
*/
const affected = Number(process.versions.node.split('.', 1)[0]) >= 24

;(affected ? test : test.skip)(
  'the process ends when V8 is short of memory as it quits',
  async (t) => {
    t.timeout(120_000)
    // Node's process.exit() hangs here on Node 24 and 26 before 26.15.1, in
    // about one run of three (nodejs/node#64274); in tPiano, in a few quits of
    // a hundred just after the note threads were busy. Twelve runs, four at a
    // time, all end.
    const ended: Array<number | 'hung'> = []
    for (let batch = 0; batch < 3; batch++) {
      const started = performance.now()
      // eslint-disable-next-line no-await-in-loop -- a few at a time
      const runs = await Promise.all(
        Array.from({ length: 4 }, async () => runChild('end', 30_000))
      )
      t.log(
        `${runs.join(' ')} in ${Math.round(performance.now() - started)} ms`
      )
      ended.push(...runs)
    }

    t.deepEqual(
      ended,
      ended.map(() => 0)
    )
  }
)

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

test('the process ends when V8 is short of memory as it quits', async (t) => {
  // Node's process.exit() hangs here on Node 24 and 26 before 26.15.1, about one
  // run in three (nodejs/node#64274); in tPiano, a few quits in a hundred
  // just after the note threads were busy. Sixteen runs at once all end.
  const ended = await Promise.all(
    Array.from({ length: 16 }, async () => runChild('end', 20_000))
  )
  t.deepEqual(
    ended,
    ended.map(() => 0)
  )
})

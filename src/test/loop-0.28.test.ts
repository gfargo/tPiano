import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'ava'
import { keepLoop } from '../keep-loop.js'
import { readLoop, serializeLoop } from '../loop-file.js'
import { Looper, PPQ } from '../looper.js'
import { FakeEngine } from './helpers.js'

/**
A loop saved by tPiano 0.28.0, before its looper moved to tSoundKit's:
recorded on 0.28.0's own Looper and written by its own keepLoop. Two bars
of 3/4 at 92 bpm on the 1/16 grid, a first take on the piano and the organ,
and an overdub on the "hum" sample set.
*/
const SAVED_BY_028 = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  'src',
  'test',
  'fixtures',
  'loop-0.28.json'
)

const original = () => fs.readFileSync(SAVED_BY_028, 'utf8')

const copyOf = (t: { teardown: (function_: () => void) => void }) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'tpiano-028-'))
  t.teardown(() => {
    fs.rmSync(folder, { recursive: true, force: true })
  })
  const file = path.join(folder, 'loop.json')
  fs.copyFileSync(SAVED_BY_028, file)
  return file
}

test('a loop saved by tPiano 0.28 opens, in 3/4, with each note on its sound', (t) => {
  const read = readLoop(copyOf(t))
  t.is(read.problem, undefined)
  t.falsy(read.broken)
  t.is(read.text, original())
  const loop = read.loop!
  t.like(loop, {
    tempo: 92,
    quantize: '1/16',
    click: true,
    beatsPerBar: 3,
    loopTicks: 2 * 3 * PPQ,
  })
  t.deepEqual(
    loop.layers.map((layer) => layer.map(({ midi, sound }) => [midi, sound])),
    [
      [
        [60, { name: 'piano' }],
        [64, { name: 'piano' }],
        [67, { name: 'piano' }],
        [48, { name: 'organ' }],
      ],
      [
        [72, { name: 'sampled', set: 'hum', mode: 'pitched' }],
        [76, { name: 'sampled', set: 'hum', mode: 'pitched' }],
      ],
    ]
  )
})

test('a loop saved by tPiano 0.28 writes back byte for byte', (t) => {
  const { loop } = readLoop(copyOf(t))
  t.is(serializeLoop(loop!), original())
})

test('a loop saved by tPiano 0.28, opened in the looper, is kept byte for byte', (t) => {
  const file = copyOf(t)
  const read = readLoop(file)
  // As tPiano opens it: the looper starts in the loop's beats to a bar and
  // opens the loop, and the keeper saves what the looper holds.
  const looper = new Looper(new FakeEngine(), {
    beatsPerBar: read.loop!.beatsPerBar,
  })
  looper.open(read.loop!)
  t.is(serializeLoop(looper.kept()!), original())
  // Written afresh, without the text it was read from, so the keeper does
  // write it: the file comes out as tPiano 0.28 wrote it.
  fs.rmSync(file)
  const keeper = keepLoop({ looper, file })
  t.is(keeper.close(), file)
  t.is(fs.readFileSync(file, 'utf8'), original())
})

test('a loop saved by tPiano 0.28, opened and left alone, is not written again', (t) => {
  const file = copyOf(t)
  const before = fs.statSync(file).mtimeMs
  const read = readLoop(file)
  const looper = new Looper(new FakeEngine(), {
    beatsPerBar: read.loop!.beatsPerBar,
  })
  looper.open(read.loop!)
  const keeper = keepLoop({ looper, file, saved: read.text })
  keeper.close()
  t.is(fs.readFileSync(file, 'utf8'), original())
  t.is(fs.statSync(file).mtimeMs, before)
})

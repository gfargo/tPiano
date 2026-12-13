import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'ava'
import { settingsPath } from '@gfargo/tsoundkit/settings'
import {
  APP,
  DEFAULT_OPTIONS,
  keepSettings,
  resolveOptions,
} from '../options.js'

/**
Environment variables, named in camel case: tpianoStream is TPIANO_STREAM.
*/
const variables = (entries: Record<string, string>): NodeJS.ProcessEnv =>
  Object.fromEntries(
    Object.entries(entries).map(([name, value]) => [
      name.replaceAll(/[A-Z]/gv, (letter) => `_${letter}`).toUpperCase(),
      value,
    ])
  )

const withFile = (contents: string | undefined) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'tpiano-options-'))
  const file = path.join(directory, 'settings.json')
  if (contents !== undefined) {
    fs.writeFileSync(file, contents)
  }

  return {
    file,
    remove() {
      fs.rmSync(directory, { recursive: true, force: true })
    },
  }
}

test('with no settings file, tPiano starts with its defaults', (t) => {
  const { file, remove } = withFile(undefined)
  const resolved = resolveOptions({ flags: {}, file })
  t.deepEqual(resolved.options, DEFAULT_OPTIONS)
  t.deepEqual(resolved.fileProblems, [])
  t.deepEqual(resolved.flagProblems, [])
  remove()
})

test('the settings file fills in what was not typed, and flags win', (t) => {
  const { file, remove } = withFile(
    JSON.stringify({
      output: 'sox',
      latency: 0.062,
      tempo: 110,
      octaves: 3,
      quantize: '1/8',
      click: false,
      undo: 20,
      roll: 'beside',
      // Not tPiano's: left alone.
      theme: 'dark',
    })
  )
  const { options, fileProblems } = resolveOptions({
    flags: { tempo: 120, click: true },
    file,
  })
  t.deepEqual(fileProblems, [])
  t.deepEqual(options, {
    ...DEFAULT_OPTIONS,
    output: 'sox',
    latency: 0.062,
    tempo: 120,
    octaves: 3,
    quantize: '1/8',
    click: true,
    undo: 20,
    roll: 'beside',
  })
  remove()
})

test('--quantize takes every grid, 1/32 too, and is kept the usual way', (t) => {
  const { file, remove } = withFile(undefined)
  for (const [typed, grid] of [
    ['off', 'off'],
    ['1/4', '1/4'],
    ['1/16', '1/16'],
    ['1/32', '1/32'],
    ['32', '1/32'],
    ['16th', '1/16'],
  ] as const) {
    const resolved = resolveOptions({ flags: { quantize: typed }, file })
    t.deepEqual(resolved.flagProblems, [], `--quantize ${typed}`)
    t.is(resolved.options.quantize, grid, `--quantize ${typed}`)
  }

  for (const typed of ['1/3', '64', 'on']) {
    t.deepEqual(
      resolveOptions({ flags: { quantize: typed }, file }).flagProblems,
      ['--quantize must be off, 1/4, 1/8, 1/16 or 1/32']
    )
  }

  remove()
})

test('the grid comes from the file, and --quantize wins', (t) => {
  const { file, remove } = withFile(JSON.stringify({ quantize: '32' }))
  t.is(resolveOptions({ flags: {}, file }).options.quantize, '1/32')
  t.is(
    resolveOptions({ flags: { quantize: 'off' }, file }).options.quantize,
    'off'
  )
  remove()
})

test('the roll layout comes from the file, and --roll wins', (t) => {
  const { file, remove } = withFile(JSON.stringify({ roll: 'off' }))
  t.is(resolveOptions({ flags: {}, file }).options.roll, 'off')
  t.is(resolveOptions({ flags: { roll: 'below' }, file }).options.roll, 'below')
  remove()
})

test('the sound is the piano unless the file or --sound says otherwise', (t) => {
  const { file, remove } = withFile(JSON.stringify({ sound: 'organ' }))
  t.is(DEFAULT_OPTIONS.sound, 'piano')
  t.is(resolveOptions({ flags: {}, file }).options.sound, 'organ')
  t.is(resolveOptions({ flags: { sound: 'pad' }, file }).options.sound, 'pad')
  remove()
})

test('a sound tPiano does not have is skipped in the file, and stops --sound', (t) => {
  const { file, remove } = withFile(JSON.stringify({ sound: 'kazoo' }))
  const fromFile = resolveOptions({ flags: {}, file })
  t.is(fromFile.options.sound, 'piano')
  t.deepEqual(fromFile.fileProblems, [
    `"sound" in ${file} must be piano, electric-piano, organ or pad, so it was skipped`,
  ])
  t.deepEqual(resolveOptions({ flags: { sound: 'harp' }, file }).flagProblems, [
    '--sound must be piano, electric-piano, organ or pad',
  ])
  remove()
})

test('commands come from the flags, then the environment, then the file', (t) => {
  const { file, remove } = withFile(
    JSON.stringify({ stream: 'from-file {rate}', player: 'file-player' })
  )
  const environment = variables({
    tpianoStream: 'from-env',
    tpianoPlayer: ' ',
  })
  const fromEnvironment = resolveOptions({ flags: {}, environment, file })
  t.is(fromEnvironment.options.stream, 'from-env')
  // A blank variable doesn't count.
  t.is(fromEnvironment.options.player, 'file-player')
  const typed = resolveOptions({
    flags: { stream: 'typed' },
    environment,
    file,
  })
  t.is(typed.options.stream, 'typed')
  remove()
})

test('a setting the file gets wrong is skipped and named', (t) => {
  const { file, remove } = withFile(
    JSON.stringify({
      tempo: 400,
      octave: '5',
      latency: 3,
      quantize: '1/3',
      roll: 'left',
    })
  )
  const { options, fileProblems, flagProblems } = resolveOptions({
    flags: {},
    file,
  })
  t.deepEqual(options, DEFAULT_OPTIONS)
  t.deepEqual(flagProblems, [])
  t.deepEqual(fileProblems.toSorted(), [
    `"latency" in ${file} must be a number of seconds from 0 to 2, so it was skipped`,
    `"octave" in ${file} should be a number, so it was skipped`,
    `"quantize" in ${file} must be off, 1/4, 1/8, 1/16 or 1/32, so it was skipped`,
    `"roll" in ${file} must be auto, below, beside or off, so it was skipped`,
    `"tempo" in ${file} must be a whole number from 40 to 240, so it was skipped`,
  ])
  remove()
})

test('a blank setting in the file is skipped and named', (t) => {
  const { file, remove } = withFile(
    JSON.stringify({
      roll: ' ',
      output: '',
      sound: '  ',
      quantize: '',
      player: ' ',
      tempo: 110,
    })
  )
  const { options, fileProblems } = resolveOptions({ flags: {}, file })
  t.deepEqual(options, { ...DEFAULT_OPTIONS, tempo: 110 })
  t.deepEqual(
    fileProblems.toSorted(),
    ['output', 'player', 'quantize', 'roll', 'sound'].map(
      (name) => `"${name}" in ${file} was empty, so it was skipped`
    )
  )
  remove()
})

test('a broken settings file is named, and tPiano starts anyway', (t) => {
  const { file, remove } = withFile('{"tempo": 110,')
  const { options, fileProblems } = resolveOptions({ flags: {}, file })
  t.deepEqual(options, DEFAULT_OPTIONS)
  t.deepEqual(fileProblems, [`${file} isn't valid JSON, so it was skipped`])
  remove()
})

test('flags that cannot be used are named after the flag', (t) => {
  const { file, remove } = withFile(undefined)
  const { flagProblems } = resolveOptions({
    flags: { tempo: 20, octaves: 5, latency: -1, undo: 1.5, roll: 'up' },
    environment: variables({ tpianoPlayer: "'unclosed {file}" }),
    file,
  })
  t.is(flagProblems.length, 6)
  t.true(flagProblems.includes('--roll must be auto, below, beside or off'))
  t.true(flagProblems.includes('--tempo must be a whole number from 40 to 240'))
  t.true(flagProblems.includes('--octaves must be a whole number from 1 to 4'))
  t.true(
    flagProblems.includes('--latency must be a number of seconds from 0 to 2')
  )
  t.true(flagProblems.includes('--undo must be a whole number from 0 to 1000'))
  t.true(flagProblems.some((problem) => problem.startsWith('TPIANO_PLAYER ')))
  remove()
})

test('the settings file lives in tPiano’s config folder on each platform', (t) => {
  const home = '/home/pat'
  t.is(
    settingsPath(APP, { platform: 'linux', home, environment: {} }),
    '/home/pat/.config/tpiano/settings.json'
  )
  t.is(
    settingsPath(APP, {
      platform: 'linux',
      home,
      environment: variables({ xdgConfigHome: '/xdg' }),
    }),
    '/xdg/tpiano/settings.json'
  )
  t.is(
    settingsPath(APP, {
      platform: 'darwin',
      home: '/Users/pat',
      environment: {},
    }),
    '/Users/pat/Library/Application Support/tpiano/settings.json'
  )
  t.is(
    settingsPath(APP, {
      platform: 'win32',
      home: String.raw`C:\Users\pat`,
      environment: variables({
        appdata: String.raw`C:\Users\pat\AppData\Roaming`,
      }),
    }),
    String.raw`C:\Users\pat\AppData\Roaming\tpiano\settings.json`
  )
})

test('a choice is kept in the settings file with the rest of it', (t) => {
  const { file, remove } = withFile(JSON.stringify({ tempo: 110 }))
  t.deepEqual(keepSettings(file, { roll: 'below' }), { saved: true })
  t.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), {
    tempo: 110,
    roll: 'below',
  })
  remove()
})

test('a settings file with a mistake is kept aside before a choice replaces it', (t) => {
  const broken = '{"tempo": 110, "output": "sox",'
  const { file, remove } = withFile(broken)
  const { saved, text } = keepSettings(file, { roll: 'below' })
  t.true(saved)
  t.is(
    text,
    'Your settings file had a mistake, so it was kept as settings.json.bak'
  )
  t.is(fs.readFileSync(`${file}.bak`, 'utf8'), broken)
  t.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { roll: 'below' })
  remove()
})

test('a choice that cannot be saved says why', (t) => {
  const { file, remove } = withFile(undefined)
  // The settings file's folder is a file, so nothing can be saved in it.
  fs.writeFileSync(path.join(path.dirname(file), 'blocked'), '')
  const blocked = path.join(path.dirname(file), 'blocked', 'settings.json')
  const { saved, text } = keepSettings(blocked, { roll: 'below' })
  t.false(saved)
  t.true(text?.startsWith(`Couldn't save it to ${blocked}: `))
  remove()
})

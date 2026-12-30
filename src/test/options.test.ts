import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'ava'
import { settingsPath } from '@gfargo/tsoundkit/settings'
import {
  APP,
  DEFAULT_OPTIONS,
  keepSettings,
  optionProblem,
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
      kit: 'acoustic',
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

test('starting muted comes from the file, and --mute or --no-mute wins', (t) => {
  const { file, remove } = withFile(JSON.stringify({ mute: true }))
  t.true(resolveOptions({ flags: {}, file }).options.mute)
  t.false(resolveOptions({ flags: { mute: false }, file }).options.mute)
  remove()
  const none = withFile(undefined)
  t.false(resolveOptions({ flags: {}, file: none.file }).options.mute)
  t.true(
    resolveOptions({ flags: { mute: true }, file: none.file }).options.mute
  )
  none.remove()
})

test('how hard the keys strike comes from the file, 1 to 127', (t) => {
  const { file, remove } = withFile(
    JSON.stringify({ velocity: 64, accentVelocity: 127 })
  )
  const resolved = resolveOptions({ flags: {}, file })
  t.is(resolved.options.velocity, 64)
  t.is(resolved.options.accentVelocity, 127)
  t.deepEqual(resolved.fileProblems, [])
  remove()
  const wrong = withFile(JSON.stringify({ velocity: 0, accentVelocity: 200 }))
  const skipped = resolveOptions({ flags: {}, file: wrong.file })
  t.is(skipped.options.velocity, DEFAULT_OPTIONS.velocity)
  t.is(skipped.options.accentVelocity, DEFAULT_OPTIONS.accentVelocity)
  t.is(skipped.fileProblems.length, 2)
  t.regex(skipped.fileProblems[0]!, /"velocity" in .* from 1 to 127/v)
  wrong.remove()
})

test('a Shift strike no harder than a plain one is skipped with it', (t) => {
  const { file, remove } = withFile(
    JSON.stringify({ velocity: 100, accentVelocity: 90 })
  )
  const resolved = resolveOptions({ flags: {}, file })
  t.is(resolved.options.velocity, DEFAULT_OPTIONS.velocity)
  t.is(resolved.options.accentVelocity, DEFAULT_OPTIONS.accentVelocity)
  t.deepEqual(resolved.fileProblems, [
    `"accentVelocity" in ${file} must be more than "velocity", so both were skipped`,
  ])
  remove()
  // Raising only the plain one past the default Shift one counts too.
  const plain = withFile(JSON.stringify({ velocity: 120 }))
  t.is(
    resolveOptions({ flags: {}, file: plain.file }).options.velocity,
    DEFAULT_OPTIONS.velocity
  )
  plain.remove()
})

test('the export folder comes from the file, as a full path', (t) => {
  const folder = path.join(os.tmpdir(), 'tpiano-exports')
  const { file, remove } = withFile(JSON.stringify({ exportFolder: folder }))
  t.is(resolveOptions({ flags: {}, file }).options.exportFolder, folder)
  remove()
  // A relative folder starts from the settings file's folder, and ~ is home.
  const relative = withFile(JSON.stringify({ exportFolder: 'exports' }))
  const resolved = resolveOptions({ flags: {}, file: relative.file })
  t.is(
    resolved.options.exportFolder,
    path.join(path.dirname(relative.file), 'exports')
  )
  t.deepEqual(resolved.fileProblems, [])
  relative.remove()
  const home = withFile(JSON.stringify({ exportFolder: '~/Music' }))
  t.is(
    resolveOptions({ flags: {}, file: home.file }).options.exportFolder,
    path.join(os.homedir(), 'Music')
  )
  home.remove()
})

test('the release comes from the file, as seconds from 0 to 10', (t) => {
  const { file, remove } = withFile(JSON.stringify({ release: 0.8 }))
  t.is(DEFAULT_OPTIONS.release, undefined)
  t.is(resolveOptions({ flags: {}, file }).options.release, 0.8)
  remove()
  for (const fine of [0, 0.05, 10]) {
    t.is(optionProblem('release', fine), undefined, `${fine}`)
  }

  for (const wrong of [-0.1, 10.5, NaN, Infinity]) {
    t.is(
      optionProblem('release', wrong),
      '--release must be a number of seconds from 0 to 10',
      `${wrong}`
    )
  }

  const long = withFile(JSON.stringify({ release: 30 }))
  const resolved = resolveOptions({ flags: {}, file: long.file })
  t.is(resolved.options.release, undefined)
  t.deepEqual(resolved.fileProblems, [
    `"release" in ${long.file} must be a number of seconds from 0 to 10, so it was skipped`,
  ])
  long.remove()
})

test('beats to a bar come from the file or --beats-per-bar, 2 to 7', (t) => {
  t.is(DEFAULT_OPTIONS.beatsPerBar, 4)
  const { file, remove } = withFile(JSON.stringify({ beatsPerBar: 3 }))
  t.is(resolveOptions({ flags: {}, file }).options.beatsPerBar, 3)
  t.is(
    resolveOptions({ flags: { beatsPerBar: 6 }, file }).options.beatsPerBar,
    6
  )
  t.deepEqual(
    resolveOptions({ flags: { beatsPerBar: 8 }, file }).flagProblems,
    ['--beats-per-bar must be a whole number from 2 to 7']
  )
  remove()
  const wrong = withFile(JSON.stringify({ beatsPerBar: 2.5 }))
  const resolved = resolveOptions({ flags: {}, file: wrong.file })
  t.is(resolved.options.beatsPerBar, 4)
  t.deepEqual(resolved.fileProblems, [
    `"beatsPerBar" in ${wrong.file} must be a whole number from 2 to 7, so it was skipped`,
  ])
  wrong.remove()
})

test('the keyboard layout comes from the file, and is one tPiano knows', (t) => {
  t.is(DEFAULT_OPTIONS.layout, 'qwerty')
  const { file, remove } = withFile(JSON.stringify({ layout: 'azerty' }))
  t.is(resolveOptions({ flags: {}, file }).options.layout, 'azerty')
  remove()
  const wrong = withFile(JSON.stringify({ layout: 'colemak' }))
  const resolved = resolveOptions({ flags: {}, file: wrong.file })
  t.is(resolved.options.layout, 'qwerty')
  t.deepEqual(resolved.fileProblems, [
    `"layout" in ${wrong.file} must be one of: qwerty, qwertz, azerty, dvorak, so it was skipped`,
  ])
  wrong.remove()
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
    `"sound" in ${file} must be one of: piano, grand-piano, electric-piano, organ, pad, sampled, so it was skipped`,
  ])
  t.deepEqual(resolveOptions({ flags: { sound: 'harp' }, file }).flagProblems, [
    '--sound must be one of: piano, grand-piano, electric-piano, organ, pad, sampled',
  ])
  remove()
})

test('the sample set and how it plays come from the file or the flags', (t) => {
  const { file, remove } = withFile(
    JSON.stringify({ sound: 'sampled', slices: 'hum', sliceMode: 'keys' })
  )
  t.is(DEFAULT_OPTIONS.sliceMode, 'pitched')
  t.is(DEFAULT_OPTIONS.slices, undefined)
  const fromFile = resolveOptions({ flags: {}, file })
  t.like(fromFile.options, {
    sound: 'sampled',
    slices: 'hum',
    sliceMode: 'keys',
  })
  t.deepEqual(fromFile.fileProblems, [])
  t.like(
    resolveOptions({ flags: { slices: 'choir', sliceMode: 'pitched' }, file })
      .options,
    { slices: 'choir', sliceMode: 'pitched' }
  )
  remove()
})

test('a sample set named by a path, or a mode tPiano lacks, is refused', (t) => {
  const { file, remove } = withFile(
    JSON.stringify({ slices: '../../etc', sliceMode: 'drums' })
  )
  const fromFile = resolveOptions({ flags: {}, file })
  t.is(fromFile.options.slices, undefined)
  t.is(fromFile.options.sliceMode, 'pitched')
  t.deepEqual(fromFile.fileProblems, [
    `"slices" in ${file} must be the name of a sample set, not a path, so it was skipped`,
    `"sliceMode" in ${file} must be one of: pitched, keys, so it was skipped`,
  ])
  t.deepEqual(
    resolveOptions({ flags: { slices: 'a/b', sliceMode: 'loud' }, file })
      .flagProblems,
    [
      '--slices must be the name of a sample set, not a path',
      '--slice-mode must be one of: pitched, keys',
    ]
  )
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
    `"octave" in ${file} must be a number, so it was skipped`,
    `"quantize" in ${file} must be off, 1/4, 1/8, 1/16 or 1/32, so it was skipped`,
    `"roll" in ${file} must be one of: auto, below, beside, off, so it was skipped`,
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
      (name) => `"${name}" in ${file} is empty, so it was skipped`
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
  t.true(
    flagProblems.includes('--roll must be one of: auto, below, beside, off')
  )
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
  const kept = fs
    .readdirSync(path.dirname(file))
    .find((name) => /^settings\.broken-.+\.json$/v.test(name))
  t.truthy(kept)
  t.is(text, `Your settings file had a mistake, so it was kept as ${kept}`)
  t.false(fs.existsSync(`${file}.bak`))
  const keptFile = path.join(path.dirname(file), kept!)
  t.is(fs.readFileSync(keptFile, 'utf8'), broken)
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

test('the settings file takes playerBuffer and keys, and refuses bad ones', (t) => {
  const good = withFile('{"playerBuffer": 3, "keys": {"record": "Ctrl+R"}}')
  const resolved = resolveOptions({ flags: {}, file: good.file })
  t.is(resolved.options.playerBuffer, 3)
  t.deepEqual(resolved.options.keys, { record: 'Ctrl+R' })
  t.deepEqual(resolved.fileProblems, [])
  good.remove()

  const bad = withFile('{"playerBuffer": 9, "keys": "r"}')
  const refused = resolveOptions({ flags: {}, file: bad.file })
  t.is(refused.options.playerBuffer, undefined)
  t.is(refused.options.keys, undefined)
  t.is(refused.fileProblems.length, 2)
  bad.remove()
})

test('midi is auto unless the file or --midi says otherwise', (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'tpiano-'))
  const file = path.join(folder, 'settings.json')
  t.is(resolveOptions({ flags: {}, file }).options.midi, 'auto')
  fs.writeFileSync(file, JSON.stringify({ midi: 'keystep' }))
  t.is(resolveOptions({ flags: {}, file }).options.midi, 'keystep')
  t.is(resolveOptions({ flags: { midi: 'off' }, file }).options.midi, 'off')
  const { flagProblems } = resolveOptions({ flags: { midi: '' }, file })
  t.is(flagProblems.length, 1)
  t.true(flagProblems[0]!.startsWith('--midi must be'))
})

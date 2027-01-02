#!/usr/bin/env node
import path from 'node:path'
import process from 'node:process'
import { clearImmediate, setImmediate } from 'node:timers'
import { fileURLToPath } from 'node:url'
import { claimCopy, copyFile } from '@gfargo/tsoundkit/copies'
import { saveProblems } from '@gfargo/tsoundkit/autosave'
import { checkTerminal, readFlags } from '@gfargo/tsoundkit/cli'
import meow from 'meow'
import React from 'react'
import {
  actionKeyLabel,
  applyKeysSetting,
  type SharedAction,
} from '@gfargo/tsoundkit/keymap'
import { MAX_LATENCY, settingsPath } from '@gfargo/tsoundkit/settings'
import { slicesDirectory } from '@gfargo/tsoundkit/slices'
import { joinSync, syncMessages } from '@gfargo/tsoundkit/sync'
import {
  boundKeysHelp,
  keyHelpLine,
  keyReleaseHelpText,
  soundHelpText,
  syncPartnersText,
} from '@gfargo/tsoundkit/help-text'
import { calibrateLatency, calibrationNotes } from '@gfargo/tsoundkit/calibrate'
import { openMidiInput } from '@gfargo/tsoundkit/midi-input'
import { startInKey } from '@gfargo/tsoundkit/scales'
import { startApp } from '@gfargo/tsoundkit/start'
import { endProcess } from '@gfargo/tsoundkit/terminal'
import { remindOfUpdate } from '@gfargo/tsoundkit/updates'
import { createAudioWorker } from '@gfargo/tsoundkit/worker'
import { fileReason } from '@gfargo/tsoundkit/text'
import App, { type StartProblem } from './app.js'
import { openOutput } from './audio/output.js'
import { setKey } from './audio/note-sound.js'
import {
  loadLoopSets,
  loadSampleSource,
  missingSetsText,
  type SampleMode,
  type SampleSource,
} from './audio/sample-sets.js'
import { isMadeSound, NoteMaker } from './audio/note-maker.js'
import { recipeOf, sampledNote } from './audio/sampled-notes.js'
import { SampleLibrary } from './audio/samples.js'
import { synthNote } from './audio/sounds.js'
import { runExport } from './export-command.js'
import { keepLoop, lockLoop } from './keep-loop.js'
import { loopPath, readLoop, type KeptLoop } from './loop-file.js'
import { FLAGS, LAUNCH } from './cli-flags.js'
import { APP, keepSettings, resolveOptions } from './options.js'
import { appKeys, KEYS } from './keys.js'
import { notesInReach, setLayout } from './layout.js'
import { midiFor } from './notes.js'
import { applyTheme } from './theme.js'
import { SYNC_APP, type BeatLink } from './sync.js'

const settingsFile = settingsPath(APP)
const loopFile = loopPath(APP)
const slicesFolder = slicesDirectory()

/**
A shared action's keys, as the keys setting left them, for the help: the
first, or with \`separator\` all of them.
*/
const keysOf = (action: SharedAction, separator?: string): string =>
  actionKeyLabel(KEYS, action, { first: separator === undefined, separator })

/**
A line of the Keys list: the keys in their column, then the label, whose
further lines are indented to it already.
*/
const keyRow = (keys: string, label: string): string =>
  keyHelpLine(keys, label, 28)

/* eslint-disable unicorn/no-incorrect-template-string-interpolation -- the help shows literal {rate}, {channels} and {file} placeholders */
/**
The --help text. Built only for --help, once the keys setting is applied,
so it lists the keys as the user bound them.
*/
const helpText = (): string =>
  `
  Usage
    $ tpiano                    Play
    $ tpiano export [file]      Write the loop kept from last time to a .wav
                                or .mid file, each note on its own sound

  Options
    --octave, -o   Octave the A key starts on, 0-7 (default 4, middle C)
    --octaves      Octaves to show, 1-4 (default 2, fewer if the window is narrow)
    --mute, -m     Start with sound off (--no-mute turns a mute setting off)
    --tempo, -t    Loop tempo in BPM, 40-240 (default 96)
    --beats-per-bar
                   Beats to a bar of a new loop, 2-7 (default 4): 3 for
                   3/4, 6 for 6/8 counted in eighths. A loop kept from
                   last time keeps its own.
    --quantize     Snap loop notes to a grid: off, 1/4, 1/8, 1/16 or 1/32
                   (default off). ${keysOf('quantize')} changes it and keeps your choice.
    --no-click     No click while the loop plays (it still counts in)
    --roll         Where the piano roll of the loop goes: auto, below, beside
                   or off (default auto: beside the keyboard in a wide
                   window, below it in a tall one, the loop's lanes in a
                   small one). R changes it and keeps your choice.
    --sound        What the keys play: piano, grand-piano, felt-piano,
                   honky-tonk, electric-piano, reed-piano, clavinet,
                   harpsichord, vibraphone, music-box, organ, strings,
                   pad or sampled (default piano). V changes it and keeps
                   your choice. The other sounds need a player that streams audio.
    --slices       Play a sample set saved in tSampler, by its name (the
                   sampled sound). ${keysOf('sampleSets')} picks one and keeps your choice.
    --slice-mode   How the keys play the set: pitched (default: its sound on
                   every key, higher or lower; slices with a note each cover
                   the keys nearest it) or keys (slice 1 on middle C, slice 2
                   on the key above, and so on)
    --undo         How many recorded notes ${keysOf('takeBackNote')} can take back, one at a
                   time, 0-1000 (default 50). 0 makes ${keysOf('takeBackNote')} take back
                   whole layers instead.
    --sync         Play in time with ${syncPartnersText('tPiano', { self: true })}
                   running with --sync in another terminal: the
                   loop starts on their bar and the tempo is shared
    --key          Keep what you play in a scale: a key next to it plays the
                   nearest note in it. A scale such as "D celtic", "Am" or
                   "G minor pentatonic", an instrument such as "C harmonica"
                   or "D whistle", or its notes, as in "D E F G A C"
    --midi         Which MIDI keyboards play the piano: auto (default: every
                   one plugged in, now or later), off, or part of a
                   device's name, such as --midi keystep. Drum pads stay
                   out of it unless named: --midi auto:keys+pads. In a jam
                   (--sync) it plays only while it's the app picked with the
                   device or track buttons, as auto:active+active-knobs does;
                   auto:all plays it always
    --no-fx        Don't send to tFx (sends only while tFx is running;
                   --output none still sends, but --calibrate clicks never do)
    --output       Sound output to use: pacat, aplay, sox, ffplay, afplay, ...,
                   or none
    --stream       Command that plays raw audio from stdin, e.g.
                   "pacat --raw --rate={rate} --channels={channels}"
                   Also read from the TPIANO_STREAM environment variable.
    --player       Command that plays a .wav file, e.g. "mpv {file}"
                   Use {file} where the file path goes (also inside an
                   argument, like --input={file}), otherwise it is appended.
                   Quote words that hold spaces: "'/My Apps/player' {file}".
                   Also read from the TPIANO_PLAYER environment variable.
    --latency      How late the sound player plays, in seconds, 0-${MAX_LATENCY}
                   (default: the player's usual delay). Loop notes are
                   recorded where they were heard, allowing for it.
    --sample-rate  The rate to play and write WAV files at, in Hz: 22050,
                   44100 or 48000 (default 44100). 22050 has nothing above
                   about 10 kHz, so it sounds duller, but it makes notes
                   faster and keeps them in half the memory.
    --calibrate    Before the piano starts, measure the latency by tapping
                   Space along to a click; Enter saves it in the settings
                   file, Esc goes on without it
    --last-loop    Open the loop kept from last time straight away
    --fresh        Start without offering the loop kept from last time
    --force        With export: replace the file if it's already there

  Your loop
    Once you record a loop it is saved as you go, and when you quit, in
    ${loopFile}
    with its tempo, grid, click and beats to a bar. At the next start
    ${keysOf('playStop')} opens and plays it; any other key starts fresh, and the new loop
    replaces it once you record one. --tempo, --quantize and --no-click
    typed with it win over the loop's own; it keeps its own beats to a
    bar. Clearing the loop clears the kept one too, once ${keysOf('takeBackNote')} can no
    longer bring it back. Only one
    tPiano keeps the loop at a time; a file it can't read is copied to
    loop.broken-<date>-<time>.json before it is replaced.

    tpiano export writes that loop to a file without opening the piano: a
    .wav played with --sound (or the sound V keeps), or a .mid set to it.
    With no file named it writes tpiano-loop.wav in the exportFolder
    setting's folder, or here, never over an existing file.

  Sample sets
    Sets recorded and cut in tSampler are saved in
    ${slicesFolder}
    (set TSOUNDKIT_SLICES_DIR to a full path to look elsewhere). ${keysOf('sampleSets')} lists
    them, sets made to play as notes first: ↑ ↓ choose and play a bit of
    each, as loud as the set plays, Tab switches between pitched and keys,
    Enter plays the set, and ${keysOf('sampleSets')} or Esc closes the list. A set that can't
    play says why. V then goes round to it too.
    Keys the set can't reach are silent. WAV files play the set; MIDI files
    of loops and takes have the piano in its place.

  Settings
    Options can also be kept in ${settingsFile}
    as JSON, for example {"output": "sox", "latency": 0.06, "tempo": 110}.
    It takes output, stream, player, latency, playerBuffer (1-4: a longer
    player buffer, for fewer dropouts), keys (move the shared keys, for
    example {"keys": {"record": "Ctrl+R"}}), octave, octaves, tempo,
    beatsPerBar, quantize, click, undo, roll, sound, slices, sliceMode,
    mute, velocity, accentVelocity, exportFolder, midi (see --midi),
    release (how long notes take to die away after you let go, in
    seconds), sampleRate (22050,
    44100 or 48000: see --sample-rate), layout (qwerty, qwertz, azerty or
    dvorak: the keys stay in their places on your keyboard, and the screen
    names them as it types them) and theme (auto, dark, or light for a
    white or pale terminal). Typed options win over the file. A file with a
    mistake in its JSON is kept as settings.broken-<time>.json before R, V,
    I, ${keysOf('quantize')} or --calibrate save into it.

${soundHelpText('tPiano', {
  verb: 'mixes',
  more: 'Notes start within a few hundredths of a second and fade out when you let go.',
  files: { each: 'note', after: ': slower to start, and notes ring out' },
})}

  Keys (on a US keyboard; the layout setting keeps them in their places, and
  the keys setting moves the shared ones, as this list shows)
    A S D F G H J K L ; '       play notes, W E T Y U O P play the sharps
    Shift + a note key          play it louder (an accent)
    N                           sustain pedal
    A MIDI keyboard             plays all 88 keys, as hard as you strike them,
                                with its own sustain pedal
    Z / X, [ / ], ↓ / ↑         octave down / up
    ← / →                       show fewer / more octaves
${keyRow(keysOf('record', ', '), 'loop: count in, close the loop, overdub')}
${keyRow(keysOf('playStop', ', '), 'loop: play / stop (stopping the first take')}
                                keeps it)
${keyRow(keysOf('takeBackNote', ', '), 'loop: take back the last note (hold to keep')}
                                going)
${keyRow(keysOf('takeBackLayer', ', '), 'loop: take back the last layer')}
${keyRow(keysOf('bringBack', ', '), 'loop: bring back what was taken back, last')}
                                first, until you record a new note
${keyRow(`${keysOf('clear', ', ')} twice`, `loop: clear (within 3 seconds; ${keysOf('takeBackNote')}`)}
                                brings it back)
${keyRow(`${keysOf('tempoDown', ', ')} / ${keysOf('tempoUp', ', ')}`, 'loop tempo (Shift: ±5)')}
${keyRow(keysOf('tapTempo', ', '), 'loop: tap the tempo')}
${keyRow(`${keysOf('click', ', ')} / ${keysOf('quantize', ', ')}`, 'loop click on / off, snap to a grid: off,')}
                                1/4, 1/8, 1/16 or 1/32
    R, Tab / Shift+Tab          piano roll: auto, below, beside or off
    C                           record a take from your first note; C again
                                saves it as MIDI (tpiano-take.mid, never over
                                an existing file), and so does quitting
    V / Shift+V                 next / previous sound: pianos, electric
                                pianos, plucked and struck ones, organ,
                                strings, pad and a sample set picked with ${keysOf('sampleSets')}
${keyRow(keysOf('sampleSets', ', '), 'play a sample set from tSampler')}
${keyRow(keysOf('exportMidi', ', '), 'save the loop as MIDI and WAV files')}
                                (tpiano-loop.mid and .wav, never over an
                                existing file)
${keyRow('M', `mute, ${keysOf('help', ' or ')} toggle help`)}
${keyRow(keysOf('silence', ', '), 'all notes off, and put away the messages')}
    ↑ ↓, PgUp / PgDn            turn the help's pages in a small window
    Ctrl+Z                      suspend (type fg to come back)
    Ctrl+C                      quit

  Colors
    tPiano asks the terminal for its background as it starts, and on a
    white or pale one draws with darker colors that read on it. Set
    "theme": "dark" or "light" in the settings file to choose. Set
    NO_COLOR=1 to draw without colors, in either theme: black keys in
    inverse video, held keys shaded, keys out of reach dotted and problems
    marked with "!".

${keyReleaseHelpText('Holding notes', 'Holding and releasing notes needs')}
`

/* eslint-enable unicorn/no-incorrect-template-string-interpolation -- end of help text */

const cli = readFlags(
  (_argv, help = '') =>
    meow(help, {
      importMeta: import.meta,
      // Options that weren't typed are left out, so the settings file and the
      // defaults can fill them in.
      booleanDefault: undefined,
      flags: FLAGS,
    }),
  {
    ...LAUNCH,
    help: boundKeysHelp(
      KEYS,
      { file: settingsFile, own: appKeys(), app: 'tPiano' },
      helpText
    ),
  }
)

const { options, flagProblems, fileProblems } = resolveOptions({
  flags: {
    octave: cli.flags.octave,
    octaves: cli.flags.octaves,
    tempo: cli.flags.tempo,
    beatsPerBar: cli.flags.beatsPerBar,
    quantize: cli.flags.quantize,
    click: cli.flags.click,
    undo: cli.flags.undo,
    roll: cli.flags.roll,
    // A set typed with --slices is the sound, unless --sound says otherwise.
    sound:
      cli.flags.sound ??
      (cli.flags.slices === undefined ? undefined : 'sampled'),
    slices: cli.flags.slices,
    sliceMode: cli.flags.sliceMode,
    mute: cli.flags.mute,
    output: cli.flags.output,
    stream: cli.flags.stream,
    player: cli.flags.player,
    latency: cli.flags.latency,
    sampleRate: cli.flags.sampleRate,
    midi: cli.flags.midi,
  },
  environment: process.env,
  file: settingsFile,
})
if (cli.flags.lastLoop && cli.flags.fresh) {
  flagProblems.push('Use --last-loop or --fresh, not both')
}

const keyProblem = startInKey(cli.flags.key)
if (keyProblem !== undefined) {
  flagProblems.push(keyProblem)
}

const command = cli.input[0]
if (command !== undefined && command !== 'export') {
  flagProblems.push(`Unknown command "${command}". Run tpiano --help`)
} else if (command === undefined && cli.flags.force) {
  flagProblems.push('--force goes with export: tpiano export file.wav --force')
}

if (flagProblems.length > 0) {
  console.error(flagProblems.join('\n'))
  process.exit(1)
}

// Checked after the flags, so a mistyped flag in a script is named as such
// rather than as a missing terminal.
checkTerminal(LAUNCH)

// The keys stay in their places on the keyboard the settings file names,
// and the colours suit the terminal's background.
setLayout(options.layout)
// The user's own keys for shared actions, checked against tPiano's own keys
// for the layout just set.
const keyProblems = applyKeysSetting(KEYS, options.keys, {
  own: appKeys(),
  app: 'tPiano',
  source: settingsFile,
})
await applyTheme(options.theme)

// The sample set the sampled sound plays: one typed has to play, one kept
// from last time that has gone leaves the piano playing.
let sampled: SampleSource | undefined
let unplayableSet: string | undefined
if (options.slices !== undefined) {
  try {
    sampled = loadSampleSource(options.slices, options.sliceMode, {
      sampleRate: options.sampleRate,
      directory: slicesFolder,
    })
  } catch (error) {
    const reason = (error as Error).message
    if (cli.flags.slices !== undefined) {
      console.error(
        reason === 'not a slice set'
          ? `--slices must be the name of a sample set in ${slicesFolder}`
          : `--slices: couldn't play "${options.slices}": ${reason}`
      )
      process.exit(1)
    }

    unplayableSet =
      reason === 'not a slice set'
        ? `The sample set "${options.slices}" isn't there any more`
        : `Couldn't play the sample set "${options.slices}" (${reason})`
  }
}

const sound =
  sampled === undefined && options.sound === 'sampled' ? 'piano' : options.sound
const pianoInstead =
  sound === options.sound
    ? undefined
    : (unplayableSet ?? 'No sample set is picked yet')

const here = path.dirname(fileURLToPath(import.meta.url))
const samples = new SampleLibrary(
  path.resolve(here, '..', 'assets', 'piano-sounds')
)

/**
The sample sets a kept loop's notes were played on, to find each by name and
mode, and what to say about those that can't be played.
*/
const setsFor = (loop: KeptLoop | undefined) => {
  const loops = loop === undefined ? [] : [loop, ...(loop.others ?? [])]
  const notes = loops.flatMap(({ layers }) => layers.flat())
  const { sets, missing } = loadLoopSets(notes, {
    sampleRate: options.sampleRate,
    directory: slicesFolder,
    loaded: sampled,
  })
  const byKey = new Map(sets.map((set) => [setKey(set.name, set.mode), set]))
  return {
    sets,
    find: (set: string, mode: SampleMode) =>
      byKey.get(setKey(set, mode))?.instrument,
    missing: missing.length === 0 ? undefined : missingSetsText(missing),
  }
}

if (command === 'export') {
  const saved = readLoop(loopFile)
  const loopSets = setsFor(saved.loop)
  const { ok, text, warning } = runExport({
    file: cli.input[1],
    force: cli.flags.force,
    // A tempo typed now wins over the loop's own, as when it's played.
    loop: saved.loop && {
      ...saved.loop,
      ...(cli.flags.tempo !== undefined && { tempo: options.tempo }),
    },
    problem: saved.problem,
    sound,
    sampled,
    sets: loopSets.find,
    setsMissing: loopSets.missing,
    pianoInstead,
    release: options.release,
    sampleRate: options.sampleRate,
    samples,
    directory: options.exportFolder ?? process.cwd(),
    cwd: process.cwd(),
  })
  if (warning !== undefined) {
    console.error(warning)
  }

  if (ok) {
    console.log(text)
  } else {
    console.error(text)
  }

  process.exit(ok ? 0 : 1)
}

const sampleProblem =
  pianoInstead === undefined
    ? unplayableSet
    : `${pianoInstead}, so tPiano plays the piano. \` picks a set`

// A second tPiano goes by a name of its own, and keeps its own loop.
await claimCopy(SYNC_APP)

// The loop kept from last time, with the tempo, grid and click typed now
// in place of its own.
const keptFile = copyFile(SYNC_APP, loopFile)
const kept = readLoop(keptFile)
const lastLoop: KeptLoop | undefined = kept.loop && {
  ...kept.loop,
  ...(cli.flags.tempo !== undefined && { tempo: options.tempo }),
  ...(cli.flags.quantize !== undefined && { quantize: options.quantize }),
  ...(cli.flags.click !== undefined && { click: options.click }),
}
const openLastLoop = cli.flags.lastLoop && lastLoop !== undefined
// The sample sets the last loop was played on, loaded now so its notes are
// ready to play on them when it opens.
const lastLoopSets = setsFor(lastLoop)
// Opened straight away, the loop's tempo is the one other apps are offered.
const startTempo = openLastLoop ? lastLoop.tempo : options.tempo

/**
Make a note of the starting sound, which is then kept.
*/
const makeNote = (midi: number) => {
  if (sound === 'piano') {
    samples.sound(midi, options.sampleRate)
  } else if (sound === 'sampled') {
    if (sampled) {
      sampledNote(sampled.instrument, midi)
    }
  } else {
    synthNote(sound, midi, options.sampleRate)
  }
}

// The first note made also sets up the piano and warms up its code, which
// takes a few times as long as the notes after it: do that now, not on the
// first key press.
samples.sound(60, options.sampleRate)
makeNote(60)

// The rest of the letter keys' notes are made while the sound player
// starts, likeliest first: at 44.1 kHz a chord of notes made from scratch
// takes longer than the lead. The piano's, the synths' and a pitched sample
// set's are made on threads of their own, several at once; a set played on
// keys has nothing to make, and its notes are kept here, one per turn, so
// that start isn't held up. The piano gets the keys ready again once it
// opens, and finds these made or being made. startApp stops the threads on
// the way out.
const noteMaker = new NoteMaker({ samples, sampleRate: options.sampleRate })
noteMaker.warm()
const startKeys = notesInReach(midiFor('C', options.octave))
let warming: ReturnType<typeof setImmediate> | undefined
const warmNext = () => {
  const midi = startKeys.shift()
  if (midi === undefined) {
    warming = undefined
    return
  }

  makeNote(midi)
  warming = setImmediate(warmNext)
}

const startSet = sound === 'sampled' ? sampled?.instrument : undefined
if (isMadeSound(sound)) {
  noteMaker.make(startKeys.map((midi) => ({ sound, midi })))
} else if (startSet && recipeOf(startSet)) {
  noteMaker.make(
    startKeys.map((midi) => ({ sound, midi, instrument: startSet }))
  )
} else {
  warming = setImmediate(warmNext)
}

// Sets picked with ` are read on a thread of their own, started now so the
// first pick doesn't wait for it. startApp stops it on the way out.
const audioWorker = createAudioWorker()
audioWorker.warm()

const prefer = options.output
const openSound = async (latency: number | undefined) =>
  openOutput(samples, {
    sampleRate: options.sampleRate,
    prefer,
    streamCommand: options.stream,
    fileCommand: options.player,
    latency,
    playerBuffer: options.playerBuffer,
    release: options.release,
    notes: noteMaker,
    fx: cli.flags.fx,
  })

let { output, problems } = await openSound(options.latency)
// The piano gets its keys ready itself from here on.
clearImmediate(warming)

let calibrationProblems: string[] = []
let calibrationQuit = false
if (cli.flags.calibrate) {
  const calibration = await calibrateLatency({
    app: 'tPiano',
    unavailable:
      "The check needs a player that streams audio, and sound isn't going to one. See tpiano --help under Sound.",
    savedMeans:
      'Loop notes are then recorded where you heard them, allowing for it.',
    file: settingsFile,
    open() {
      // The clicks aren't music: they stay out of tFx.
      output.holdFx?.(true)
      // Silent has nothing to hear the clicks with, even when it feeds tFx.
      const engine =
        output.kind === 'silent' ? undefined : output.calibrationEngine
      return {
        clock: engine && {
          // The time the sound spends inside tPiano is left out: the
          // stream adds it again on top of the saved latency.
          now: () => engine.now() - engine.delay,
          click: engine.clickAt,
          cancel: engine.cancel,
        },
        close() {
          output.holdFx?.(false)
        },
      }
    },
  })
  if (calibration.quit) {
    output.close()
    noteMaker.close()
    // The process ends on its own once all is closed; nothing below runs.
    calibrationQuit = true
    endProcess(0)
  } else if (calibration.latency !== undefined) {
    calibrationProblems = calibrationNotes(calibration, 'tPiano')
    // The player's delay is set when it starts, so start it again.
    output.close()
    ;({ output, problems } = await openSound(calibration.latency))
  }
}

const startPiano = async () => {
  // What is wrong as tPiano starts, most important first. Each stays on the
  // message line until Esc, and the help lists them again. A narrow window
  // shows a short form that leads with what to do.
  const startProblems: StartProblem[] = []
  /**
Put a problem first.
*/
  const first = (problem: StartProblem) => {
    startProblems.unshift(problem)
  }

  // With no stream player, this says what to install too.
  if (problems.length > 0) {
    first(`Sound: ${problems.join('; ')}`)
  }

  // A setting the file got wrong comes first: the rest of the file still
  // counts, so the player should know which one didn't.
  const settingsProblems = [
    ...fileProblems,
    ...keyProblems,
    ...calibrationProblems,
  ]
  if (settingsProblems.length > 0) {
    const problem = settingsProblems.join('; ')
    first(problem)
  }

  if (sampleProblem !== undefined) {
    first(sampleProblem)
  }

  // A loop that can't be opened names its file; a narrow window shows the
  // short form, without the path.
  const loopProblem: StartProblem | undefined =
    kept.problem === undefined
      ? undefined
      : { text: kept.problem, short: kept.short }
  const lastLoopProblem: StartProblem | undefined =
    loopProblem ??
    (lastLoop === undefined && cli.flags.lastLoop
      ? 'No loop kept from last time yet, so tPiano starts fresh'
      : undefined)
  if (lastLoopProblem !== undefined) {
    first(lastLoopProblem)
  }

  // Each tPiano has a file of its own. This is for when it couldn't tell that
  // another is open, so that two don't write over each other's loop.
  const loopLock = lockLoop(keptFile)
  if (loopLock.held) {
    process.once('exit', loopLock.release)
  } else {
    const problem = "Another tPiano is open, so this one's loop isn't kept"
    first(problem)
  }

  // MIDI keyboards play it, those plugged in later too. Without MIDI on the
  // machine it plays on, and says so only when a device was asked for. A
  // controller's drum pads are left to the drums, unless `midi` names them.
  const { input: midi, problem: midiProblem } = await openMidiInput({
    want: options.midi,
    only: ['keys', 'knobs', 'faders', 'buttons'],
  })
  if (midiProblem !== undefined) {
    first(midiProblem)
  }

  // With --sync, lead the other apps or follow the one already leading. If
  // that fails, tPiano plays on its own.
  let sync: BeatLink | undefined
  if (cli.flags.sync) {
    try {
      sync = await joinSync({
        app: SYNC_APP,
        tempo: startTempo,
        beatsPerBar: openLastLoop ? lastLoop.beatsPerBar : options.beatsPerBar,
      })
    } catch {
      first(syncMessages.unreachable('tPiano'))
    }
  }

  // Saves the loop as it changes; closed when the piano closes, and on the
  // signals that close the terminal. Says whether the loop was kept.
  let closeKeeper: (() => boolean) | undefined

  /**
Save a choice made with a key in the settings file. Returns what the player
should know about it, if anything.
*/
  const keep = (values: Parameters<typeof keepSettings>[1]) =>
    keepSettings(settingsFile, values).text

  /**
Keep a sample set picked with I, and how it plays, as the sound.
*/
  const keepSampled = ({ name, mode }: { name: string; mode: SampleMode }) =>
    keep({ sound: 'sampled', slices: name, sliceMode: mode })

  // What to say once the piano has closed, such as where a take was saved.
  const closingWords: string[] = []

  await startApp(
    <App
      initialOctave={options.octave}
      initialOctaves={options.octaves}
      output={output}
      muted={options.mute}
      velocities={options}
      exportDirectory={options.exportFolder}
      release={options.release}
      sampleRate={options.sampleRate}
      samples={samples}
      loop={{
        tempo: startTempo,
        quantize: options.quantize,
        metronome: options.click,
        undoNotes: options.undo,
        beatsPerBar: options.beatsPerBar,
      }}
      notice={startProblems}
      sync={sync}
      midi={midi}
      roll={options.roll}
      sound={sound}
      sampled={sampled}
      sampleDirectory={slicesFolder}
      audioWorker={audioWorker}
      lastLoop={cli.flags.fresh ? undefined : lastLoop}
      besideLoop={cli.flags.fresh ? lastLoop : undefined}
      openLastLoop={openLastLoop}
      loopSets={lastLoopSets.sets}
      loopSetsMissing={lastLoopSets.missing}
      keepLoop={
        loopLock.held
          ? (looper, report) => {
              const keeper = keepLoop({
                looper,
                file: keptFile,
                saved: kept.text,
                broken: kept.broken,
                ...saveProblems(
                  {
                    problem(text) {
                      report.problem(text)
                    },
                    resolve() {
                      report.saved?.()
                    },
                  },
                  {
                    id: 'keep',
                    text: (error) =>
                      `Couldn't keep the loop: ${fileReason(error)}`,
                    onSave(_file, saves) {
                      if (saves === 1) {
                        report.note(
                          'Your loop is kept for next time (it saves as you go)'
                        )
                      }
                    },
                  }
                ),
              })
              closeKeeper = () => {
                keeper.close()
                return keeper.saver.problem === undefined
              }

              return () => {
                keeper.close()
              }
            }
          : undefined
      }
      onStart={(say) => {
        void remindOfUpdate({ app: 'tPiano', from: import.meta.url, say })
      }}
      onRollChange={(roll) => keep({ roll })}
      onQuantizeChange={(quantize) => keep({ quantize })}
      onSoundChange={(next) => keep({ sound: next })}
      onSampledChange={keepSampled}
      onClosed={(text) => {
        closingWords.push(text)
      }}
    />,
    // However the piano ends (Ctrl+C, a kill, a closed terminal or a crash), the
    // loop is kept, a take still being recorded is saved, and the sound stops.
    // A signal exits with its usual status, such as 143 for SIGTERM.
    ({ signal }) => {
      const loopKept = closeKeeper?.() ?? true
      // A closed terminal has nobody to say it to.
      if (signal !== 'SIGHUP') {
        for (const text of closingWords) {
          console.log(text)
        }
      }

      midi?.close()
      sync?.close()
      output.close()
      noteMaker.close()
      return loopKept
    }
  )
}

if (!calibrationQuit) {
  await startPiano()
}

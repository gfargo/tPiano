#!/usr/bin/env node
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { render } from 'ink'
import meow from 'meow'
import React from 'react'
import { commandProblem } from '@gfargo/tsoundkit/players'
import { joinSync } from '@gfargo/tsoundkit/sync'
import { DEFAULT_UNDO_STEPS, undoBudgetProblem } from '@gfargo/tsoundkit/undo'
import App from './app.js'
import { installHint, openOutput, SAMPLE_RATE } from './audio/output.js'
import { SampleLibrary } from './audio/samples.js'
import { isQuantize, quantizeProblem, wholeNumberProblem } from './flags.js'
import { MAX_TEMPO, MIN_TEMPO } from './looper.js'
import { MAX_OCTAVE, MIN_OCTAVE } from './notes.js'
import { SYNC_APP, type BeatLink } from './sync.js'

/* eslint-disable unicorn/no-incorrect-template-string-interpolation -- the help shows literal {file}, {rate} and {channels} placeholders */
const cli = meow(
  `
  Usage
    $ tpiano

  Options
    --octave, -o   Octave the A key starts on, 0-7 (default 4, middle C)
    --octaves      Octaves to show, 1-4 (default 2, fewer if the window is narrow)
    --mute, -m     Start with sound off
    --tempo, -t    Loop tempo in BPM, 40-240 (default 96)
    --quantize     Snap loop notes to a grid: off, 1/4, 1/8 or 1/16
                   (default off)
    --no-click     No click while the loop plays (it still counts in)
    --undo         How many recorded notes Backspace can take back, one at a
                   time, 0-1000 (default 50). 0 makes Backspace take back
                   whole layers instead.
    --sync         Play in time with tPiano, tDrums or tBand running with
                   --sync in another terminal: the loop starts on their bar
                   and the tempo is shared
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

  Sound
    tPiano mixes its own audio and streams it to a player on your PATH:
    pacat or aplay on Linux, SoX (play) or ffplay anywhere. Notes start within
    a few hundredths of a second and fade out when you let go. Without one it
    plays each note through afplay (macOS), pw-play/paplay (Linux) or
    PowerShell (Windows): slower to start, and notes ring out. Install SoX for
    the best sound: brew install sox, apt install sox, or winget install sox.

  Keys
    A S D F G H J K L ; '       play notes, W E T Y U O P play the sharps
    Space                       sustain pedal
    Z / X, ↓ / ↑                octave down / up
    ← / →                       show fewer / more octaves
    Enter                       loop: count in, close the loop, overdub
    Tab                         loop: play / stop (stopping the first take
                                keeps it)
    Backspace                   loop: take back the last note (hold to keep
                                going)
    Delete, Shift+Backspace     loop: take back the last layer (Alt+Backspace
                                too)
    \\ twice                     loop: clear
    - / =                       loop tempo (Shift: ±5)
    0                           loop: tap the tempo
    5 / 8                       loop click on / off, snap to a grid
    9                           save the loop as a MIDI file (tpiano-loop.mid,
                                never over an existing file)
    M                           mute,  Esc  all notes off,  ?  toggle help
    Ctrl+Z                      suspend (type fg to come back)
    Ctrl+C                      quit

  Colors
    Set NO_COLOR=1 to draw without colors: black keys in inverse video and
    held keys shaded.

  Holding and releasing notes needs a terminal that reports key releases
  (kitty keyboard protocol): kitty, Ghostty, WezTerm, iTerm2, Alacritty, foot,
  Windows Terminal 1.25+ or VS Code. Elsewhere tPiano estimates releases.
`,
  {
    importMeta: import.meta,
    // A mistyped flag stops with an error rather than being ignored.
    allowUnknownFlags: false,
    flags: {
      octave: { type: 'number', shortFlag: 'o', default: 4 },
      octaves: { type: 'number', default: 2 },
      mute: { type: 'boolean', shortFlag: 'm', default: false },
      tempo: { type: 'number', shortFlag: 't', default: 96 },
      quantize: { type: 'string', default: 'off' },
      click: { type: 'boolean', default: true },
      undo: { type: 'number', default: DEFAULT_UNDO_STEPS },
      output: { type: 'string' },
      stream: { type: 'string' },
      player: { type: 'string' },
      sync: { type: 'boolean', default: false },
    },
  }
)
/* eslint-enable unicorn/no-incorrect-template-string-interpolation -- end of help text */

const nonEmpty = (value: string | undefined): string | undefined =>
  value === undefined || value.trim() === '' ? undefined : value

const streamCommand = nonEmpty(cli.flags.stream ?? process.env['TPIANO_STREAM'])
const fileCommand = nonEmpty(cli.flags.player ?? process.env['TPIANO_PLAYER'])
const flagProblems = [
  wholeNumberProblem('octave', cli.flags.octave, MIN_OCTAVE, MAX_OCTAVE),
  wholeNumberProblem('octaves', cli.flags.octaves, 1, 4),
  wholeNumberProblem('tempo', cli.flags.tempo, MIN_TEMPO, MAX_TEMPO),
  undoBudgetProblem(cli.flags.undo),
  quantizeProblem(cli.flags.quantize),
  commandProblem(
    cli.flags.stream === undefined ? 'TPIANO_STREAM' : '--stream',
    streamCommand
  ),
  commandProblem(
    cli.flags.player === undefined ? 'TPIANO_PLAYER' : '--player',
    fileCommand
  ),
].filter((problem) => problem !== undefined)
if (flagProblems.length > 0) {
  console.error(flagProblems.join('\n'))
  process.exit(1)
}

const here = path.dirname(fileURLToPath(import.meta.url))
const samples = new SampleLibrary(
  path.resolve(here, '..', 'assets', 'piano-sounds')
)
// The first note made also sets up the piano and warms up its code, which
// takes a few times as long as the notes after it: do that now, not on the
// first key press.
samples.sound(60, SAMPLE_RATE)

const prefer = nonEmpty(cli.flags.output)
const { output, problems } = await openOutput(samples, {
  prefer,
  streamCommand,
  fileCommand,
})

let notice: string | undefined
if (problems.length > 0) {
  notice = `Sound: ${problems.join('; ')}`
} else if (output.kind === 'file') {
  notice = `Notes start late through ${output.name}. For instant notes: ${installHint()}`
} else if (prefer !== 'none' && prefer !== 'off' && output.kind === 'silent') {
  notice = `No sound player found. For sound: ${installHint()}`
}

// With --sync, lead the other apps or follow the one already leading. If
// that fails, tPiano plays on its own.
let sync: BeatLink | undefined
if (cli.flags.sync) {
  try {
    sync = await joinSync({ app: SYNC_APP, tempo: cli.flags.tempo })
  } catch {
    const problem = "Couldn't join the other apps, so tPiano plays on its own"
    notice = notice === undefined ? problem : `${problem}. ${notice}`
  }
}

// Ink asks the terminal about key-release support as soon as it starts, before
// its input hook switches the terminal to raw mode. Switching early keeps the
// terminal's answer from being echoed onto the screen.
if (process.stdin.isTTY) {
  process.stdin.setRawMode(true)
}

const app = render(
  <App
    initialOctave={cli.flags.octave}
    initialOctaves={cli.flags.octaves}
    output={output}
    muted={cli.flags.mute}
    loop={{
      tempo: cli.flags.tempo,
      quantize: isQuantize(cli.flags.quantize) ? cli.flags.quantize : 'off',
      metronome: cli.flags.click,
      undoNotes: cli.flags.undo,
    }}
    notice={notice}
    sync={sync}
  />,
  {
    alternateScreen: true,
    kittyKeyboard: {
      mode: 'auto',
      // Letters only report releases when every key is sent as an escape code.
      flags: [
        'disambiguateEscapeCodes',
        'reportEventTypes',
        'reportAllKeysAsEscapeCodes',
      ],
    },
  }
)

await app.waitUntilExit()
sync?.close()
output.close()

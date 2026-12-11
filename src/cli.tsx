#!/usr/bin/env node
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { render } from 'ink'
import meow from 'meow'
import React from 'react'
import App from './app.js'
import { detectPlayer } from './audio.js'
import { clampOctave } from './notes.js'

/* eslint-disable unicorn/no-incorrect-template-string-interpolation -- the help shows the literal {file} placeholder */
const cli = meow(
  `
  Usage
    $ tpiano

  Options
    --octave, -o   Octave the A key starts on, 0-7 (default 4, middle C)
    --octaves      Octaves to show, 1-4 (default 2, fewer if the window is narrow)
    --mute, -m     Start with sound off
    --player       Command that plays a .wav file, e.g. "ffplay -nodisp -autoexit"
                   Use {file} where the file path goes, otherwise it is appended.
                   Also read from the TPIANO_PLAYER environment variable.

  Sound
    tPiano plays notes through a command-line audio player it finds on your
    PATH: afplay on macOS; pw-play, paplay or aplay on Linux; ffplay, sox (play)
    or mpv anywhere; PowerShell on Windows as a last resort (slower to start).

  Keys
    A S D F G H J K L ; '       play notes, W E T Y U O P play the sharps
    Space                       sustain pedal
    Z / X, ↓ / ↑                octave down / up
    ← / →                       show fewer / more octaves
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
    flags: {
      octave: { type: 'number', shortFlag: 'o', default: 4 },
      octaves: { type: 'number', default: 2 },
      mute: { type: 'boolean', shortFlag: 'm', default: false },
      player: { type: 'string' },
    },
  }
)
/* eslint-enable unicorn/no-incorrect-template-string-interpolation -- end of help text */

const soundsDirectory = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  'assets',
  'piano-sounds'
)

const player = detectPlayer(cli.flags.player ?? process.env['TPIANO_PLAYER'])

// Ink asks the terminal about key-release support as soon as it starts, before
// its input hook switches the terminal to raw mode. Switching early keeps the
// terminal's answer from being echoed onto the screen.
if (process.stdin.isTTY) {
  process.stdin.setRawMode(true)
}

render(
  <App
    initialOctave={clampOctave(cli.flags.octave)}
    initialOctaves={Math.max(1, Math.min(4, cli.flags.octaves))}
    player={player}
    muted={cli.flags.mute}
    soundsDirectory={soundsDirectory}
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

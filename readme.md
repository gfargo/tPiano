# tPiano 🎹

[![npm](https://img.shields.io/npm/v/@gfargo/tpiano)](https://www.npmjs.com/package/@gfargo/tpiano)

A playable piano for your terminal, built with TypeScript, React and [Ink](https://github.com/vadimdemedes/ink).

Hold keys to sustain notes, play chords, use a sustain pedal, and move across all 88 keys of a piano.

## Install

tPiano needs Node.js 22 or newer.

```bash
npx @gfargo/tpiano
# or
npm install --global @gfargo/tpiano
tpiano
```

## Playing

| Keys                        | What they do                 |
| --------------------------- | ---------------------------- |
| `A S D F G H J K O L P ; '` | Play notes (white keys)      |
| `W E T Y U`                 | Play the sharps (black keys) |
| `Space`                     | Sustain pedal                |
| `Z` / `X` or `↓` / `↑`      | Octave down / up             |
| `←` / `→`                   | Show fewer / more octaves    |
| `M`                         | Mute                         |
| `Esc`                       | All notes off                |
| `?`                         | Show or hide the help        |
| `Ctrl+C`                    | Quit                         |

Options:

```text
--octave, -o   Octave the A key starts on, 0-7 (default 4, middle C)
--octaves      Octaves to show, 1-4 (default 2, fewer if the window is narrow)
--mute, -m     Start with sound off
--player       Command that plays a .wav file, e.g. "ffplay -nodisp -autoexit"
```

## Key releases and your terminal

Terminals traditionally only tell programs that a key was pressed, never that it was let go, so a terminal piano couldn't know when to stop a note. tPiano uses the [kitty keyboard protocol](https://sw.kovidgoyal.net/kitty/keyboard-protocol/), which Ink supports since version 6.7, to get real press, repeat and release events.

Terminals that report key releases:

- kitty, Ghostty, foot, Alacritty, Warp, Rio
- iTerm2 3.5 or newer
- WezTerm, with `enable_kitty_keyboard = true` in its config
- Windows Terminal 1.25 or newer
- VS Code's terminal 1.109 or newer

In other terminals (macOS Terminal, GNOME Terminal, and anything inside tmux for now), tPiano works out releases from your keyboard's auto-repeat. Notes still play, but they ring out instead of stopping when you let go, a held note may sound a second time when auto-repeat starts, and `Space` toggles the pedal instead of being held. The status line shows which of the two modes you're in.

## Sound

tPiano plays its notes through a command-line audio player it finds on your `PATH`:

- macOS: `afplay` (built in)
- Linux: `pw-play`, `paplay` or `aplay`
- Anywhere: `ffplay`, `play` (from SoX) or `mpv`
- Windows: any of the above, or PowerShell as a last resort, which is slower to start each note

To use another player, pass `--player` or set `TPIANO_PLAYER`. Put `{file}` where the sound file goes, or leave it out and the file is added at the end:

```bash
tpiano --player "mpv --no-video --really-quiet {file}"
```

The 88 notes in `assets/piano-sounds` are synthesized by `scripts/generate-notes.mjs`, with no dependencies.

## Development

```bash
git clone https://github.com/gfargo/tPiano.git
cd tPiano
yarn install
yarn start           # build and run
yarn dev             # rebuild on change
yarn test            # build, then run the tests
yarn lint            # Prettier and XO
yarn generate-notes  # rebuild the note samples
```

Project layout:

```text
src/
├── cli.tsx                  Entry point and command-line options
├── app.tsx                  The app: input handling, state and layout
├── components/keyboard.tsx  Draws the piano
├── key-tracker.ts           Turns key events into note on and off
├── audio.ts                 Finds a player and runs one process per note
├── notes.ts                 Note names, MIDI numbers and the key map
└── test/                    Tests (AVA and ink-testing-library)
scripts/generate-notes.mjs   Note sample generator
assets/piano-sounds/         The 88 note samples
```

## Releasing

Releases are made by [release-please](https://github.com/googleapis/release-please) from [Conventional Commits](https://www.conventionalcommits.org/) on `main`. It keeps a release pull request open that bumps the version and updates `changelog.md`. Merging that pull request tags the release and publishes it to npm from GitHub Actions, with provenance.

## License

[MIT](./LICENSE)

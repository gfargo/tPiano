# tPiano 🎹

[![npm](https://img.shields.io/npm/v/@gfargo/tpiano)](https://www.npmjs.com/package/@gfargo/tpiano)
[![Node.js 22+](https://img.shields.io/badge/node-%3E%3D22-339933?logo=node.js&logoColor=white)](https://nodejs.org)
[![Built with Ink](https://img.shields.io/badge/built%20with-Ink-7c3aed)](https://github.com/vadimdemedes/ink)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

A piano for your terminal, built with TypeScript, React and [Ink](https://github.com/vadimdemedes/ink).

Play it from your computer keyboard: hold keys to sustain notes, play chords, use a sustain pedal and move across all 88 keys. Every note is a sample synthesized by tPiano's own script. tPiano mixes the notes itself and streams them to an audio player you already have, or can install in one line.

![tPiano playing a short melody, then C, F and G major chords, then an arpeggio with the sustain pedal down and a run an octave higher](docs/screenshots/demo.gif)

- **Real note lengths**: a note starts when you press a key and stops when you let go, so chords and held notes work
- **A sustain pedal** on `N` that keeps notes ringing after you let go
- **MIDI keyboards**: plug one in and play, with its own velocity, sustain pedal, pitch wheel and transport buttons
- **A looper**: record a few bars over a click, then keep playing on top while they repeat, layer by layer
- **A piano roll** of the loop, beside or below the keyboard, that fits itself to the window
- **All 88 keys**, from A0 to C8, one octave at a time, with one to four octaves on screen
- **Any terminal**: exact releases where the terminal reports them, an estimate from auto-repeat everywhere else
- **No audio libraries**: tPiano mixes its own sound and streams it to `pacat`, `aplay`, SoX or `ffplay`, so notes start at once and fade out cleanly when you let go

## Install

tPiano needs Node.js 22 or newer.

```bash
npx @gfargo/tpiano
# or
npm install --global @gfargo/tpiano
tpiano
```

For the quickest notes on macOS and Windows, install [SoX](https://sourceforge.net/projects/sox/) too (`brew install sox` or `winget install sox`). Linux usually has a player already. See [Sound](#sound).

When a newer version is out, tPiano says so once a day and prints the command that updates it when you quit. It never updates by itself. `TSOUNDKIT_UPDATES=off` turns this off, and `npx @gfargo/tmusic update off` does it for good, in every app.

## Playing

The home row plays the white keys and the row above it plays the black keys, like most music software:

```text
  W   E       T   Y   U       O   P
A   S   D   F   G   H   J   K   L   ;   '
C   D   E   F   G   A   B   C   D   E   F
```

On a QWERTZ, AZERTY or Dvorak keyboard, set the `layout` [setting](#settings) and the keys stay in the same places, named on screen as your keyboard types them (see [Keyboard layouts](#keyboard-layouts)).

Hold several keys for a chord, and hold `N` for the sustain pedal. Hold `Shift` with a note key to play it louder, an accent, as `Shift` does in tDrums and tBand; a plain key plays a little softer, so there's room above it. The loop keeps how loud each note was. Loudness needs a player that streams audio (see [Sound](#sound)): the file fallback plays every note at one level.

The header says only what is unusual: the octave, `sustain` while the pedal is down, a take being recorded, a sound other than the piano, `muted`, how `--sync` stands, and `→ tFx` with tFx's look while tFx is running. It names the sound player only when something is wrong with it (`sound: off`, `sound: no player`, `sound: failed` when every player tried quit at once, or `sound: sox failed`, naming the player, when the one playing gives up, or a player with loose timing), and that never makes way for anything else. The right end of the header names what the held and pedalled notes make: a chord such as `C major`, `Am7` or `G7/B` (a chord over a bass note that isn't its root), or for two notes the interval between them, such as `perfect 5th`. One note, or notes that make no chord tPiano knows, show nothing there.

A window too narrow for two octaves draws one, but `O`, `L`, `P`, `;` and `'` still play the notes past its right edge. A `›` strip on that edge shows they're there and lights up as `▸` while one sounds, and the line under the keyboard names the note with a `›`, as in `D5›`.

![tPiano widening from two to four octaves, moving down two octaves, then playing up through C2 and C3](docs/screenshots/octaves.gif)

| Keys                              | What they do                                                                                                                                                     |
| --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `A`–`K` `L` `;` `'`               | Play notes (white keys)                                                                                                                                          |
| `W E T Y U O P`                   | Play the sharps (black keys)                                                                                                                                     |
| `Shift` + a note key              | Play the note louder                                                                                                                                             |
| `N`                               | Sustain pedal                                                                                                                                                    |
| `Z` / `X`, `[` / `]` or `↓` / `↑` | Octave down / up                                                                                                                                                 |
| `←` / `→`                         | Show fewer / more octaves                                                                                                                                        |
| `Enter`                           | Loop: record, close, overdub                                                                                                                                     |
| `Space`                           | Loop: play / stop                                                                                                                                                |
| `Backspace`                       | Loop: take back the last note                                                                                                                                    |
| `Ctrl+Y`                          | Loop: bring back what was taken back                                                                                                                             |
| `R` or `Tab`, `Shift+Tab`         | Piano roll: auto, below, beside or off, and back                                                                                                                 |
| `C`                               | Record a take as MIDI, `C` again saves                                                                                                                           |
| `V` / `Shift+V`                   | Next / previous sound: piano, grand piano, felt piano, honky-tonk, electric piano, reed piano, clavinet, harpsichord, vibraphone, music box, organ, strings, pad |
| `` ` ``                           | Play a sample set from tSampler                                                                                                                                  |
| `M`                               | Mute                                                                                                                                                             |
| `Esc`                             | All notes off and put messages away, or close help                                                                                                               |
| `?`                               | Show or hide the help                                                                                                                                            |
| `↑` / `↓`, `PgUp` / `PgDn`        | Turn the help's pages                                                                                                                                            |
| `Ctrl+Z`                          | Suspend (`fg` brings it back)                                                                                                                                    |
| `Ctrl+C`                          | Quit                                                                                                                                                             |

The loop, tempo, help and quit keys are the ones tDrums, tBand and tBass use: `Space` plays and stops the loop, as it does there, and the sustain pedal is on `N`. `[` and `]` move the octave, as they do in tBand, and `` ` `` opens the sample sets, the key tSoundKit shares for them. The footer shows the main keys, and `?` lists all of them, in groups for playing, the loop and the rest. Where the window is too small for them all, the help runs to more than one page: `↑` `↓` `PgUp` and `PgDn` turn its pages, as in the other apps. While the help is open, the keys behind it wait: only `?`, `Esc`, `Ctrl+Z` and `Ctrl+C` act. Its last page lists any problem still standing first, then says what the piano roll's marks mean and how key releases are read where they are estimated. tPiano needs a window of at least 44×12; in a smaller one it says so until you make it bigger, and only `Ctrl+C`, `Ctrl+Z` and `Esc` act meanwhile.

The line above the footer says what just happened, such as `Sound: organ`, and that fades after a few seconds. What is wrong, such as a player that stopped or a loop that couldn't be saved, starts with `!` and stays until `Esc` puts it away or it comes right; the help lists it again.

tPiano asks the terminal for its background as it starts, and on a white or pale one draws with darker colors that read on it; the keys keep their own white and black. Set `"theme": "dark"` or `"light"` in your [settings file](#settings) to choose. Set `NO_COLOR=1` to draw without colors, whichever theme you use: black keys show in inverse video, held keys fill with a shade, and keys past the piano's 88 are dotted.

### MIDI keyboards

The [MIDI guide](https://music.griffen.codes/docs/tpiano/midi) has every control in tables, and [what a Launchkey MK3 does](https://music.griffen.codes/docs/midi/launchkey-mk3). To get your controller's pads and knobs supported, [request it](https://music.griffen.codes/midi#request).

Plug in a MIDI keyboard, before or after you start tPiano, and play: the header names it (`midi: KeyStep 37`). It plays all 88 keys whatever octave the letters are on, each note as loud as you strike it, and its sustain pedal works like `N`. Its notes go into the loop and takes with their velocity, and every sound plays from it. Keys end when you let go of them, even in a terminal that doesn't report key releases. Notes off the screen still sound, and are named under the keyboard.

tPiano listens to every MIDI device unless you choose: `--midi keystep` listens only to devices with that in their name, and `--midi off` to none. Keep the choice as `midi` in the [settings file](#settings). If a device by that name isn't there, tPiano says which ones are, and connects once it's plugged in. Pull a device out while you play and its notes stop.

The pitch wheel bends the notes you play up to two semitones each way. The loop stays on pitch, and the bend isn't recorded into it. The file players can't bend. On a controller tPiano knows by name, such as a Launchkey, the buttons work the loop: Play, Stop, Record and Loop. Record starts a take, and pressing it again closes the take and plays it (`Enter` goes on recording a new layer); after that it starts and stops adding a layer. Capture MIDI keeps what you just played, though nothing was recording. Loop also closes a take, and never starts one. Hold Loop to make the loop twice as long, the second half a copy of the first. Where it has them, Click and Undo do what `5` and `Delete` do, and Quantise snaps the notes already in the loop to the grid, or to 1/16 notes with the grid off. Undo then puts them back, unless `--undo 0` keeps nothing to put back. Hold Quantise for the next grid, which snaps them to that one instead, and with nothing recorded a press does the same as `8`. Up and down change the sound, ▶ (scene launch) plays from the top and Stop Solo Mute mutes. Hold Undo to clear the whole loop, and press it again to bring it back. Beside device buttons, the track buttons pick one of the [four loops](#four-loops), and holding track right copies this one to the place beside it. The controller's screen shows the sound, the loop and the number of layers as each changes. The first fader is how loud tPiano plays, knob 1 how bright and knob 8 how loud, and the header says `vol 64%` until it is full again. In a jam each app has a fader of its own, in the order they were started, and the ninth is all of them. The mod wheel does nothing.

In a jam started by [tMusic](https://github.com/gfargo/tMusic) one controller plays every app in turn: Device Select and Device Lock pick which, or the track buttons on one without those, and the header says `midi: on tbass` while it plays another. Stop twice stops them all. To do the same by hand, start each app with `--sync`: it takes turns by itself, and its fader works all the time. `--midi auto:all` plays it always, whichever app is picked.

On a Launchkey MK3 the other buttons work inside the app. Up and Down go through the sounds.

On a Novation Launchkey MK3, the screen names the sound and says when the loop plays or records. The keyboard goes back to normal when the app quits. To leave it alone, such as for a DAW, run `tmusic lights off`, or put `{"midiLights": false}` in the `settings.json` of the `tsoundkit` config folder, beside tPiano's own.

The drum pads on a controller don't play the piano, so one like the Launchkey can play tDrums with its pads and tPiano with its keys. To play notes from them too, use `--midi auto:keys+pads`, or `--midi launchkey:keys+pads` for one device. tPiano tells pads from keys on [the controllers tSoundKit knows](https://github.com/gfargo/tSoundKit#playing-from-a-midi-keyboard); on others, notes on channel 10 count as pads.

MIDI comes from [`@julusian/midi`](https://github.com/Julusian/node-midi), a native module that npm installs where it can. Where it can't, tPiano plays without MIDI. On Linux it needs ALSA's sequencer (`/dev/snd/seq`; `sudo modprobe snd-seq` if it's missing).

### Keyboard layouts

The keys above are where they are on a US (QWERTY) keyboard. Set `"layout"` in your [settings file](#settings) to `"qwertz"`, `"azerty"` or `"dvorak"` and tPiano's keys stay in those places on yours: the keyboard on screen, the footer and the help name them as your keyboard types them. The loop, tempo and help keys are tSoundKit's shared ones and keep their characters, as in tDrums and tBand.

| Layout   | Notes (white, then black)                | Octave       | Pedal | Mute, take, sound, roll |
| -------- | ---------------------------------------- | ------------ | ----- | ----------------------- |
| `qwerty` | `A S D F G H J K L ; '`, `W E T Y U O P` | `Z X`, `[ ]` | `N`   | `M C V R`               |
| `qwertz` | `A S D F G H J K L Ö Ä`, `W E T Z U O P` | `Y X`        | `N`   | `M C V R`               |
| `azerty` | `Q S D F G H J K L M Ù`, `Z E T Y U O P` | `W X`        | `N`   | `, C V R`               |
| `dvorak` | `A O E U I D H T N S`, `, . Y F G R L`   | `; Q`        | `B`   | `M J K P`               |

A layout leaves a place empty where what it types there already does something else, so no key ever does two things: the keys in the places of `[` and `]` type `Ü +` on QWERTZ, where `+` is `Shift+=`, the tempo key, and `^ $` on AZERTY, where `^` waits for a letter, and on Dvorak they type `/ =`, the help and tempo keys, and the key in the place of `'` types `-`, the tempo key, so Dvorak has no key for the top F. `↓` and `↑` move the octave on every layout. On AZERTY only a plain `,` mutes, since `Shift+,` types `?`.

### Looping

Record a short part, then play over it while it repeats. The looper works like [tBand](https://github.com/gfargo/tBand)'s, so a loop lines up with tBand and tDrums at the same tempo; with `--sync` it plays in time with them and [tBass](https://github.com/gfargo/tBass) (see [Playing with tDrums, tBand and tBass](#playing-with-tdrums-tband-and-tbass)).

1. Press `Enter`. A click counts the beat.
2. Play. Your first note starts the loop; played close to a click, the loop starts on that click.
3. Press `Enter` at the end of your part. The loop closes on the nearest whole bar (the line under the keyboard shows how many bars that is) and starts repeating, and tPiano keeps recording on top: each pass you play over becomes a new layer.
4. Press `Enter` to stop recording and just listen, and again to record more.

![A two-bar loop recording a third layer: the line under the keyboard shows a red dot, the place in the loop, 2 bars, 3 layers and 96 bpm, with the loop's lanes for C4 and C3 below it](docs/screenshots/looper.svg)

| Keys        | What they do                                                                                                            |
| ----------- | ----------------------------------------------------------------------------------------------------------------------- |
| `Enter`     | Count in, close the first loop, start or stop overdubbing                                                               |
| `Space`     | Stop the loop, or play it again from the top. Stopping the first take keeps it, closed to whole bars like `Enter`       |
| `Backspace` | Take back the newest note, wherever it is in the loop. Hold it to keep going, back through the last 50 notes            |
| `Delete`    | Take back the newest layer (`Shift` or `Alt`+`Backspace` does the same; on a Mac laptop, `Fn`+`Backspace` is `Delete`)  |
| `Ctrl+Y`    | Bring back what `Backspace` or `Delete` took back, last first, until you record a new note                              |
| `\`         | Clear the loop: press it twice within three seconds (any other key lets the question go). `Backspace` brings it back    |
| `-` `=`     | Tempo down / up, 40 to 240 bpm (with `Shift`, by 5)                                                                     |
| `0`         | Tap the tempo: tap it on the beat two or more times, as in tBand                                                        |
| `5`         | Click on / off while the loop plays (it always counts in)                                                               |
| `8`         | Snap new notes to a grid: off, 1/4, 1/8, 1/16 or 1/32 (default off), kept in the [settings file](#settings)             |
| `*`         | `Shift`+`8`: snap the notes already in the loop to that grid, as if you'd played them on it. `Backspace` puts them back |
| `9`         | Save the loop as MIDI and WAV files: one pass at the loop's tempo, each note on the sound you played it with            |

`9` writes `tpiano-loop.mid` and `tpiano-loop.wav` in the folder you started tPiano from (or the `exportFolder` [setting](#settings)), or `tpiano-loop-2.mid` and `.wav` and so on if either name is taken, so it never replaces a file: if a WAV by that name turns up while it is being written, `9` leaves it and says `… is there already; nothing was saved`. The MIDI file is one pass long, so a DAW can loop it as it is, and in the loop's time (4/4, or 3/4 and so on, see below). Each note keeps how hard you played it: velocity 120 with `Shift`, 80 without.

The WAV file is the loop as you hear it: one pass with each note on the sound you played it with, its level, place left to right and release, plus the ring of the last notes, as 16-bit stereo at the [`sampleRate`](#sample-rate) tPiano plays at (44,100 Hz unless you set it). The MIDI file is written at once and the WAV a moment later in slices while you keep playing; the message line shows `Writing tpiano-loop.wav… 40%` as it goes, then names both files and where they went. The WAV is written in one step, so a crash never leaves half a file. A loop over 20 minutes long gets the MIDI file only, and `tpiano export` of one says "Too long for a WAV file: 25 minutes, and the most is 20".

#### Exporting from the command line

`tpiano export` writes the kept loop (see below) to a file without opening the piano, so it works in a script too:

```sh
tpiano export                # tpiano-loop.wav in the export folder, never over a file
tpiano export idea.wav       # a WAV of the loop, as 9 writes it
tpiano export idea.mid       # one pass as MIDI
tpiano export idea.wav --sound organ --tempo 110
```

Each note is played on the sound you recorded it with, in the WAV and on its own channel in the MIDI file, as `9` does. A loop kept before notes kept their sound is played with `--sound`, or the sound `V` keeps in the settings file. A [sample set](#sample-sets) you kept, or name with `--slices`, plays in the WAV too; if a set has gone, its notes are played on the piano and tPiano says so. A `--tempo` you type wins over the loop's own. A file you name is never replaced unless you add `--force`.

#### Beats to a bar

The loop counts four beats to a bar unless you say otherwise. `--beats-per-bar 3`, or `"beatsPerBar": 3` in the [settings file](#settings), makes it 3/4: the click is accented every 3 beats, the loop closes on whole 3-beat bars, the line under the keyboard and the piano roll count bars of 3, and `9` writes the MIDI file in 3/4. Any whole number from 2 to 7 works. For 6/8, use 6 and count the eighths as beats, with the tempo in eighths a minute. With `--sync`, the other apps' bars should have the same number of beats.

The loop is as long as the first take, and everything after it goes round in that. To let the second time round go another way, press `&` (`Shift+7`), or hold Loop on a controller: the loop becomes twice as long, the second half a copy of the first, and plays on without a break. Then record over it or edit the copy. `Backspace` makes it as long as it was. It goes up to 64 bars.

#### Four loops

There are four loops, each with its own notes, length and undo. The tempo, the grid and the click are the same for all.

| Keys            | What they do                                                                                                         |
| --------------- | -------------------------------------------------------------------------------------------------------------------- |
| `1`–`4`         | Go to a loop: on the next bar while one plays, at once when stopped. An empty one stops the loop there               |
| `Shift`+`1`–`4` | Copy this loop into an empty one and carry on with the copy, without a jump. A loop with notes is never written over |
| `6`             | Capture: keep what you just played, though nothing was recording                                                     |
| `&` (`Shift+7`) | Make the loop twice as long, the second half a copy of the first                                                     |

Copy a loop to try something: add to the copy or take notes back, and the first is still there. The line under the keyboard says which loop you're on once you use more than one, such as `loop 2/4`, or `loop 2/4 → 3` while the next one waits for its bar.

`6` over a playing loop makes a layer of the last pass you played. With no loop yet, what you played since the last pause of four seconds becomes one and starts playing: in time with the other apps with `--sync`, and otherwise at the tempo it sounds like you played at. If a rubato part gives an odd tempo, `Backspace` and `Delete` take it back as they do any layer.

#### Editing notes

`Ctrl+E`, or `7`, picks out one of the loop's notes on the piano roll, and the last line shows the keys. In a window with room for only one of them, the roll takes the keyboard's place. It works while the loop plays, and you hear each change on the next pass. Stopped, you hear each note as you pick it.

What you do is done to every note picked. To transpose the loop, press `Ctrl+E`, `Tab`, then `↑` or `↓`. Picked notes move together and keep their timing, and transposing stops for all of them when one reaches the end of the keys, so chords keep their shape. In a long loop the roll shows the bars around the notes you picked.

| Key                    | What it does                                                        |
| ---------------------- | ------------------------------------------------------------------- |
| `←` `→`                | Pick the note before or after. With `Shift`, pick more              |
| `Tab`                  | Pick every note, or go back to one                                  |
| `↑` `↓`                | Transpose by a semitone (`Shift`: an octave)                        |
| `,` `.`                | Earlier or later, by the grid `8` picks, or a sixteenth without     |
| `[` `]`                | Shorter or longer, by the same step                                 |
| `{` `}`                | Softer or louder                                                    |
| `I`                    | Copy to just after, with the copy picked, so `I` again adds another |
| `Delete`               | Take out                                                            |
| `U` / `Y`              | Undo / redo, all the notes of a change at once                      |
| `Ctrl+E`, `Esc`, Enter | Done                                                                |

The other note keys and `Space` do what they always do.

#### Your loop is kept

Once you've recorded a loop, tPiano saves it, and the other three, a second after each change and again when you quit, with its tempo, grid, click and beats to a bar, as `loop.json` in its config folder (beside [the settings file](#settings)). Quitting or closing the terminal doesn't lose it. Nothing is written until a loop has notes, so starting tPiano and quitting without recording leaves the last loop as it was.

At the next start the status line offers it, for example `Your last loop is kept (2 bars, 14 notes at 96 bpm): Space plays it, any other key starts fresh`. `Space` opens it and plays it from the top, with its layers, so `Backspace` and `Delete` still take it back. Any other key starts fresh and does what it always does, so a note plays straight away. What you record then goes into an empty loop, and the last one stays where it was: `1` to `4` go back to it. With all four in use the last one opens instead, so none is lost. `?` and `Ctrl+Z` leave the offer open.

Start with `--last-loop` to open it straight away (stopped: `Space` plays it), or with `--fresh` to start on an empty loop without the offer (with all four in use, recording then replaces them). A `--tempo`, `--quantize` or `--no-click` you type wins over the loop's own. A loop keeps its own beats to a bar, so a 3/4 loop opens in 3/4 whatever `--beats-per-bar` says; clearing it with `\` goes back to the setting. Following another app with `--sync`, the loop opens at the leader's tempo, with `Space` as with `--last-loop`.

Clearing the loop with `\` (or taking it all back) clears the kept one too, so it isn't offered again. Until you record something new, `Backspace` (or `Delete`) brings a cleared loop back and `Ctrl+Y` clears it again, so the kept one stays as it was until then, or until you quit. A second tPiano started while the first is open is `tPiano 2`, and keeps its own loops in `loop-2.json`, so neither loses the other's. A `loop.json` that tPiano can't read is named on the status line and kept aside as `loop.broken-` and the date (such as `loop.broken-20261218-093005.json`, with `-2` and so on rather than replacing an earlier copy) before a new loop replaces it. A `loop.json` that can't be read at all, such as for lack of permission, is left alone and no new loop is kept over it.

#### Playing with tDrums, tBand and tBass

Start tPiano with `--sync`, and tDrums, tBand, tBass, tSynth or tFx with `--sync` in another terminal. The first one started leads and the others follow its tempo; the header says which, for example `sync: following tdrums` or `sync: leading (tdrums, tband)`, and `sync: leading, no other apps yet` while tPiano is alone. In a narrow window it shortens to `sync: leading (2 apps)`, `sync: leading`, `sync: lead`, `sync: following`, `sync: follow`, and so on, rather than being cut.

- The count-in clicks on the shared beat, and your first note starts the loop on the nearest shared bar rather than wherever you played it, so the loop's bars are the other apps' bars. A note played just before that bar folds round to the end of the loop.
- `Space` and `Enter` start the loop on the next shared bar, a moment later if that bar is too close. Until it starts, the line under the keyboard counts down the beats, for example `starts on the next bar, in 3 beats`.
- Following, tPiano takes the leader's tempo, whatever `--tempo` says. A tempo change in any app (`-`, `=`, tapping `0`) goes to all of them, and tPiano says which app changed it, for example `tDrums set the tempo to 120 BPM`. tPiano plays from 40 to 240 BPM. If the others play outside that, it says `The others play at 300 BPM; tPiano goes from 40 to 240, so it can't keep in time`, the header shows `sync: out of time` (`sync: drift` where it's narrow) until they come back, and the loop's bars aren't lined up meanwhile.
- At every bar tPiano checks its bars against the others' and moves the next bar's start onto theirs, so small clock differences never add up. A bar line can move by up to a tenth of a second at a time; no note is played twice or left out.
- When the leading app quits, another takes over at the same tempo, and the music carries on; if that is tPiano, it says `The leader quit, so tPiano leads now`. It also says when another app joins in time or leaves, such as `tDrums joined in time` or `tDrums left`.

If tPiano can't link up, it says `Couldn't reach the other apps to sync, so tPiano plays on its own`. Without `--sync` nothing changes.

Notes keep the length you played them, the sustain pedal included, and each one is recorded where you heard the loop when you played it: tPiano allows for how late the sound player plays, so notes played in time with the loop stay in time when it repeats. The line under the keyboard shows where the loop is, how many bars and layers it has, and what `Enter` does next. Looping needs a player that streams audio (see [Sound](#sound)); with the file fallback, tPiano says what to install, and with `--output none` (and `--no-fx`) it says that sound is off.

You can play two of them: start tPiano again in another terminal and it is `tPiano 2`, on its screen, in the other apps and in tFx, and keeps its own loops, in `loop-2.json`. Each takes the lowest free number as it starts, so the one you start first is always plain tPiano.

#### Playing through tFx

Run [tFx](https://github.com/gfargo/tFx) (`npx @gfargo/tfx`) in another terminal, and tPiano's sound goes through its reverb and echo. tPiano plays as usual and sends tFx a copy, so the effects line up with what you hear.

Nothing changes when tFx isn't running: tPiano doesn't wait on it, and joins in when tFx starts. `--no-fx` turns sending off.

`--output none` turns off the sound you hear, not the send: tPiano still mixes what you play, and the loop, and sends it to tFx, so tFx (or a jam with other apps) can have your playing while tPiano itself stays quiet. The header still says `sound: off`. With `--no-fx` there is nothing to mix, and `--output none` plays nothing at all. The clicks of `--calibrate` are never sent to tFx.

#### The piano roll

The loop also shows on a piano roll: time runs left to right, with the bar numbers along the top, `│` at each bar, `┊` at each beat and `·` on the snap grid when `8` has one on. With a grid on, the roll's columns line up with it, so notes on the grid sit evenly apart, at 1/32 too. Each row is a note, named on the left, from a semitone below the loop's lowest note to one above its highest. A note of the newest layer, the one `Delete` takes back, starts with `●` and holds with `━`; a note of an older layer starts with `•` and holds with `─`. A note played with `Shift` starts with `◆`, or `♦` in an older layer. The playhead is `▼` and `┃`, red while recording, notes the loop is playing show in inverse video, and the names of the notes you're holding light up. Before there's a loop, the roll is an empty bar; the loop line says how to record one.

`R` and `Tab` move the roll between four places (`Shift+Tab` goes back), and tPiano keeps your choice in the [settings file](#settings) for next time:

- **auto** (the default): beside the keyboard when the window is wide enough for both (113 columns with two octaves, 78 with one), below it when the window is tall enough (21 rows), and otherwise the loop's lanes, a tiny roll of one row per octave
- **below**: under the loop line, as tall as the loop needs and the window allows
- **beside**: right of the keyboard, which shows fewer octaves to make room if it has to
- **off**: the lanes only

A window too small for the roll you picked shows the next one down, beside to below to the lanes, until it has room again. A roll too short for every note the loop uses shows only the notes it uses, then lets neighbouring notes share a row, marked with `+` as in `E4+`. The lanes show where notes start: `●` for the newest layer and `•` for older ones, `│` between bars, `·` on the beats and the playhead in inverse video. In a window too short for them, they leave the screen. Without colors (`NO_COLOR=1`), the marks, the playhead and inverse video still tell everything apart.

### Recording a take

To keep what you play without a tempo or whole bars, press `C`. The header shows `○ take` until your first note, which starts the take, then `● take`. Play as freely as you like, then press `C` again: tPiano writes everything from that first note to `tpiano-take.mid` in the folder you started it from, or `tpiano-take-2.mid` and so on, so it never replaces a file, and the message line shows where it went. Quitting with `Ctrl+C`, or closing the terminal, saves a take under way too, and tPiano says where once it has closed.

The file has the sound you played on channel 1 (a piano unless `V` picked another, as for `9`). If you change sounds with `V` during a take, each sound gets the next channel, set to its own General MIDI program, so every note plays back on the sound it was played on. Notes are where you played them, to the millisecond. Each note keeps how hard you played it (velocity 120 with `Shift`, 80 without, or as struck on a MIDI keyboard) and lasts as long as it sounded: while you held its key, while the sustain pedal kept it ringing, or until it died away. So the pedal is in the notes' lengths rather than written as pedal events, and the file plays back the same in any synth. It is written at the loop's tempo, which only changes where a DAW draws the bars. Notes still sounding when you press `C` end there. A take records the keys you play, not the loop, and it works without a sound player too.

### Screens

| Holding a chord                                                                 | Sustain pedal                                                                                   |
| ------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| ![C, E and G held, lit in blue on two octaves](docs/screenshots/held-chord.svg) | ![Released notes ringing in light blue with the pedal down](docs/screenshots/sustain-pedal.svg) |

| Four octaves                                                     | Estimated releases                                                          |
| ---------------------------------------------------------------- | --------------------------------------------------------------------------- |
| ![Four octaves from C2 to C6](docs/screenshots/four-octaves.svg) | ![The header reads releases estimated](docs/screenshots/estimated-mode.svg) |

Press `?` for the list of keys:

![The help screen, page 1 of 2: Play, Loop and More keys, with the turn-pages footer](docs/screenshots/help-screen.svg)

Run `tpiano --help` for every option and key:

![The output of tpiano --help](docs/screenshots/help.svg)

### Options

| Option            | What it does                                                                                                                                                                                                                                        |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--octave`, `-o`  | Octave the A key starts on, 0 to 7 (default 4, middle C)                                                                                                                                                                                            |
| `--octaves`       | Octaves to show, 1 to 4 (default 2, fewer if the window is narrow)                                                                                                                                                                                  |
| `--mute`, `-m`    | Start with the sound off                                                                                                                                                                                                                            |
| `--tempo`, `-t`   | Loop tempo, 40 to 240 bpm (default 96)                                                                                                                                                                                                              |
| `--quantize`      | Snap loop notes to a grid: `off`, `1/4`, `1/8`, `1/16` or `1/32`, also typed as `32` (default `off`)                                                                                                                                                |
| `--beats-per-bar` | Beats to a bar in the loop, 2 to 7 (default 4; see [Beats to a bar](#beats-to-a-bar))                                                                                                                                                               |
| `--no-click`      | No click while the loop plays (it still counts in)                                                                                                                                                                                                  |
| `--roll`          | Where the piano roll goes: `auto`, `below`, `beside` or `off` (default `auto`)                                                                                                                                                                      |
| `--sound`         | What the keys play: `piano`, `grand-piano`, `felt-piano`, `honky-tonk`, `electric-piano`, `reed-piano`, `clavinet`, `harpsichord`, `vibraphone`, `music-box`, `organ`, `strings`, `pad` or `sampled` (default `piano`)                              |
| `--slices`        | Play a sample set saved in tSampler, by its name (see [Sample sets](#sample-sets))                                                                                                                                                                  |
| `--slice-mode`    | How the keys play the set: `pitched` (default) or `keys`                                                                                                                                                                                            |
| `--undo`          | How many recorded notes `Backspace` can take back, 0 to 1000 (default 50)                                                                                                                                                                           |
| `--sync`          | Play in time with tDrums, tBand, tBass, tSynth or a second tPiano running with `--sync` in another terminal                                                                                                                                         |
| `--key`           | Keep what you play in a scale: a key next to it plays the nearest note in it. A scale such as "D celtic" or "Am", an instrument such as "C harmonica" or "D whistle", or its notes, as in "D E F G A C" (see [Playing in a key](#playing-in-a-key)) |
| `--midi`          | MIDI keyboards to play from: `auto` (default), `off` or part of a name, and maybe parts of the device, as in `auto:keys+pads` (see [MIDI keyboards](#midi-keyboards))                                                                               |
| `--no-fx`         | Don't send to tFx (it sends only while tFx is running)                                                                                                                                                                                              |
| `--output`        | Sound output to use: `pacat`, `aplay`, `sox`, `ffplay`, `afplay`, ..., or `none`                                                                                                                                                                    |
| `--stream`        | Command that plays raw audio from stdin (see [Sound](#sound))                                                                                                                                                                                       |
| `--player`        | Command that plays a .wav file, for example `"mpv {file}"`                                                                                                                                                                                          |
| `--latency`       | How late the sound player plays, in seconds, 0 to 2 (see [Settings](#settings))                                                                                                                                                                     |
| `--sample-rate`   | Rate to play and write WAVs at: `22050`, `44100` (default) or `48000` Hz (see [Sample rate](#sample-rate))                                                                                                                                          |
| `--calibrate`     | Measure the latency by tapping along to a click, and save it, before the piano starts                                                                                                                                                               |
| `--last-loop`     | Open the loop kept from last time straight away                                                                                                                                                                                                     |
| `--fresh`         | Start without offering the loop kept from last time                                                                                                                                                                                                 |
| `--force`         | With `export`: replace the file if it's already there                                                                                                                                                                                               |

### Settings

tPiano reads options from a settings file too, so you don't have to type them each time. It's a JSON file in tPiano's config folder:

| System  | Settings file                                                                |
| ------- | ---------------------------------------------------------------------------- |
| Linux   | `~/.config/tpiano/settings.json`, or `$XDG_CONFIG_HOME/tpiano/settings.json` |
| macOS   | `~/Library/Application Support/tpiano/settings.json`                         |
| Windows | `%APPDATA%\tpiano\settings.json`                                             |

Where `XDG_CONFIG_HOME` is set, it's used on every system. `tpiano --help` shows the path on your machine.

```json
{
  "output": "sox",
  "latency": 0.062,
  "tempo": 110,
  "octaves": 3,
  "quantize": "1/8"
}
```

| Setting          | What it holds                                                                                                                                                                                                                    |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `output`         | The sound output, as for `--output`                                                                                                                                                                                              |
| `stream`         | A command that plays raw audio, as for `--stream`                                                                                                                                                                                |
| `player`         | A command that plays a .wav file, as for `--player`                                                                                                                                                                              |
| `latency`        | How late the sound player plays, in seconds, as for `--latency`                                                                                                                                                                  |
| `playerBuffer`   | Makes the sound player's buffer 1 to 4 times longer (default 1), for fewer dropouts on a slow or busy machine, at the cost of a little more delay                                                                                |
| `keys`           | Moves the loop, tempo and help keys to other keys (see [Moving the shared keys](#moving-the-shared-keys))                                                                                                                        |
| `octave`         | The octave the A key starts on, 0 to 7                                                                                                                                                                                           |
| `octaves`        | Octaves to show, 1 to 4                                                                                                                                                                                                          |
| `tempo`          | The loop tempo, 40 to 240 bpm                                                                                                                                                                                                    |
| `quantize`       | The loop grid: `"off"`, `"1/4"`, `"1/8"`, `"1/16"` or `"1/32"`                                                                                                                                                                   |
| `beatsPerBar`    | Beats to a bar in the loop, 2 to 7 (default 4), as for `--beats-per-bar`                                                                                                                                                         |
| `click`          | `false` for no click while the loop plays, as `--no-click`                                                                                                                                                                       |
| `undo`           | How many recorded notes `Backspace` can take back, 0 to 1000                                                                                                                                                                     |
| `roll`           | Where the piano roll goes: `"auto"`, `"below"`, `"beside"` or `"off"`                                                                                                                                                            |
| `sound`          | What the keys play: `"piano"`, `"grand-piano"`, `"felt-piano"`, `"honky-tonk"`, `"electric-piano"`, `"reed-piano"`, `"clavinet"`, `"harpsichord"`, `"vibraphone"`, `"music-box"`, `"organ"`, `"strings"`, `"pad"` or `"sampled"` |
| `slices`         | The sample set `"sampled"` plays, by its name, as for `--slices`                                                                                                                                                                 |
| `sliceMode`      | How the keys play the set: `"pitched"` or `"keys"`                                                                                                                                                                               |
| `mute`           | `true` to start with sound off every time, as `--mute`                                                                                                                                                                           |
| `velocity`       | How hard a plain key strikes, as MIDI velocity, 1 to 127 (default 80)                                                                                                                                                            |
| `accentVelocity` | How hard a key held with Shift strikes, more than `velocity`, up to 127 (default 120)                                                                                                                                            |
| `exportFolder`   | Where takes and loop exports are saved: a full path, `~` for your home folder, or a path from the settings file's folder (default: the folder you started tPiano in)                                                             |
| `midi`           | The MIDI keyboards to play from: `"auto"` (default), `"off"` or part of a device's name, and maybe parts of it, as for `--midi` (see [MIDI keyboards](#midi-keyboards))                                                          |
| `release`        | How long notes take to die away after you let go, 0 to 10 seconds (default: each sound's own)                                                                                                                                    |
| `sampleRate`     | The rate tPiano plays, makes its notes and writes WAV files at: `22050`, `44100` (default) or `48000` Hz, as for `--sample-rate` (see [Sample rate](#sample-rate))                                                               |
| `layout`         | Your keyboard's layout: `"qwerty"` (default), `"qwertz"`, `"azerty"` or `"dvorak"` (see [Keyboard layouts](#keyboard-layouts))                                                                                                   |
| `theme`          | `"auto"` (default) asks the terminal for its background; `"light"` for a white or pale one, `"dark"` for tPiano's usual colors                                                                                                   |

Options you type win over the file, and `TPIANO_STREAM` and `TPIANO_PLAYER` win over its `stream` and `player`. A setting the file gets wrong, or leaves blank, is skipped and named on the status line, and the rest of the file still counts. tPiano reads only the settings above and leaves anything else in the file alone; it writes only `latency`, from `--calibrate`, `roll`, when you press `R`, `quantize`, when you press `8`, `sound`, when you press `V`, and `sound`, `slices` and `sliceMode`, when you pick a sample set with `` ` ``. If the file has a mistake in its JSON when tPiano writes to it, the file is first kept as `settings.broken-<date>-<time>.json` beside it, and the status line says so. The loop is kept in its own file, `loop.json`, in the same folder. tPiano didn't keep settings anywhere before, so there's nothing to move.

`latency` is the sound player's delay: tPiano records loop notes where you heard the loop, and with `--sync` lines its bars up with the other apps by what you hear, so it needs to know how late the player plays. Without it, tPiano uses the player's usual delay, which is close for most setups.

`release` sets how long every sound's notes take to die away once you let go of the key and the pedal, in place of each sound's own (0.15 seconds for the piano, 1.2 for the pad). The loop plays with it, and so do the WAV files `9` and `tpiano export` write. Leave it out for each sound's own.

#### Sample rate

`sampleRate` (or `--sample-rate`) sets how many samples a second tPiano mixes at: `44100` unless you set it, the rate tDrums, tBand, tBass, tSynth and tFx mix at, or `22050` or `48000`. Any other value is skipped and named on the status line, and `--sample-rate` typed wrong stops tPiano with `--sample-rate must be one of: 22050, 44100, 48000 (Hz)`.

Every note is made at that rate, the piano and the other sounds alike, so the top end is really there rather than stretched from a lower rate. At `22050` nothing above about 10 kHz can play, so tPiano sounds duller: the electric piano loses the bell of its tine above F5, the pad and organ lose their top harmonics, and a sample set recorded at 44.1 or 48 kHz is turned down to 22,050 Hz. The level, length and attack of each note are the same at every rate, and loops are saved in beats, not samples, so a loop plays the same whichever rate you play it back at.

What else it changes:

- **Delay:** a player that is fed a block at a time, as SoX is, holds one more block, which takes half as long at 44.1 kHz: about 46 ms in place of 93 ms.
- **tFx:** tFx mixes at 44.1 kHz, so at `44100` tPiano's send goes in as it is; at another rate it is converted first.
- **Making notes:** each note is made the first time it is needed, which takes about twice as long at 44.1 kHz (roughly 10 ms for a piano note). tPiano makes the keys you can reach ahead, while the player starts and again after `Z`/`X` or `V`, so playing isn't held up.
- **Memory:** each note is kept once made, at twice the size: up to about 90 MB for all 88 piano notes at 44.1 kHz, in place of 45 MB.
- **WAV files:** `9` and `tpiano export` write at the rate you play at, so a WAV at 44.1 kHz is twice the size.

`playerBuffer` doubles the player's buffer (and the delay it adds) at `2`, and so on up to `4`. ffplay has no buffer to set, so it stays as it is.

#### Moving the shared keys

The `keys` setting moves the shared actions (the loop, tempo, help and silence keys) to other keys. It maps an action to a key, or to a list of keys:

```json
{ "keys": { "record": "Ctrl+R", "playStop": ["Space", "p"], "help": "h" } }
```

The actions are `record`, `playStop`, `takeBackNote`, `takeBackLayer`, `bringBack`, `clear`, `tempoDown`, `tempoUp`, `tapTempo`, `click`, `quantize`, `snapLoop`, `exportMidi`, `sampleSets`, `help` and `silence`. A key is `Enter`, `Space`, `Esc`, `Tab`, `Backspace`, `Delete`, an arrow, or a letter, digit or symbol, with `Ctrl+`, `Alt+` or `Shift+` in front.

What can't be bound:

- `quit` and `suspend` stay on `Ctrl+C` and `Ctrl+Z`, and no other action can take them.
- Function keys, `Home`, `End` and `Insert` can't be told apart by the terminal library tPiano reads keys through, and `PgUp` and `PgDn` turn the help pages.
- A key another action already has, shared or tPiano's own (the notes, sharps, pedal, octave, mute, take, sound and roll keys, as your `layout` types them). The binding is skipped, named on the status line, and the action keeps its key. Where a key is a note on one layout and free on another (`Q` on AZERTY), it's refused only on the layout where it is a note.
- `tempoDown` and `tempoUp` can't go on a key that needs `Shift`, since `Shift` makes those keys step by 5. The binding is skipped, and the action keeps its key.

The footer, the help screen and the loop line name the keys you chose. `tpiano --help` lists the keys as you set them.

#### Measuring the latency

Start tPiano with `--calibrate` to measure the latency on your setup before the piano starts. tPiano clicks for four bars at 90 bpm, about eleven seconds: the first four clicks are to find the beat, then tap `Space` on each click you hear. tPiano works out the typical gap between a click and your tap, leaving out stray taps, and shows it. `Enter` saves it as `latency` in the settings file, keeping everything else there as it was, and starts the piano with it; `Esc` starts the piano without saving it. The clicks aren't sent to tFx.

![The latency check: tap Space on each click you hear, with a row of dots for the clicks and a count of taps](docs/screenshots/calibrate.svg)

If fewer than eight taps land near a click, or they're too uneven to trust, tPiano says so and saves nothing; press `R` to try again. `Enter` or `Esc` skips the check, `Ctrl+Z` suspends it (its clicks start again when you come back), and `Ctrl+C` quits without starting the piano. A `--latency` typed on the command line still wins over the saved one next time.

The check runs before the piano rather than from a key on it because every key on the piano is taken, `Space` included, and the sound player has to start again to use the new latency.

## Playing in a key

`--key "D celtic"` keeps what you play in one scale: a key next to it plays the nearest note in it, so whatever you play goes with the instrument beside you. Name a scale (`"Am"`, `"E dorian"`, `"G minor pentatonic"`, `"D kurd"`), an instrument (`"C harmonica"`, `"C harmonica 2nd"` for one played in 2nd position, `"D whistle"`, `"C kalimba"`), or the notes themselves, the main one first (`"D3 A3 C4 D4 E4 F4 G4"`). Keys outside it show a dot. The header shows the key.

In a jam, [tMusic](https://github.com/gfargo/tMusic) sets it for every app at once: `tmusic key "D celtic"`, also while the jam plays, and `tmusic key off`.

## Key releases and your terminal

Terminals have traditionally told programs only that a key was pressed, never that it was let go, so a terminal piano couldn't know when to stop a note. tPiano uses the [kitty keyboard protocol](https://sw.kovidgoyal.net/kitty/keyboard-protocol/), which Ink supports since version 6.7, to get separate press, repeat and release events.

These terminals report key releases:

- kitty, Ghostty, foot, Alacritty, Warp and Rio
- iTerm2 3.5 or newer
- WezTerm, with `enable_kitty_keyboard = true` in its config
- Windows Terminal 1.25 or newer
- The VS Code terminal, 1.109 or newer

In other terminals, such as macOS Terminal, GNOME Terminal and anything inside tmux for now, tPiano works out releases from your keyboard's auto-repeat. Notes still play, but they ring out a little past the moment you let go, a held note may sound a second time when auto-repeat starts, and `N` toggles the pedal instead of being held. tPiano says so once, the first time you play, and the `?` help says so too. A piano note you let go rings on, and the loop keeps it for as long as it rings, even if `Enter` closes the loop meanwhile.

## Sound

tPiano mixes every note itself and streams the result to one audio player that keeps running while you play, the same way tDrums and tBand do. A key press only adds a note to the mix, so you hear it within a few hundredths of a second, and letting go fades the note out over 0.15 seconds, like a damper settling on a string, instead of cutting it off with a click.

It uses the first of these it finds on your `PATH`:

- **Linux:** `pacat` (PulseAudio or PipeWire) or `aplay` (ALSA)
- **Anywhere:** `play` from [SoX](https://sourceforge.net/projects/sox/), or `ffplay` from FFmpeg

macOS and Windows don't come with one, so install SoX for the best sound: `brew install sox` or `winget install sox`.

Without any of them, tPiano falls back to starting a player for each note: `afplay` on macOS, `pw-play` or `paplay` on Linux, or PowerShell on Windows. Notes then start noticeably later, and they ring out after you let go, since stopping that player mid-note would click. The line under the keyboard says so and tells you what to install (for example `Install SoX (brew install sox) or FFmpeg to hear tPiano.` on macOS); with no player at all, the header says `sound: no player` and the same hint is shown.

To use another player, pass `--stream` (or set `TPIANO_STREAM`) with a command that plays signed 16-bit little-endian stereo audio from its standard input. `{rate}` and `{channels}` are filled in:

```bash
tpiano --stream "pacat --raw --rate={rate} --channels={channels}"
```

Or pass `--player` (or set `TPIANO_PLAYER`) with a command that plays a .wav file. Put `{file}` where the sound file goes, or leave it out and the file is added at the end:

```bash
tpiano --player "mpv --no-video --really-quiet {file}"
```

`{file}` also works inside an argument, as in `--input={file}`. Quote a word that holds spaces, the way you would in a shell: `--player "'/Applications/My Player/play' {file}"`. Backslashes are kept as they are, so Windows paths need no quoting unless they hold spaces.

The 88 notes in `assets/piano-sounds` are synthesized by `scripts/generate-notes.mjs`. Each one is built from slightly sharp harmonics, the way real piano strings are tuned, with a short hammer click at the start. Run `yarn generate-notes` to build them again. The files are kept at 22,050 Hz to keep the package small; tPiano makes the same notes afresh at the rate it plays at (see [Sample rate](#sample-rate)), and plays a file you put in a note's place as it is, converted to that rate.

### Other sounds

`V` moves the keys from the piano through twelve other sounds, listed below, and round to the piano again (a sample set you picked comes after the pad), and `Shift+V` goes the other way through the same list; `--sound` picks one to start with, and tPiano keeps your choice in the [settings file](#settings). The header names the sound after the octave and the pedal when it isn't the piano: `e-piano` for the electric piano in a narrow window, where the `tPiano` title also makes way for them, and then the player's name (but never `muted` or a missing player). Each is rendered a note at a time the first time you play it, as the piano's notes are. The electric piano, organ and pad are made after tBand's Glass Keys, Organ and Warm Pad. All of them are synthesized, none recorded:

- **Grand piano:** up to 60 overtones a note where the plain piano has 10, tuned as a stiff steel string's are, with up to three strings a note slightly out of tune with each other, a felt hammer and the knock of the soundboard. It is synthesized, not recorded, so it won't pass for a sampled Steinway. To play one of those, make a sample set of it in tSampler and pick it with `` ` ``.
- **Felt piano:** an upright with felt between the hammers and the strings. Dark and close, with more of the knock of the keys.
- **Honky-tonk:** a bar-room upright with hard hammers, its strings well out of tune with each other.
- **Electric piano:** a bell-like strike that mellows as it dies away on its own, like the piano, but a little longer in the bass.
- **Reed piano:** an electric piano with steel reeds. It barks when struck, then settles, through a slow tremolo.
- **Clavinet:** bright, thin and quick to fade, for short funky parts.
- **Harpsichord:** plucked, with a second string an octave up.
- **Vibraphone:** soft mallets on metal bars, with the motor on.
- **Music box:** small clear bells that nothing damps, so they ring on after you let go.
- **Organ:** drawbars from a sub octave up to two octaves above, with a short key click and a gentle tremolo. It sounds for as long as you hold the key or the pedal, and stops quickly when you let go.
- **Strings:** a section of five, brighter and quicker to start than the pad, each with its own vibrato. They hold while you play.
- **Pad:** detuned, softly filtered saws that swell in over half a second, hold while you play, and fade out over about a second.

Where your terminal doesn't report key releases, organ, strings and pad notes stop at the estimated release rather than ringing on. Each note in the loop keeps the sound you played it with, so you can record a pad, press `V` for the organ and record over it, and hear both. `9` saves the loop like `C` saves a take: each sound on its own channel with its General MIDI program (such as Electric Piano 1, Harpsichord or Pad 2), from channel 1 in the order you first played them, and the WAV file with each sound itself. A loop kept before notes kept their sound plays them with whichever sound you're playing, as it did then. The other sounds need a player that streams audio: with the file fallback, `V` says what to install and the keys stay on the piano. With no player, or with `--output none` and `--no-fx`, `V` says why there's no sound to change, and a sound kept from before isn't mentioned at each start: the status line names the player problem instead.

### Sample sets

Sounds you record and cut into slices in [tSampler](https://github.com/gfargo/tSampler) can be played on the keys. Press `` ` `` for the sets saved in tSoundKit's shared slices folder (`~/.config/tsoundkit/slices` on Linux; set `TSOUNDKIT_SLICES_DIR` to a full path to use another). Sets made to play as notes come first, then sets of hits, newest first, each with how many slices it has and the notes they sound at where tSampler found them. `↑` and `↓` choose, `Tab` switches between the two ways to play it, `Enter` plays it and `Esc` or `` ` `` closes the list. A set is read on a thread of its own: the status line says `Loading <set>…`, the keys and a loop that is playing carry on meanwhile, and picking another set (or pressing `Esc`) while one loads cancels the first. Moving to a set plays its first slice once, at its own note and for at most two seconds, turned up or down as the whole set is once it's loaded, so you hear a set before you load it, as loud as it will play. A set that can't be heard or loaded stays in the list and says why. A set plays in one of two ways:

- **Pitched** (the default): one sound on every key, higher or lower, the way a sampler plays it. Each slice that has a note covers the keys nearest it, so a set of a few notes spreads across the keyboard; a set without notes plays its first slice, taken to be middle C. Keys more than three octaves from a slice are silent.
- **Keys**: each slice on a key of its own, at its own pitch: slice 1 on middle C (the `A` key at the starting octave), slice 2 on the key above, and so on. The keys past the last slice are silent.

The header names the set, as in `hum (sampled)`, and `V` goes round to it after the pad. tPiano keeps the set and the way it plays in the [settings file](#settings), so it's there at the next start; `--slices hum` plays a set straight away and `--slice-mode keys` plays it a slice to a key. If a kept set has gone, tPiano says so and starts on the piano. A slice plays once, like a piano note: it dies away on its own and fades out quickly when you let go of its key and the pedal. Sets are turned up or down so the loudest slice plays about as loud as the piano. Notes you record on a set keep it in the loop, and the loop's WAV file (`9` or `tpiano export`) plays the set, as you hear it. If a set the loop was played on has gone when the loop opens, tPiano says so and plays its notes on the piano. A MIDI file can't hold the samples, so the loop's MIDI file and takes (`C`) played on a set have the piano's program in their place. Like the other sounds, sample sets need a player that streams audio.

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
yarn screenshots     # retake the readme's screenshots with tSoundKit's tsoundkit-shots, from scripts/scenes.mjs (needs tmux; ffmpeg for the GIFs)
```

Project layout:

```text
src/
├── bin.ts                     Starts the CLI, or says it needs a terminal
├── cli.tsx                    Command-line options, the sound and the screens
├── options.ts                 Options from the flags and the settings file
├── flags.ts                   Checks option values
├── app.tsx                    The app: input handling, state and layout
├── keys.ts                    The keys shared with tDrums and tBand, and the help
├── layout.ts                  Keeps the keys in their places on QWERTZ, AZERTY and Dvorak
├── theme.ts                   tSoundKit's dark and light colors
├── help.ts                    Lays the help out for the window, and turns its pages
├── tap-filter.ts              Tells taps from auto-repeat without key releases
├── midi.ts                    Saves the loop as a MIDI file
├── export.ts                  Renders the loop to a WAV file
├── export-command.ts          tpiano export
├── save.ts                    What 9 and C save
├── components/keyboard.tsx    Draws the piano
├── components/loop-line.tsx   Shows where the loop is
├── components/loop-lanes.tsx  Draws the loop's notes under the loop line
├── components/piano-roll.tsx  Draws the loop on a piano roll
├── roll-layout.ts             Puts the roll beside or below the keyboard
├── components/sample-picker.tsx  Picks a sample set to play (`)
├── looper.ts                  Records and plays back the loop
├── loop-file.ts               Reads and writes the loop kept between sessions
├── keep-loop.ts               Saves the loop as it changes and on quit
├── sync.ts                    Keeps the loop in time with other apps (--sync)
├── audio/
│   ├── output.ts              Finds a player; streams the mix, or plays files
│   ├── mixer.ts               Mixes notes and fades them out on release
│   ├── piano.ts               Synthesizes notes that ring out past the samples
│   ├── samples.ts             Loads the note samples on first use
│   ├── sounds.ts              The electric piano, organ and pad
│   ├── grand.ts               The grand, felt and honky-tonk pianos
│   ├── struck.ts              The reed piano, clavinet, harpsichord, vibraphone and music box
│   └── sample-sets.ts         Plays sample sets saved in tSampler
├── notes.ts                   Note names, MIDI numbers and the key map
├── chords.ts                  Names the chord the held notes make
└── test/                      Tests (AVA and ink-testing-library)
scripts/generate-notes.mjs     Note sample generator
scripts/scenes.mjs             The readme's screenshots, for tsoundkit-shots
assets/piano-sounds/           The 88 note samples
docs/screenshots/              Screenshots used in this readme
```

The parts tPiano shares with tDrums and tBand come from [tSoundKit](https://github.com/gfargo/tSoundKit): the metronome click, tap tempo, the MIDI file writer, the settings file, the key map, the keys read from the terminal, the check for a terminal at launch, the MIDI keyboards, the sound players, the beat grid of `--sync`, and the sample sets and the sampler that plays them.

## Releasing

Releases are made by [release-please](https://github.com/googleapis/release-please) from [Conventional Commits](https://www.conventionalcommits.org/) on `main`. It keeps a release pull request open that bumps the version and updates `changelog.md`. Merging that pull request tags the release and stages it on npm from GitHub Actions, with provenance. It goes live once a maintainer approves it under Staged Packages on npmjs.com.

## Contributing

Bug reports and pull requests are welcome. If a terminal reports key releases and isn't in the list above, open an issue with its name and version so it can be added.

## License

[MIT](./LICENSE)

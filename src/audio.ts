import { spawn, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'

export type Player = {
  /**
  Short name shown in the status bar.
  */
  name: string
  command: string
  args: (file: string) => string[]
}

const powershellPlayer: Player = {
  name: 'PowerShell',
  command: 'powershell',
  args: (file) => [
    '-NoProfile',
    '-NonInteractive',
    '-Command',
    `(New-Object Media.SoundPlayer '${file.replaceAll("'", "''")}').PlaySync()`,
  ],
}

const commonPlayers: Player[] = [
  {
    name: 'ffplay',
    command: 'ffplay',
    args: (file) => ['-nodisp', '-autoexit', '-loglevel', 'quiet', file],
  },
  { name: 'sox', command: 'play', args: (file) => ['-q', file] },
  {
    name: 'mpv',
    command: 'mpv',
    args: (file) => ['--no-video', '--really-quiet', file],
  },
]

/**
Players to try, fastest first, for each platform.
*/
export const candidatePlayers = (
  platform: NodeJS.Platform = process.platform
): Player[] => {
  if (platform === 'darwin') {
    return [
      { name: 'afplay', command: 'afplay', args: (file) => [file] },
      ...commonPlayers,
    ]
  }

  if (platform === 'win32') {
    return [...commonPlayers, powershellPlayer]
  }

  return [
    { name: 'pw-play', command: 'pw-play', args: (file) => [file] },
    { name: 'paplay', command: 'paplay', args: (file) => [file] },
    { name: 'aplay', command: 'aplay', args: (file) => ['-q', file] },
    ...commonPlayers,
  ]
}

/**
Whether a command can be found on PATH.
*/
export const isOnPath = (
  command: string,
  environment: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform
): boolean => {
  const directories = (environment['PATH'] ?? '')
    .split(path.delimiter)
    .filter(Boolean)
  const extensions =
    platform === 'win32'
      ? (environment['PATHEXT'] ?? '.EXE;.CMD;.BAT;.COM').split(';')
      : ['']
  return directories.some((directory) =>
    extensions.some((extension) => {
      try {
        fs.accessSync(
          path.join(directory, command + extension),
          fs.constants.X_OK
        )
        return true
      } catch {
        return false
      }
    })
  )
}

/**
 Parse a custom player command such as `"ffplay -nodisp -autoexit"`.
 The sound file is appended, unless the command contains `{file}`.
 */
export const parsePlayerCommand = (command: string): Player | undefined => {
  const parts = command.trim().split(/\s+/v).filter(Boolean)
  const [bin, ...rest] = parts
  if (bin === undefined) {
    return undefined
  }

  return {
    name: path.basename(bin),
    command: bin,
    args: (file) =>
      rest.includes('{file}')
        ? rest.map((part) => (part === '{file}' ? file : part))
        : [...rest, file],
  }
}

export const detectPlayer = (custom?: string): Player | undefined =>
  custom === undefined || custom.trim() === ''
    ? candidatePlayers().find((player) => isOnPath(player.command))
    : parsePlayerCommand(custom)

const noop = () => undefined

/**
 Plays one sound file per note by spawning a command-line player. Each note
 gets its own process, so chords mix in the OS and a note stops the moment
 its process is killed, like a damper coming down on a string.
 */
export class AudioEngine {
  private readonly voices = new Map<number, ChildProcess>()

  constructor(
    private readonly player: Player | undefined,
    private readonly onVoiceEnd: (id: number) => void = noop,
    private readonly onError: (message: string) => void = noop
  ) {}

  get playerName(): string | undefined {
    return this.player?.name
  }

  play(id: number, file: string): void {
    this.stop(id)
    if (!this.player) {
      return
    }

    let child: ChildProcess
    try {
      child = spawn(this.player.command, this.player.args(file), {
        stdio: 'ignore',
        windowsHide: true,
      })
    } catch (error) {
      this.onError(`Could not start ${this.player.name}: ${String(error)}`)
      return
    }

    this.voices.set(id, child)
    child.once('error', (error) => {
      this.onError(`Could not start ${this.player?.name}: ${error.message}`)
    })
    child.once('exit', () => {
      if (this.voices.get(id) !== child) {
        return
      }

      this.voices.delete(id)
      this.onVoiceEnd(id)
    })
  }

  stop(id: number): void {
    const child = this.voices.get(id)
    if (!child) {
      return
    }

    this.voices.delete(id)
    child.kill()
  }

  stopAll(): void {
    for (const id of this.voices.keys()) {
      this.stop(id)
    }
  }

  isPlaying(id: number): boolean {
    return this.voices.has(id)
  }
}

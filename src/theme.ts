/**
The colour themes: `dark`, the terminal colours tPiano has always used,
for a dark background, and `light`, for a white or pale one.
*/
export const THEMES = ['dark', 'light'] as const

export type Theme = (typeof THEMES)[number]

/**
The light theme's colour for each terminal colour the screens use. The
plain colours are dark enough to read on white; the bright ones are
mid-tones that read on white and under black text alike. tDrums and tBand
use the same ones.
*/
const LIGHT: Readonly<Record<string, string>> = {
  red: '#a40e26',
  green: '#116329',
  yellow: '#7d4e00',
  blue: '#0349b4',
  magenta: '#8250df',
  cyan: '#0a6b7c',
  gray: '#57606a',
  redBright: '#e03127',
  greenBright: '#28863a',
  yellowBright: '#a16c00',
  blueBright: '#3973dd',
  magentaBright: '#a14dda',
  cyanBright: '#168293',
  // White text, used to stand out on a dark screen, is black on a pale one.
  white: 'black',
  whiteBright: 'black',
}

/**
The light theme's backgrounds. Backgrounds are the keyboard's keys, which
draw their own white and black with their own text on them, so they look
the same on any screen; only a key out of reach turns from grey to pale.
*/
const LIGHT_BACKGROUND: Readonly<Record<string, string>> = {
  gray: '#d0d7de',
}

let current: Theme = 'dark'

/**
Draw with this theme from now on. The `theme` setting does this once, as
tPiano starts.
*/
export const setTheme = (theme: Theme): void => {
  current = theme
}

export const currentTheme = (): Theme => current

/**
A colour for text on the terminal's own background in the current theme.
NO_COLOR still drops every colour, as tSoundKit's Text does.
*/
export const ink = <C extends string | undefined>(color: C): C | string =>
  current === 'light' && color !== undefined ? (LIGHT[color] ?? color) : color

/**
A colour for a background in the current theme.
*/
export const paper = <C extends string | undefined>(color: C): C | string =>
  current === 'light' && color !== undefined
    ? (LIGHT_BACKGROUND[color] ?? color)
    : color

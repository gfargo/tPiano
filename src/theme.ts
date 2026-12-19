/*
The colour themes, from tSoundKit, so every app draws the same thing the
same way: `dark`, the terminal colours tPiano has always used, and `light`,
for a white or pale terminal. The `theme` setting picks one, or `auto` asks
the terminal for its background as tPiano starts.
*/
export {
  applyTheme,
  color,
  currentTheme,
  detectTheme,
  ink,
  paper,
  setTheme,
  THEME_SETTINGS,
  THEMES,
  type Theme,
  type ThemeSetting,
} from '@gfargo/tsoundkit/theme'

/**
Columns a line of text takes. The app's text is all one column a character.
*/
export const textWidth = (text: string): number => [...text].length

/**
The first of `choices`, longest first, whose text fits in `width` columns,
or the last one when none does. A line that loses its least useful parts as
the window narrows, rather than being cut off mid-word.
*/
export const firstFitting = <T>(
  choices: readonly [T, ...T[]],
  width: number,
  text: (choice: T) => string
): T =>
  choices.find((choice) => textWidth(text(choice)) <= width) ?? choices.at(-1)!

/**
What may follow a whole word, and is left off before an `…`.
*/
const WORD_ENDS: ReadonlySet<string> = new Set([' ', ',', '.', ':', ';', ')'])

/**
Text cut to `width` columns at the end of a word, with `…` where words were
left off. Text with no space in its last half, such as a long path, is cut
where the line ends, as Ink would cut it.
*/
export const cutAtWord = (text: string, width: number): string => {
  const characters = [...text]
  if (characters.length <= width) {
    return text
  }

  if (width < 1) {
    return ''
  }

  const kept = characters.slice(0, width - 1)
  // A word that ends right where the line does is kept whole.
  const space = WORD_ENDS.has(characters[width - 1]!)
    ? kept.length
    : kept.lastIndexOf(' ')
  const cut = space >= width / 2 ? kept.slice(0, space) : kept
  while (cut.length > 0 && WORD_ENDS.has(cut.at(-1)!)) {
    cut.pop()
  }

  return `${cut.join('')}…`
}

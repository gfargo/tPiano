/**
The keyboard layouts tPiano knows. tPiano's own keys sit in the same
places on each, so the notes, the pedal and the octave keys stay where they
are on the keyboard; only the letters printed on them change.
*/
export const LAYOUTS = ['qwerty', 'qwertz', 'azerty', 'dvorak'] as const

export type Layout = (typeof LAYOUTS)[number]

/**
 Computer keyboard layout, as semitone offsets from the C of the current
 octave, by the QWERTY key in each place. Same layout Ableton and most DAWs
 use: the home row plays the white keys and the row above it plays the black
 keys.
 */
export const KEY_OFFSETS: Readonly<Record<string, number>> = {
  a: 0,
  w: 1,
  s: 2,
  e: 3,
  d: 4,
  f: 5,
  t: 6,
  g: 7,
  y: 8,
  h: 9,
  u: 10,
  j: 11,
  k: 12,
  o: 13,
  l: 14,
  p: 15,
  ';': 16,
  "'": 17,
}

/**
The places of tPiano's own keys other than the notes, by the QWERTY key
there: octave down and up (Z X [ ]), the pedal (N), mute (M), a take (C),
the next sound (V) and the piano roll (R).
*/
export const OWN_PLACES = ['z', 'x', '[', ']', 'n', 'm', 'c', 'v', 'r'] as const

/**
Every place tPiano puts a key of its own, notes first.
*/
const PLACES: readonly string[] = [...Object.keys(KEY_OFFSETS), ...OWN_PLACES]

/**
What each layout types in the places of tPiano's keys where it differs from
QWERTY. QWERTZ swaps Y and Z and has Ö Ä where QWERTY has ; '. AZERTY swaps
A and Q, and Z and W, has M where QWERTY has ; and a comma where it has M,
and Ù where it has '. Dvorak moves nearly every letter.
*/
const TYPED: Readonly<Record<Layout, Readonly<Record<string, string>>>> = {
  qwerty: {},
  qwertz: { y: 'z', z: 'y', ';': 'ö', "'": 'ä' },
  azerty: { a: 'q', w: 'z', z: 'w', ';': 'm', "'": 'ù', m: ',' },
  dvorak: {
    w: ',',
    e: '.',
    r: 'p',
    t: 'y',
    y: 'f',
    u: 'g',
    o: 'r',
    p: 'l',
    s: 'o',
    d: 'e',
    f: 'u',
    g: 'i',
    h: 'd',
    j: 'h',
    k: 't',
    l: 'n',
    ';': 's',
    z: ';',
    x: 'q',
    c: 'j',
    v: 'k',
    n: 'b',
  },
}

/**
The places each layout leaves without a key of tPiano's, because what it
types there already does something else. QWERTZ has Ü + in the places of
[ ], and + is Shift+= to the shared tempo key; AZERTY has ^, which waits
for a letter, and $ there. Dvorak has / = in those places, the help and tempo keys, and -, the
tempo key, in the place of '. The octave pair goes together, and ↓ ↑ still
move the octave.
*/
const UNUSED: Readonly<Record<Layout, readonly string[]>> = {
  qwerty: [],
  qwertz: ['[', ']'],
  azerty: ['[', ']'],
  dvorak: ['[', ']', "'"],
}

/**
Keys that act only without Shift in a layout, where Shift on the same key
types one that means something else: on AZERTY Shift+, types ?, the help
key, so mute takes a plain comma only.
*/
const PLAIN_ONLY: Readonly<Record<Layout, readonly string[]>> = {
  qwerty: [],
  qwertz: [],
  azerty: ['m'],
  dvorak: [],
}

/**
The key each place types in a layout, for the places tPiano uses there.
*/
const keysFor = (layout: Layout): ReadonlyMap<string, string> =>
  new Map(
    PLACES.filter((place) => !UNUSED[layout].includes(place)).map((place) => [
      place,
      TYPED[layout][place] ?? place,
    ])
  )

const notesFor = (layout: Layout): Readonly<Record<string, number>> => {
  const typed = keysFor(layout)
  return Object.fromEntries(
    Object.entries(KEY_OFFSETS).flatMap(([place, offset]) => {
      const key = typed.get(place)
      return key === undefined ? [] : [[key, offset]]
    })
  )
}

let current: Layout = 'qwerty'
let keys = keysFor(current)
let places = new Map([...keys].map(([place, key]) => [key, place]))
let notes = notesFor(current)

/**
Play with this layout's keys from now on. The `layout` setting does this
once, as tPiano starts.
*/
export const setLayout = (layout: Layout): void => {
  current = layout
  keys = keysFor(layout)
  places = new Map([...keys].map(([place, key]) => [key, place]))
  notes = notesFor(layout)
}

export const currentLayout = (): Layout => current

/**
The key in a layout in the place a QWERTY key names, such as `y` for `z`
on QWERTZ, or nothing where tPiano leaves that place unused.
*/
export const keyAt = (
  place: string,
  layout: Layout = current
): string | undefined =>
  layout === current ? keys.get(place) : keysFor(layout).get(place)

/**
The place, by its QWERTY key, of a key typed in the current layout, if it
is one of tPiano's.
*/
export const placeOf = (key: string): string | undefined => places.get(key)

/**
Whether a place's key acts only without Shift in a layout.
*/
export const plainOnly = (place: string, layout: Layout = current): boolean =>
  PLAIN_ONLY[layout].includes(place)

/**
The note keys in the current layout, or another, as semitone offsets from
the C of the current octave, by the key typed.
*/
export const noteKeys = (
  layout: Layout = current
): Readonly<Record<string, number>> =>
  layout === current ? notes : notesFor(layout)

/**
A key as the help and the footer write it: in capitals, such as `Ö`.
*/
export const keyLabel = (
  place: string,
  layout: Layout = current
): string | undefined => keyAt(place, layout)?.toUpperCase()

/**
The keys of some places as the help writes them, split by spaces, leaving
out places the layout doesn't use.
*/
export const keyLabels = (
  placesToName: readonly string[],
  layout: Layout = current
): string =>
  placesToName
    .map((place) => keyLabel(place, layout))
    .filter((label) => label !== undefined)
    .join(' ')

/**
The note keys' offsets in the order a player is most likely to strike them
first: the home row from A to K (C to the next C), then the black keys
above it, then the keys past K at the edge.
*/
const LIKELY_FIRST = [
  0, 2, 4, 5, 7, 9, 11, 12, 1, 3, 6, 8, 10, 14, 13, 15, 16, 17,
]

/**
The notes the letter keys play from `c`, the C of the octave, likeliest to
be struck first first, for getting them ready in that order.
*/
export const notesInReach = (c: number, layout: Layout = current): number[] => {
  const offsets = new Set(Object.values(noteKeys(layout)))
  return LIKELY_FIRST.filter((offset) => offsets.has(offset)).map(
    (offset) => c + offset
  )
}

/**
The keys of a 61-key MIDI keyboard, C2 to C7, middle C's nearest first, for
getting them ready in that order.
*/
export const midiKeyboardNotes = (): number[] =>
  Array.from({ length: 61 }, (_, index) => 36 + index).toSorted(
    (a, b) => Math.abs(a - 60) - Math.abs(b - 60)
  )

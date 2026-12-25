/**
 * How a name is set when it is the largest thing on the screen.
 *
 * One typeface does all of it, by its width: "Heat" is set wide and "Everything
 * Everywhere All at Once" narrow, so a short name fills the frame and a long
 * one still fits, both at the same weight. Only the longest also get smaller.
 */
export type HeadlineShape = {
  /** font-stretch, in per cent. The typeface goes from 62 to 125. */
  stretch: number;
  /** Of the full headline size. */
  scale: number;
};

/** The longest name each step is for, then how it is set. */
const BY_LENGTH: readonly [number, HeadlineShape][] = [
  [7, { stretch: 125, scale: 1 }],
  [11, { stretch: 116, scale: 1 }],
  [16, { stretch: 104, scale: 1 }],
  [24, { stretch: 90, scale: 1 }],
  [36, { stretch: 76, scale: 0.88 }],
  [Infinity, { stretch: 64, scale: 0.7 }],
];

/** A single long word can't break, so it sets the width on a narrow screen. */
const BY_WORD: readonly [number, number][] = [
  [12, 125],
  [15, 86],
  [Infinity, 70],
];

function longestWord(text: string): number {
  return Math.max(0, ...text.split(/[\s-]+/).map((word) => word.length));
}

export function headlineShape(name: string): HeadlineShape {
  const text = name.trim();
  const longest = longestWord(text);
  const { stretch, scale } = BY_LENGTH.find(([max]) => text.length <= max)![1];
  const widest = BY_WORD.find(([max]) => longest <= max)![1];
  return { stretch: Math.min(stretch, widest), scale };
}

/** In small type a column holds about ten letters at the usual width. */
const IN_A_COLUMN: readonly [number, number][] = [
  [10, 100],
  [13, 84],
  [16, 70],
  [Infinity, 62],
];

/** font-stretch, in per cent, that keeps "Schwarzenegger" under its own portrait. */
export function columnStretch(name: string): number {
  const longest = longestWord(name);
  return IN_A_COLUMN.find(([max]) => longest <= max)![1];
}

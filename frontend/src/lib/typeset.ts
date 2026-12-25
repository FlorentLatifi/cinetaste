/**
 * The apostrophe of a printed page: "Howl’s Moving Castle". TMDB writes the
 * straight one of a typewriter, and at the size of a film's name it shows.
 */
export function typeset(words: string): string {
  return words.replaceAll("'", "\u2019");
}

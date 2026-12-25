/** A film someone loved, as far as a picture of it is needed. */
export type LovedFilm = { name: string; poster_path: string | null };

/** More than two side by side are slivers nobody recognises. */
const MAX_SHOWN = 2;

/**
 * Where each wording of a reason names the films it comes from.
 *
 * The sentences are the server's (backend app/recommendation/subtitles.py). A
 * reason reaches the app as words and nothing else, so the films are read out
 * of the sentence the person reads too: picture and words can't disagree.
 */
const CITED: readonly RegExp[] = [
  /^(?:Because you|You) (?:loved|liked) (.+)$/,
  /^If you liked how (.+) (?:was|were), try this/,
  /^If (.+) is your kind of /,
  /^In the same .+? (?:mood|vein) as (.+)$/,
  /^By .+?, who made (.+)$/,
  /^With .+?, from (.+)$/,
  /^[^,]+, like (.+)$/,
];

/** "In Korean, like other films you've liked": a reason, but no film to show. */
const NO_FILM = /^other films /;

/** The part of the first sentence that lists the films, mood words included. */
function citedPart(line: string): string | null {
  const sentence = line.split("\n")[0].trim();
  for (const pattern of CITED) {
    const part = pattern.exec(sentence)?.[1];
    if (part) return NO_FILM.test(part) ? null : part;
  }
  return null;
}

/** "dark and tense " in "dark and tense The Dark Knight": nothing in it is a name. */
const ONLY_MOOD = /^[^\p{Lu}\d]*$/u;

/** Where a whole name stands in the list, or -1: "Dark" is not in "The Dark Knight". */
function placeOf(name: string, part: string): number {
  for (let at = part.indexOf(name); at >= 0; at = part.indexOf(name, at + 1)) {
    const before = part.slice(0, at);
    const after = part.slice(at + name.length);
    const starts = ONLY_MOOD.test(before) || /(?:, | and )$/.test(before);
    if (starts && /^(?:$|\.$|, | and )/.test(after)) return at;
  }
  return -1;
}

/**
 * The loved films a reason names, in the order it names them.
 *
 * A film that isn't among the known ones still counts, by name alone: the
 * place kept for its poster then shows the name, instead of the whole page
 * moving when the posters arrive.
 */
export function citedFilms(line: string, loved: readonly LovedFilm[]): LovedFilm[] {
  const part = citedPart(line);
  if (!part) return [];

  let rest = part;
  const found: { at: number; film: LovedFilm }[] = [];
  // Longest first, and taken out once found: "Alien" is not also in "Aliens".
  for (const film of [...loved].sort((a, b) => b.name.length - a.name.length)) {
    const at = film.name ? placeOf(film.name, rest) : -1;
    if (at < 0) continue;
    found.push({ at, film });
    rest = rest.slice(0, at) + " ".repeat(film.name.length) + rest.slice(at + film.name.length);
  }
  if (found.length > 0) {
    return found
      .sort((a, b) => a.at - b.at)
      .slice(0, MAX_SHOWN)
      .map(({ film }) => film);
  }

  const name = part.replace(/^[^\p{Lu}\d]+/u, "").replace(/\.$/, "");
  return name ? [{ name, poster_path: null }] : [];
}

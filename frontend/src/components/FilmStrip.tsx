import type { CSSProperties } from "react";
import type { LovedFilm } from "../lib/citation";
import { Poster } from "./Poster";

type Props = {
  /** Latest first. As many as fit in one row are shown. */
  films: readonly LovedFilm[];
  /** They are being asked for: keep their place, so nothing below it moves. */
  loading?: boolean;
};

/** Empty frames while loading: about as many as someone has after their first six. */
const WAITING_FILMS = 5;

/**
 * Films someone loved, side by side in black and white, up to the cut.
 *
 * The latest stands next to the line: what comes after it is the next pick.
 * The films are named in words nearby, so this is all decoration to a screen
 * reader.
 */
export function FilmStrip({ films, loading = false }: Props) {
  const waiting = loading && films.length === 0;
  if (films.length === 0 && !waiting) return null;
  return (
    <div
      className="strip cinema"
      aria-hidden="true"
      style={{ "--films": films.length || WAITING_FILMS } as CSSProperties}
    >
      <div className="strip-films">
        {waiting &&
          Array.from({ length: WAITING_FILMS }, (_, i) => <span key={i} className="poster" />)}
        {films.map((film, i) => (
          // Two films can share a name, and the row never reorders.
          <Poster key={i} title={{ ...film, poster_url: null }} sizes="10rem" />
        ))}
      </div>
      <span className="cut-line" />
    </div>
  );
}

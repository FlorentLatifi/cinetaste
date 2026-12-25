import type { CSSProperties } from "react";
import type { LovedFilm } from "../lib/citation";
import { Poster } from "./Poster";

type Props = {
  /** Latest first. As many as fit in one row are shown. */
  films: readonly LovedFilm[];
};

/**
 * Films someone loved, side by side in black and white, up to the cut.
 *
 * The latest stands next to the line: what comes after it is the next pick.
 * The films are named in words nearby, so this is all decoration to a screen
 * reader.
 */
export function FilmStrip({ films }: Props) {
  if (films.length === 0) return null;
  return (
    <div
      className="strip cinema"
      aria-hidden="true"
      style={{ "--films": films.length } as CSSProperties}
    >
      <div className="strip-films">
        {films.map((film, i) => (
          // Two films can share a name, and the row never reorders.
          <Poster key={i} title={{ ...film, poster_url: null }} sizes="10rem" />
        ))}
      </div>
      <span className="cut-line" />
    </div>
  );
}

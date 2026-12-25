import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import type { Title } from "../api/titles";
import { yearOf } from "../lib/poster";
import { typeset } from "../lib/typeset";
import { Poster } from "./Poster";

type Props = {
  title: Title;
  /** Under the year: a rating given, a date, a button. */
  children?: ReactNode;
  headingLevel?: "h2" | "h3";
};

/** A film in a grid: poster, name, year. The whole of it opens the film. */
export function FilmTile({ title, children, headingLevel: Heading = "h2" }: Props) {
  const year = yearOf(title);
  return (
    <article className="film">
      <Link to={`/titles/${title.id}`} state={{ title }} className="film-link">
        <Poster title={title} sizes="(max-width: 48rem) 31vw, 200px" />
        <Heading className="film-name">{typeset(title.name)}</Heading>
      </Link>
      {(year || title.media_type === "tv") && (
        <p className="film-year">
          {year}
          {title.media_type === "tv" && (year ? ", series" : "Series")}
        </p>
      )}
      {children}
    </article>
  );
}

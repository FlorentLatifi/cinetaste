import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import type { Title } from "../api/titles";
import { posterSrc, posterSrcSet, yearOf } from "../lib/poster";

type PosterProps = {
  title: Pick<Title, "name" | "poster_path" | "poster_url">;
  sizes?: string;
  eager?: boolean;
};

/** A poster, or its name on a plain card when there is no picture. */
export function Poster({ title, sizes, eager = false }: PosterProps) {
  const [failed, setFailed] = useState(false);
  const src = posterSrc(title);
  const srcSet = posterSrcSet(title);
  return (
    <span className="poster">
      {src && !failed ? (
        <img
          src={src}
          srcSet={srcSet ?? undefined}
          sizes={srcSet ? sizes : undefined}
          // The name is written next to it.
          alt=""
          loading={eager ? "eager" : "lazy"}
          decoding="async"
          draggable={false}
          onError={() => setFailed(true)}
        />
      ) : (
        <span className="poster-fallback" aria-hidden="true" data-name={title.name} />
      )}
    </span>
  );
}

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
        <Poster title={title} sizes="(max-width: 640px) 31vw, 160px" />
        <Heading className="film-name">{title.name}</Heading>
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

import type { ReactNode } from "react";
import type { Title } from "../api/titles";
import { describeTitle } from "../lib/describe";

type Props = {
  title: Title;
  /** What follows the number: who gave it, and anything else worth knowing. */
  children?: ReactNode;
};

/**
 * "2014, drama and music, 1 h 47 min. Rated 8.4." TMDB can lack either
 * sentence, or both, and what is left still has to read as one.
 */
export function Facts({ title, children }: Props) {
  const facts = describeTitle(title);
  const rated = title.vote_average > 0;
  if (!facts && !rated) return null;
  return (
    <p className="stage-facts">
      {facts && `${facts}.`}
      {facts && rated && " "}
      {rated && (
        <>
          <span className="nowrap">Rated {title.vote_average.toFixed(1)}</span>
          {children}.
        </>
      )}
    </p>
  );
}

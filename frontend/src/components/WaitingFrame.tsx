import { useEffect, useState, type ReactNode } from "react";
import { FilmFrame } from "./FilmFrame";

const SLOW_AFTER_MS = 4_000;

type Props = {
  /** What is loading, for screen readers and the document outline. */
  title: string;
  children: ReactNode;
};

/**
 * A black frame that says what is going on, like the seconds before a film.
 * After a few seconds it explains itself: the API may still be waking up.
 */
export function WaitingFrame({ title, children }: Props) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), SLOW_AFTER_MS);
    return () => clearTimeout(timer);
  }, []);
  return (
    <div className="waiting" role="status">
      <h1 className="sr-only">{title}</h1>
      <FilmFrame>
        {slow ? "Waking the server. The first visit of the day can take half a minute." : children}
      </FilmFrame>
    </div>
  );
}

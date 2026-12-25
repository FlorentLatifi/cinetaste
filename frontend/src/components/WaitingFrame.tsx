import { useEffect, useState } from "react";
import type { LovedFilm } from "../lib/citation";
import { EmptyFrame } from "./EmptyFrame";

const SLOW_AFTER_MS = 4_000;

type Props = {
  /** What is loading, for screen readers and the document outline. */
  title: string;
  children: string;
  /** The films the picks come from: they already stand on the left of the cut. */
  loved?: readonly LovedFilm[];
};

/**
 * The place the first pick will take, before there is one.
 * After a few seconds it explains itself: the API may still be waking up.
 */
export function WaitingFrame({ title, children, loved }: Props) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), SLOW_AFTER_MS);
    return () => clearTimeout(timer);
  }, []);
  return (
    <div className="waiting cinema" role="status">
      <h1 className="sr-only">{title}</h1>
      <EmptyFrame
        waiting
        loved={loved}
        line={
          slow ? "Waking the server. The first visit of the day can take half a minute." : children
        }
      />
    </div>
  );
}

import type { CSSProperties, ReactNode } from "react";
import type { LovedFilm } from "../lib/citation";
import { Cut } from "./Cut";
import { Headline } from "./Headline";

type Props = {
  /** What CineTaste has to say, set across the edge of the frame like a name. */
  line: string;
  as?: "p" | "h1";
  /** Something is on its way: the yellow line keeps looking for it. */
  waiting?: boolean;
  /** The films the wait is about. */
  loved?: readonly LovedFilm[];
  /** What to do next, under the frame. */
  children?: ReactNode;
};

/** A frame with no film in it: while one is found, and where there is none. */
export function EmptyFrame({ line, as: Line = "p", waiting, loved = [], children }: Props) {
  return (
    <div className="bleed">
      <div
        className="stage empty-frame"
        style={{ "--films": Math.max(1, loved.length) } as CSSProperties}
      >
        <Cut loved={loved} waiting={waiting} priority />
        <Line className="stage-title is-voice">
          <Headline>{line}</Headline>
        </Line>
        {children && <div className="empty-frame-more">{children}</div>}
      </div>
    </div>
  );
}

import type { CSSProperties } from "react";
import { headlineShape } from "../lib/headlineShape";
import { typeset } from "../lib/typeset";

/** The largest words on a screen: a film's name, a page's name, the question. */
export function Headline({ children }: { children: string }) {
  const { stretch, scale } = headlineShape(children);
  return (
    <span
      className="headline"
      // Custom properties are not in React's style type.
      style={{ "--stretch": `${stretch}%`, "--scale": scale } as CSSProperties}
    >
      {typeset(children)}
    </span>
  );
}

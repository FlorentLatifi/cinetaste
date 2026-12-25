import { Fragment } from "react";
import { splitAtNames } from "../lib/names";
import { typeset } from "../lib/typeset";

const LONG_LINE = 72;

/**
 * Why a film was chosen, in CineTaste's own voice and colour.
 *
 * The API separates two sentences with a line break: the first says which film
 * it comes from, the second what the two share. A name moves to the next line
 * whole, so no line ends in "like Get" with "Out" on the one below.
 */
export function Reason({ children }: { children: string }) {
  return (
    <p className={children.length > LONG_LINE ? "frame-line is-long" : "frame-line"}>
      {children.split("\n").map((sentence, i) => (
        <Fragment key={sentence}>
          {i > 0 && " "}
          <span>
            {splitAtNames(typeset(sentence)).map((part, n) =>
              n % 2 === 0 ? (
                part
              ) : (
                <span key={n} className="held">
                  {part}
                </span>
              ),
            )}
          </span>
        </Fragment>
      ))}
    </p>
  );
}

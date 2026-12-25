import type { CSSProperties } from "react";
import type { TasteFeature } from "../../api/auth";
import { chartTaste, type TasteMark } from "./describeTaste";

/** Room for the words on a side whose bars are all short. */
const NARROWEST = 0.42;

type Props = { likes: readonly TasteFeature[]; dislikes: readonly TasteFeature[] };

/**
 * Someone's taste around one line: what draws them to a film on the right,
 * what puts them off on the left, each word underlined as far as it counts.
 *
 * The lengths are the real strengths the picks are made with. They have no
 * unit anyone would recognise, so the lines are compared, not read off a
 * scale, and the words are there in the same order for whoever can't see them.
 */
export function TasteChart({ likes, dislikes }: Props) {
  const bands = chartTaste(likes, dislikes);
  const longest = (side: "likes" | "dislikes") =>
    Math.max(0, ...bands.flatMap((band) => band[side].map((mark) => mark.share)));
  const against = longest("dislikes");
  return (
    <div
      className={against > 0 ? "taste-chart" : "taste-chart is-one-sided"}
      style={
        {
          "--against": against > 0 ? Math.max(NARROWEST, against) : 0,
          "--for": Math.max(NARROWEST, longest("likes")),
        } as CSSProperties
      }
    >
      <div className="taste-sides" aria-hidden="true">
        {against > 0 && <p>You usually don&rsquo;t like</p>}
        <p>You keep liking</p>
      </div>
      <dl>
        {bands.map((band) => (
          <div key={band.label} className="taste-band">
            <dt>{band.label}</dt>
            {against > 0 && (
              <Side className="taste-against" says="You usually don’t like" marks={band.dislikes} />
            )}
            <Side className="taste-for" says="You keep liking" marks={band.likes} />
          </div>
        ))}
      </dl>
    </div>
  );
}

function Side({ className, says, marks }: { className: string; says: string; marks: TasteMark[] }) {
  return (
    <dd className={className}>
      {marks.length > 0 && (
        <>
          <p className="sr-only">{says}</p>
          <ul>
            {marks.map((mark) => (
              <li key={mark.name} style={{ "--share": mark.share } as CSSProperties}>
                {mark.name}
              </li>
            ))}
          </ul>
        </>
      )}
    </dd>
  );
}

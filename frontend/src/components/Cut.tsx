import type { Title } from "../api/titles";
import type { LovedFilm } from "../lib/citation";
import { Poster } from "./Poster";
import { Still } from "./Still";

type Props = {
  /** The film to watch next, in colour. None yet while it is being found. */
  title?: Pick<Title, "backdrop_path" | "poster_path" | "poster_url"> | null;
  /** The films it comes from, in black and white. None: the still has the whole width. */
  loved?: readonly LovedFilm[];
  /** The first pictures on the page. */
  priority?: boolean;
  /** The film before or after the one in view. */
  soon?: boolean;
  /** The next film is still being looked for: the line runs across its frame. */
  waiting?: boolean;
};

/**
 * CineTaste's signature: a film you loved, the cut, the film that comes next.
 *
 * An editor joins two shots because something carries over from one to the
 * other. A recommendation is the same join, so it is drawn as one: what you
 * have seen in black and white, the new film in colour, and one yellow line
 * between them. The reason is written under the film it comes from.
 *
 * Everything in it is also said in words next to it, so it is all decoration
 * to a screen reader.
 */
export function Cut({
  title,
  loved = [],
  priority = false,
  soon = false,
  waiting = false,
}: Props) {
  // With neither film there is only the cut, between two empty frames.
  const empty = !title && loved.length === 0;
  return (
    <div className={waiting ? "cut is-waiting" : "cut"}>
      {(loved.length > 0 || empty) && (
        <>
          <div className="cut-was">
            {loved.map((film, i) => (
              <Poster
                // Two films can share a name, and the row never reorders.
                key={i}
                title={{ ...film, poster_url: null }}
                sizes="(min-width: 48rem) 24vw, 40vw"
                eager={priority || soon}
              />
            ))}
          </div>
          <span className="cut-line" />
        </>
      )}
      <div className="cut-now">
        {title && (
          // Wider than the frame on a phone: there its height sets the size.
          <Still
            title={title}
            sizes="(min-width: 60rem) 76vw, 108vw"
            priority={priority}
            soon={soon}
          />
        )}
      </div>
    </div>
  );
}

import { Fragment, useState, type ReactNode } from "react";
import type { Title } from "../api/titles";
import { hasStill, stillSrc, stillSrcSet } from "../lib/still";

type Props = {
  /** The film in the frame. Without one the frame is black, as before a film starts. */
  title?: Pick<Title, "name" | "backdrop_path" | "poster_path" | "poster_url"> | null;
  /** What the frame says, set as its subtitle. */
  children?: ReactNode;
  /** The element the subtitle is, when it is more than a line of text. */
  as?: "p" | "h1";
  sizes?: string;
  /** The first picture on the page: fetch it before the rest. */
  priority?: boolean;
  className?: string;
};

const LONG_LINE = 72;

/**
 * A still from a film with one line under it.
 *
 * This is how CineTaste speaks: the question on the front page, the reason
 * under a pick, what it is doing while you wait. The line sits in the black
 * bar below the picture, where a letterboxed film has its subtitles, so it is
 * readable under any still and is the first thing read after the picture.
 * Subtitle yellow belongs to this line and is used for nothing else.
 */
export function FilmFrame({
  title,
  children,
  as: Line = "p",
  sizes = "100vw",
  priority = false,
  className = "",
}: Props) {
  const [failed, setFailed] = useState(false);
  // Three lines on a phone: set a little smaller, they take the room of two,
  // and every frame in a row keeps the same height.
  const long = typeof children === "string" && children.length > LONG_LINE;
  const src = title ? stillSrc(title) : null;
  const srcSet = title ? stillSrcSet(title) : null;

  return (
    <div className={`frame ${className}`.trim()}>
      <div className="frame-picture">
        {src && !failed ? (
          <img
            src={src}
            srcSet={srcSet ?? undefined}
            sizes={srcSet ? sizes : undefined}
            // The picture adds nothing the title and the line don't say.
            alt=""
            className={title && hasStill(title) ? undefined : "frame-poster"}
            draggable={false}
            decoding="async"
            loading={priority ? "eager" : "lazy"}
            fetchPriority={priority ? "high" : undefined}
            onError={() => setFailed(true)}
          />
        ) : (
          title && (
            // Drawn by CSS from an attribute, so it is not read out twice.
            <span className="frame-title-card" aria-hidden="true" data-name={title.name} />
          )
        )}
      </div>
      {children != null && children !== "" && (
        <Line className={long ? "frame-line is-long" : "frame-line"}>
          <span>{typeof children === "string" ? <Sentences>{children}</Sentences> : children}</span>
        </Line>
      )}
    </div>
  );
}

/**
 * The API separates two sentences with a line break. Each stays whole when it
 * fits, so a line ends where a subtitle would and not inside a film's name.
 */
function Sentences({ children }: { children: string }) {
  return children.split("\n").map((sentence, i) => (
    <Fragment key={sentence}>
      {i > 0 && " "}
      <span>{sentence}</span>
    </Fragment>
  ));
}

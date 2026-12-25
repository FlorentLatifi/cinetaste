import { useState } from "react";
import type { Title } from "../api/titles";
import { posterSrc, posterSrcSet } from "../lib/poster";

type Props = {
  title: Pick<Title, "name" | "poster_path" | "poster_url">;
  sizes?: string;
  eager?: boolean;
};

/** A poster, or its name on a plain card when there is no picture. */
export function Poster({ title, sizes, eager = false }: Props) {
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
        // Drawn by CSS from an attribute, so it is not read out twice.
        <span className="poster-fallback" aria-hidden="true" data-name={title.name} />
      )}
    </span>
  );
}

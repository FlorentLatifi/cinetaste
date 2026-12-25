import { useState } from "react";
import type { Title } from "../api/titles";
import { hasStill, stillSrc, stillSrcSet } from "../lib/still";

type Props = {
  title: Pick<Title, "backdrop_path" | "poster_path" | "poster_url">;
  sizes?: string;
  /** The first picture on the page: fetch it before the rest. */
  priority?: boolean;
  /** Next in line: fetch it now, not when it comes into view. */
  soon?: boolean;
};

/**
 * A frame from a film, or nothing: the dark frame around it stays, and the
 * film's name is always written over it, so a missing picture leaves no gap.
 */
export function Still({ title, sizes = "100vw", priority = false, soon = false }: Props) {
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");
  const src = stillSrc(title);
  const srcSet = stillSrcSet(title);
  if (!src || state === "failed") return null;

  return (
    <img
      // One from the cache can be ready before the handler is.
      ref={(img) => {
        if (img?.complete && img.naturalWidth > 0) setState("ready");
      }}
      src={src}
      srcSet={srcSet ?? undefined}
      sizes={srcSet ? sizes : undefined}
      // The picture adds nothing the name and the reason don't say.
      alt=""
      className={hasStill(title) ? "still" : "still still-poster"}
      data-ready={state === "ready"}
      draggable={false}
      decoding="async"
      loading={priority || soon ? "eager" : "lazy"}
      fetchPriority={priority ? "high" : undefined}
      onLoad={() => setState("ready")}
      onError={() => setState("failed")}
    />
  );
}

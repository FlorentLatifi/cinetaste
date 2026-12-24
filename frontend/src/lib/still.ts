import type { Title } from "../api/titles";
import { heroPosterUrl } from "./poster";

type StillFields = Pick<Title, "backdrop_path" | "poster_path" | "poster_url">;

const IMAGES = "https://image.tmdb.org/t/p";
const WIDTHS = [300, 780, 1280] as const;

/** A frame from the film, else its poster to crop, else nothing. */
export function stillSrc(title: StillFields): string | null {
  const path = title.backdrop_path;
  if (path?.startsWith("/")) return `${IMAGES}/w780${path}`;
  if (path?.startsWith("http")) return path;
  return heroPosterUrl(title);
}

/** The same still at each width TMDb serves. Null when it can't be resized. */
export function stillSrcSet(title: StillFields): string | null {
  const path = title.backdrop_path;
  if (!path?.startsWith("/")) return null;
  return WIDTHS.map((w) => `${IMAGES}/w${w}${path} ${w}w`).join(", ");
}

/** Whether `stillSrc` is a real frame rather than a cropped poster. */
export function hasStill(title: Pick<Title, "backdrop_path">): boolean {
  return Boolean(title.backdrop_path);
}

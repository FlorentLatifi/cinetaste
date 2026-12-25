import type { Title } from "../api/titles";
import { yearOf } from "./poster";

const GENRE_WORDS: Record<string, string> = {
  "science fiction": "sci-fi",
  "sci-fi & fantasy": "sci-fi and fantasy",
  "action & adventure": "action and adventure",
  "war & politics": "war and politics",
  "tv movie": "",
};

function genreWords(title: Pick<Title, "genres">): string[] {
  return title.genres
    .map((g) => g.name.toLowerCase())
    .map((name) => GENRE_WORDS[name] ?? name)
    .filter(Boolean)
    .slice(0, 2);
}

/**
 * "2 h 11 min", "95 min"; empty when TMDb doesn't know. The spaces don't
 * break, so a line never ends in "2 h 11" with "min" alone on the next.
 */
export function runtimeText(minutes: number | null | undefined): string {
  if (!minutes || minutes < 1) return "";
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  const parts = [hours > 0 && `${hours} h`, rest > 0 && `${rest} min`];
  return parts.filter(Boolean).join(" ").replaceAll(" ", "\u00a0");
}

const LANGUAGES =
  typeof Intl !== "undefined" && "DisplayNames" in Intl
    ? new Intl.DisplayNames(["en"], { type: "language" })
    : null;

/** "Korean" for "ko". English is left out: it is what people assume. */
export function spokenLanguage(code: string | null | undefined): string {
  if (!code || code === "en" || !/^[a-z]{2,3}$/.test(code)) return "";
  // TMDb writes Cantonese as "cn", which is not a language code.
  if (code === "cn") return "Cantonese";
  const name = LANGUAGES?.of(code);
  return name && name !== code ? name : "";
}

/**
 * The line under a title: "2003, crime and drama, in Korean, 2 h 11 min".
 * A series says so, because "how long is it" means something else there.
 */
export function describeTitle(
  title: Pick<Title, "release_date" | "genres" | "runtime" | "media_type" | "original_language">,
): string {
  const language = spokenLanguage(title.original_language);
  return [
    yearOf(title),
    title.media_type === "tv" ? "series" : "",
    genreWords(title).join(" and "),
    language ? `in ${language}` : "",
    title.media_type === "tv" ? "" : runtimeText(title.runtime),
  ]
    .filter(Boolean)
    .join(", ");
}

const ENGLISH_LIST = new Intl.ListFormat("en", { style: "long", type: "conjunction" });

/** "Parasite, Whiplash and Get Out", shortened past three: "… and 2 more". */
export function filmList(names: readonly string[], max = 3): string {
  const shown = names.length > max ? names.slice(0, max - 1) : [...names];
  const hidden = names.length - shown.length;
  if (hidden > 0) shown.push(`${hidden} more`);
  // British style, no comma before "and": it reads as one short line.
  return ENGLISH_LIST.format(shown).replace(", and ", " and ");
}

const SERVICES: Record<string, string> = {
  "Amazon Prime Video": "Prime Video",
  "Amazon Video": "Prime Video",
  "Google Play Movies": "Google Play",
  "Disney Plus": "Disney+",
  "Apple TV Plus": "Apple TV+",
  "Paramount Plus": "Paramount+",
  "MGM Plus": "MGM+",
};

/** A service, or a plan of it, the way people say it: "Prime Video" for "Amazon Prime Video". */
export function serviceName(name: string): string {
  const listed = Object.keys(SERVICES).find((s) => name === s || name.startsWith(`${s} `));
  return listed ? SERVICES[listed] + name.slice(listed.length) : name;
}

/** "Netflix Standard with Ads" is Netflix for less, not another place to look. */
const CHEAPER_PLAN = /(?: Basic| Standard| Free)? with Ads$| Essential$/i;

/** "MUBI Amazon Channel": a service bought and opened inside another one. */
const ADD_ON = /\b(?:Amazon|Apple TV|Roku)\b.* channel$/i;

/**
 * Every service once, whichever of its plans has the film: next to "ITVX",
 * "ITVX Premium" is no second place to look, nor "MUBI Amazon Channel" next to
 * "MUBI". The other add-ons come last: far fewer people have them, and their
 * names are the long ones.
 */
export function distinctServices<T extends { name: string }>(options: readonly T[]): T[] {
  const named = options.map((option) => ({
    ...option,
    name: serviceName(option.name.trim().replace(CHEAPER_PLAN, "")),
  }));
  const isAddOn = ({ name }: T) => ADD_ON.test(name);
  const inOrder = [...named.filter((o) => !isAddOn(o)), ...named.filter(isAddOn)];
  return inOrder.filter(
    ({ name }, i) =>
      !inOrder.some((o, j) => (o.name === name ? j < i : name.startsWith(`${o.name} `))),
  );
}

/** The longest pair that still reads as one short line next to a film. */
const ROOM_FOR_TWO = 28;

/** "Netflix and MUBI", or "Prime Video and 1 more" when the second name is a long one. */
export function serviceList(names: readonly string[]): string {
  const list = filmList(names, 2);
  return names.length === 2 && list.length > ROOM_FOR_TWO ? `${names[0]} and 1 more` : list;
}

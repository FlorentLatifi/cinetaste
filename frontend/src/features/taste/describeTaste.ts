/**
 * The taste profile in words a person would use about films.
 *
 * The API sends the strongest signals as keys ("person:director:bong joon ho",
 * "runtime:long", "lang:ko"). Shown one by one as labels they read like a
 * database; grouped, they read like someone describing what you like.
 */
import type { TasteFeature } from "../../api/auth";
import { filmList, spokenLanguage } from "../../lib/describe";

export type TasteRow = { label: string; values: string[] };

type Group = { prefix: string; label: string; value: (raw: string, feature: TasteFeature) => string };

const PLACES =
  typeof Intl !== "undefined" && "DisplayNames" in Intl
    ? new Intl.DisplayNames(["en"], { type: "region" })
    : null;

const LENGTHS: Record<string, string> = {
  short: "under an hour and a half",
  medium: "around two hours",
  long: "over two hours",
  epic: "two and a half hours and up",
};

function country(code: string): string {
  if (!/^[a-z]{2}$/i.test(code)) return code;
  return PLACES?.of(code.toUpperCase()) ?? code.toUpperCase();
}

/** The API writes "Director: Bong Joon Ho"; the group already says "Directors". */
function afterColon(_raw: string, feature: TasteFeature): string {
  const at = feature.label.indexOf(": ");
  return at > 0 ? feature.label.slice(at + 2) : feature.label;
}

const lower = (raw: string) => raw.replace(/_/g, " ").toLowerCase();

/** In the order a person would say them: what kind, who, how it feels, the rest. */
const GROUPS: readonly Group[] = [
  { prefix: "genre:", label: "Genres", value: lower },
  { prefix: "person:director:", label: "Directors", value: afterColon },
  { prefix: "person:cast:", label: "Actors", value: afterColon },
  { prefix: "person:writer:", label: "Writers", value: afterColon },
  { prefix: "tone:", label: "Moods", value: lower },
  { prefix: "kw:", label: "Themes", value: afterColon },
  { prefix: "lang:", label: "Languages", value: (raw) => spokenLanguage(raw) || "English" },
  { prefix: "country:", label: "Countries", value: country },
  { prefix: "decade:", label: "Decades", value: (raw) => (raw.endsWith("s") ? raw : `${raw}s`) },
  { prefix: "runtime:", label: "Length", value: (raw) => LENGTHS[raw] ?? raw },
  { prefix: "media:", label: "Format", value: (raw) => (raw === "tv" ? "series" : "films") },
];

/** One row per kind of signal, strongest first inside each. Unknown keys are left out. */
export function describeTaste(features: readonly TasteFeature[]): TasteRow[] {
  return GROUPS.map(({ prefix, label, value }) => ({
    label,
    values: [
      ...new Set(
        features
          .filter((f) => f.key.startsWith(prefix))
          .map((f) => value(f.key.slice(prefix.length), f))
          .filter(Boolean),
      ),
    ],
  })).filter((row) => row.values.length > 0);
}

type Described = {
  likes: readonly TasteRow[];
  dislikes: readonly TasteRow[];
  films: readonly { name: string; year?: number | null }[];
};

/** The same words as plain text, to paste into a chat with a friend. */
export function tasteAsText({ likes, dislikes, films }: Described): string {
  const lines = (rows: readonly TasteRow[]) =>
    rows.map((row) => `${row.label}: ${filmList(row.values, 6)}`).join("\n");
  const names = films.map((film) => (film.year ? `${film.name} (${film.year})` : film.name));
  return [
    likes.length > 0 && `I keep liking\n${lines(likes)}`,
    dislikes.length > 0 && `I usually don't like\n${lines(dislikes)}`,
    names.length > 0 && `Films I like most\n${names.join("\n")}`,
  ]
    .filter(Boolean)
    .join("\n\n");
}

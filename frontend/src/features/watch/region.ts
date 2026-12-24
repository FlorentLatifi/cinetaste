/**
 * Which country to show "where to watch" for.
 *
 * The page used to start on the United States for everyone and offered eleven
 * countries, so most people saw services they cannot subscribe to. This makes
 * a careful guess from the browser alone (no location request, no lookup by
 * address), says nothing when it isn't sure, and remembers a choice.
 */

const STORAGE_KEY = "ct_watch_region";

/** Countries JustWatch covers, which is where TMDb's data comes from. */
export const WATCH_REGIONS: readonly string[] = (
  "AD AE AG AL AO AR AT AU AZ BA BB BE BF BG BH BM BO BR BS BY BZ CA CD CH CI CL CM CO CR CU CV CY " +
  "CZ DE DK DO DZ EC EE EG ES FI FJ FR GB GF GG GH GI GP GQ GR GT GY HK HN HR HU ID IE IL IN IQ IS " +
  "IT JM JO JP KE KR KW LB LC LI LT LU LV LY MA MC MD ME MG MK ML MT MU MW MX MY MZ NE NG NI NL NO " +
  "NZ OM PA PE PF PG PH PK PL PS PT PY QA RO RS RU SA SC SE SG SI SK SM SN SV TC TD TH TN TR TT TW " +
  "TZ UA UG US UY VA VE XK YE ZA ZM ZW"
).split(" ");

/**
 * Countries where the source lists almost nothing, so an empty answer means
 * "we don't know", not "on no service". A service that is listed still counts.
 *
 * Measured on 2026-12-24 with 40 well-known films: each of these had a service
 * for 5 or fewer (Kosovo and Guadeloupe for none). The next country, Chad, had
 * 8, and Albania 23. The numbers are in docs/DECISIONS.md.
 */
const THINLY_COVERED: ReadonlySet<string> = new Set([
  "AZ",
  "BF",
  "CD",
  "CU",
  "GP",
  "MW",
  "PG",
  "XK",
]);

/** Whether "no service listed" says nothing about the film in this country. */
export function isThinlyCovered(region: string): boolean {
  return THINLY_COVERED.has(region);
}

/**
 * Countries that keep each time zone, most likely first.
 *
 * Phones report the exact zone. Windows reports one city for a whole group
 * (a laptop in Prishtina says Budapest), so those list the group, and the
 * browser's languages decide between them.
 */
const ZONE_COUNTRIES: Record<string, readonly string[]> = {
  "Europe/Tirane": ["AL"],
  "Europe/Belgrade": ["RS", "XK"],
  "Europe/Skopje": ["MK"],
  "Europe/Podgorica": ["ME"],
  "Europe/Sarajevo": ["BA"],
  "Europe/Zagreb": ["HR"],
  "Europe/Ljubljana": ["SI"],
  "Europe/Budapest": ["HU", "XK", "AL", "RS", "ME", "CZ", "SK", "SI"],
  "Europe/Warsaw": ["PL", "MK", "BA", "HR"],
  "Europe/Prague": ["CZ"],
  "Europe/Bratislava": ["SK"],
  "Europe/Berlin": ["DE", "CH", "AT", "IT", "SE", "NL", "NO"],
  "Europe/Zurich": ["CH"],
  "Europe/Vienna": ["AT"],
  "Europe/Rome": ["IT"],
  "Europe/Amsterdam": ["NL"],
  "Europe/Stockholm": ["SE"],
  "Europe/Oslo": ["NO"],
  "Europe/Paris": ["FR", "BE", "ES", "DK"],
  "Europe/Brussels": ["BE"],
  "Europe/Madrid": ["ES"],
  "Europe/Copenhagen": ["DK"],
  "Europe/London": ["GB", "IE", "PT"],
  "Europe/Dublin": ["IE"],
  "Europe/Lisbon": ["PT"],
  "Europe/Athens": ["GR"],
  "Europe/Bucharest": ["RO", "GR"],
  "Europe/Sofia": ["BG"],
  "Europe/Istanbul": ["TR"],
  "Europe/Helsinki": ["FI"],
  "Europe/Kiev": ["UA", "FI", "BG", "EE", "LV", "LT"],
  "Europe/Kyiv": ["UA"],
  "Asia/Tokyo": ["JP"],
  "Asia/Seoul": ["KR"],
  "Asia/Kolkata": ["IN"],
  "Asia/Calcutta": ["IN"],
  "Australia/Sydney": ["AU"],
  "Australia/Melbourne": ["AU"],
  "America/Sao_Paulo": ["BR"],
  "America/Mexico_City": ["MX"],
  "America/Toronto": ["CA"],
  "America/Vancouver": ["CA"],
  "America/New_York": ["US", "CA"],
  "America/Chicago": ["US", "CA"],
  "America/Denver": ["US", "CA"],
  "America/Los_Angeles": ["US", "CA"],
};

/** Where a language is mostly spoken, to choose inside a time zone. */
const LANGUAGE_COUNTRIES: Record<string, readonly string[]> = {
  sq: ["XK", "AL", "MK"],
  sr: ["RS", "ME"],
  mk: ["MK"],
  bs: ["BA"],
  hr: ["HR"],
  sl: ["SI"],
  hu: ["HU"],
  cs: ["CZ"],
  sk: ["SK"],
  pl: ["PL"],
  de: ["DE", "AT", "CH"],
  it: ["IT"],
  sv: ["SE"],
  nl: ["NL", "BE"],
  no: ["NO"],
  nb: ["NO"],
  fr: ["FR", "BE"],
  es: ["ES"],
  da: ["DK"],
  pt: ["PT"],
  ro: ["RO"],
  el: ["GR"],
  uk: ["UA"],
  fi: ["FI"],
  bg: ["BG"],
  en: ["US", "GB"],
};

export type BrowserHints = { timeZone?: string; languages?: readonly string[] };

export function isRegion(value: unknown): value is string {
  return typeof value === "string" && WATCH_REGIONS.includes(value);
}

/** Countries this browser could be in, most likely first. Empty when unknown. */
export function likelyRegions({ timeZone, languages = [] }: BrowserHints): string[] {
  const zone = ZONE_COUNTRIES[timeZone ?? ""] ?? [];
  if (zone.length < 2) return [...zone];
  const spoken: string[] = [];
  for (const tag of languages) {
    const [language, ...rest] = tag.split("-");
    const country = rest.find((part) => /^[A-Za-z]{2}$/.test(part))?.toUpperCase();
    if (country) spoken.push(country);
    spoken.push(...(LANGUAGE_COUNTRIES[language.toLowerCase()] ?? []));
  }
  const first = spoken.filter((c) => zone.includes(c));
  return [...new Set([...first, ...zone])];
}

/** The country, when the browser leaves no real doubt; otherwise null. */
export function guessRegion(hints: BrowserHints): string | null {
  const zone = ZONE_COUNTRIES[hints.timeZone ?? ""] ?? [];
  if (zone.length === 1) return zone[0];
  if (zone.length === 0) return null;
  // Several countries share the zone: only the person's own language settles it.
  for (const tag of hints.languages ?? []) {
    const language = tag.split("-")[0].toLowerCase();
    const country = tag.split("-").find((p, i) => i > 0 && /^[A-Za-z]{2}$/.test(p))?.toUpperCase();
    if (country && zone.includes(country)) return country;
    const spoken = (LANGUAGE_COUNTRIES[language] ?? []).find((c) => zone.includes(c));
    if (spoken) return spoken;
  }
  return null;
}

export function browserHints(): BrowserHints {
  try {
    return {
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      languages: navigator.languages,
    };
  } catch {
    return {};
  }
}

export function loadRegion(): string | null {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    if (isRegion(stored)) return stored;
  } catch {
    // Storage blocked: guess again next time.
  }
  return guessRegion(browserHints());
}

export function saveRegion(region: string): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, region);
  } catch {
    // Still applies to this page.
  }
}

let names: Intl.DisplayNames | null | undefined;

/** "Kosovo" for "XK". */
export function regionName(region: string): string {
  if (names === undefined) {
    try {
      names = new Intl.DisplayNames(["en"], { type: "region" });
    } catch {
      names = null;
    }
  }
  return names?.of(region) ?? region;
}

export type RegionOption = { code: string; name: string };

/** Every country by name, with the ones this browser suggests on top. */
export function regionOptions(hints: BrowserHints): { likely: RegionOption[]; all: RegionOption[] } {
  const option = (code: string): RegionOption => ({ code, name: regionName(code) });
  return {
    likely: likelyRegions(hints).slice(0, 4).map(option),
    all: WATCH_REGIONS.map(option).sort((a, b) => a.name.localeCompare(b.name, "en")),
  };
}

/**
 * The page behind a film's link, with that film's own preview card.
 *
 * A chat reads a link's tags without running JavaScript, so the app can't write
 * them. Everything else about the page is the app itself: this is the built
 * index.html with a few tags changed.
 *
 * It takes the address and nothing else of the request. A direct call to
 * /api/title carries the API's secret in its headers (the `routes` rule in
 * vercel.json), so they stay out of reach here.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** The only form TMDb uses. It ends up in an address other servers open. */
const IMAGE_PATH = /^\/[\w-]+\.(?:jpg|png)$/;

/** A chat gives up after a few seconds. The page must be there before that. */
const API_TIMEOUT_MS = 2_500;
const DESCRIPTION_LETTERS = 200;

const CACHE = {
  found: "public, max-age=0, s-maxage=3600, stale-while-revalidate=86400",
  missing: "public, max-age=0, s-maxage=60",
  // Short: the API was asleep or busy, and the next person should get the film.
  unknown: "public, max-age=0, s-maxage=30",
} as const;

type Film = {
  name: string;
  media_type?: unknown;
  overview?: unknown;
  release_date?: unknown;
  backdrop_path?: unknown;
};

type Site = {
  /** The built index.html. */
  html: string;
  /** The live site's host, through which the API is asked. */
  host: string | undefined;
  fetch: typeof fetch;
};

export async function titlePage(address: string, site: Site): Promise<Response> {
  const ids = new URL(address, "https://localhost").searchParams.getAll("id");
  const id = ids.length === 1 && UUID.test(ids[0]) ? ids[0].toLowerCase() : null;
  if (!id) return page(site.html, 404, CACHE.missing);

  const film = await findFilm(id, site);
  if (film === "missing") return page(site.html, 404, CACHE.missing);
  if (film === "unknown") return page(site.html, 200, CACHE.unknown);
  return page(withCard(site.html, film), 200, CACHE.found);
}

function page(html: string, status: number, cacheControl: string): Response {
  return new Response(html, {
    status,
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": cacheControl },
  });
}

/** "missing": there is no such film. "unknown": nobody could say in time. */
async function findFilm(id: string, { host, fetch }: Site): Promise<Film | "missing" | "unknown"> {
  if (!host) return "unknown";
  try {
    const response = await fetch(`https://${host}/api/v1/guest/titles/${id}`, {
      signal: AbortSignal.timeout(API_TIMEOUT_MS),
    });
    if (response.status === 404) return "missing";
    if (!response.ok) return "unknown";
    const film = (await response.json()) as Partial<Film> | null;
    return typeof film?.name === "string" && film.name ? (film as Film) : "unknown";
  } catch {
    return "unknown";
  }
}

export function withCard(html: string, film: Film): string {
  const year = typeof film.release_date === "string" ? film.release_date.slice(0, 4) : "";
  const name = year ? `${film.name} (${year})` : film.name;
  const story = typeof film.overview === "string" ? shorten(film.overview) : "";
  const image =
    typeof film.backdrop_path === "string" && IMAGE_PATH.test(film.backdrop_path)
      ? `https://image.tmdb.org/t/p/w1280${film.backdrop_path}`
      : null;

  const tags: Record<string, string> = {
    "og:type": film.media_type === "tv" ? "video.tv_show" : "video.movie",
    "og:title": name,
    // Without a story or a still, the site's own stay.
    ...(story && { description: story, "og:description": story }),
    ...(image && {
      "og:image": image,
      "og:image:width": "1280",
      "og:image:height": "720",
      "og:image:alt": `A still from ${film.name}.`,
      "twitter:image": image,
    }),
  };

  let result = html.replace(
    /<title>[^<]*<\/title>/,
    // A function, here and below: in a plain replacement "$&" has a meaning.
    () => `<title>${escapeHtml(`${name} | CineTaste`)}</title>`,
  );
  for (const [key, content] of Object.entries(tags)) {
    result = result.replace(
      new RegExp(`(<meta\\s+(?:name|property)="${key}"\\s+content=)"[^"]*"`),
      (_, start: string) => `${start}"${escapeHtml(content)}"`,
    );
  }
  return result;
}

/** The first sentences that fit, never half a word. */
function shorten(text: string): string {
  const line = text.replace(/\s+/g, " ").trim();
  if (line.length <= DESCRIPTION_LETTERS) return line;
  const cut = line.slice(0, DESCRIPTION_LETTERS);
  return `${cut.slice(0, cut.lastIndexOf(" ")).replace(/[\s,.;:]+$/, "")}…`;
}

const ENTITIES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (letter) => ENTITIES[letter]);
}

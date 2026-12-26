/**
 * The list of pages a search engine should know: the front page and every film
 * with a story of its own. It takes nothing from the request (see _titlePage.ts
 * for why that matters).
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Longer than a film's card gets: a crawler waits, and a sleeping API needs about 30 s. */
const API_TIMEOUT_MS = 50_000;

type Site = {
  /** The live site's host, through which the API is asked. */
  host: string | undefined;
  fetch: typeof fetch;
};

export async function sitemap({ host, fetch }: Site): Promise<Response> {
  const ids = host ? await filmIds(host, fetch) : null;
  if (!host || !ids) {
    // Never a shorter list: it would say the films are gone. This says "come back".
    return new Response("The list of films isn't available right now.\n", {
      status: 503,
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "no-store",
        "Retry-After": "600",
      },
    });
  }
  const addresses = ["/", ...ids.map((id) => `/titles/${id}`)];
  // No lastmod: a row's date changes with every refetch from TMDb, and a search
  // engine stops believing dates that move while the page stays the same.
  const xml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...addresses.map((path) => `<url><loc>https://${host}${path}</loc></url>`),
    "</urlset>",
    "",
  ].join("\n");
  return new Response(xml, {
    headers: {
      "Content-Type": "application/xml; charset=utf-8",
      "Cache-Control": "public, max-age=0, s-maxage=86400, stale-while-revalidate=604800",
    },
  });
}

/** null: nobody could say, or the answer is no list of films. */
async function filmIds(host: string, ask: typeof fetch): Promise<string[] | null> {
  try {
    const response = await ask(`https://${host}/api/v1/guest/titles`, {
      signal: AbortSignal.timeout(API_TIMEOUT_MS),
    });
    if (!response.ok) return null;
    const { ids } = (await response.json()) as { ids?: unknown };
    const valid = Array.isArray(ids) && ids.length > 0 && ids.every(isFilmId);
    return valid ? ids : null;
  } catch {
    return null;
  }
}

function isFilmId(id: unknown): id is string {
  return typeof id === "string" && UUID.test(id);
}

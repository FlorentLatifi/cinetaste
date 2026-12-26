import { describe, expect, it, vi } from "vitest";
import { titlePage, withCard } from "../api/_titlePage.ts";
import indexHtml from "../index.html?raw";
import robots from "../public/robots.txt?raw";
import vercelJson from "../vercel.json?raw";

/**
 * What a chat reads when someone sends a film's link: the app's own page, with
 * that film's name, story and still in its tags (api/title.ts).
 */

const ID = "0b9f3c52-6d1e-4a4e-9f0a-1c2d3e4f5a6b";
const HOST = "cinetaste.test";
const ADDRESS = `https://preview.test/api/title?id=${ID}`;

const film = {
  id: ID,
  name: "Whiplash",
  media_type: "movie",
  overview: "A young drummer meets a teacher who stops at nothing.",
  release_date: "2014-10-10",
  backdrop_path: "/fRGxZuo7jJUWQsVg9PREb98Aclp.jpg",
};

const unescape = (text: string) =>
  text
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&#39;", "'")
    .replaceAll("&amp;", "&");

/** A tag as a chat reads it. */
function tag(html: string, key: string): string | undefined {
  const found = html.match(new RegExp(`<meta\\s+(?:name|property)="${key}"\\s+content="([^"]*)"`));
  return found ? unescape(found[1]) : undefined;
}

function open(answer: typeof fetch, address = ADDRESS, host: string | undefined = HOST) {
  return titlePage(address, { html: indexHtml, host, fetch: answer });
}

const answers = (body: unknown, status = 200) =>
  vi.fn<typeof fetch>(async () => Response.json(body, { status }));

describe("a film's link in a chat", () => {
  it("shows the film's name, story and still", async () => {
    const response = await open(answers(film));
    const html = await response.text();

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(html).toContain("<title>Whiplash (2014) | CineTaste</title>");
    expect(tag(html, "og:title")).toBe("Whiplash (2014)");
    expect(tag(html, "og:type")).toBe("video.movie");
    expect(tag(html, "description")).toBe(film.overview);
    expect(tag(html, "og:description")).toBe(film.overview);
    const still = `https://image.tmdb.org/t/p/w1280${film.backdrop_path}`;
    expect(tag(html, "og:image")).toBe(still);
    expect(tag(html, "twitter:image")).toBe(still);
    expect(tag(html, "og:image:width")).toBe("1280");
    expect(tag(html, "og:image:height")).toBe("720");
    expect(tag(html, "og:image:alt")).toBe("A still from Whiplash.");
  });

  it("changes nothing but the tags: the body and its script stay to the letter", async () => {
    const html = await (await open(answers(film))).text();
    const body = (page: string) => page.slice(page.indexOf("<body>"));
    expect(body(html)).toBe(body(indexHtml));
    expect(html.match(/<meta/g)).toHaveLength(indexHtml.match(/<meta/g)!.length);
  });

  it("keeps the site's picture and words for a film that has none", () => {
    const html = withCard(indexHtml, { ...film, backdrop_path: null, overview: "  ", release_date: null });
    expect(tag(html, "og:title")).toBe("Whiplash");
    for (const key of ["og:image", "og:image:width", "og:image:alt", "og:description"]) {
      expect(tag(html, key)).toBe(tag(indexHtml, key));
    }
  });

  it("calls a series a series", () => {
    expect(tag(withCard(indexHtml, { ...film, media_type: "tv" }), "og:type")).toBe("video.tv_show");
  });

  it("cuts a long story between two words", () => {
    const story = tag(withCard(indexHtml, { ...film, overview: "drummer ".repeat(60) }), "og:description")!;
    expect(story.length).toBeLessThanOrEqual(201);
    expect(story).toMatch(/drummer…$/);
  });

  it.each([
    'He said "run" & <b>ran</b>',
    `"><script>alert(1)</script>`,
    "</title><script>alert(1)</script>",
    "Ocean's $& $1 $` $' $$",
  ])("writes %s as words, never as code", (words) => {
    const html = withCard(indexHtml, { ...film, name: words, overview: words, release_date: null });
    for (const key of ["og:title", "og:description", "description"]) expect(tag(html, key)).toBe(words);
    expect(unescape(html.match(/<title>([^<]*)<\/title>/)![1])).toBe(`${words} | CineTaste`);
    expect(html.match(/<script/g)).toHaveLength(indexHtml.match(/<script/g)!.length);
  });

  it.each(["//evil.test/a.jpg", "/../a.jpg", "https://evil.test/a.jpg", '/a.jpg" x="', 7])(
    "takes no picture from %s",
    (path) => {
      const html = withCard(indexHtml, { ...film, backdrop_path: path });
      expect(tag(html, "og:image")).toBe(tag(indexHtml, "og:image"));
    },
  );
});

describe("a link that leads to no film", () => {
  it.each(["", "?id=", "?id=603", `?id=${ID}x`, `?id=../${ID}`, `?id=${ID}&id=${ID}`])(
    "answers 404 to %s without asking the API",
    async (query) => {
      const api = answers(film);
      const response = await open(api, `https://preview.test/api/title${query}`);
      expect(response.status).toBe(404);
      expect(await response.text()).toBe(indexHtml);
      expect(api).not.toHaveBeenCalled();
    },
  );

  it("answers 404 with the app's page when the API has no such film", async () => {
    const response = await open(answers({ code: "not_found" }, 404));
    expect(response.status).toBe(404);
    expect(response.headers.get("cache-control")).toContain("s-maxage=60");
    expect(await response.text()).toBe(indexHtml);
  });
});

describe("an API that can't answer", () => {
  async function expectSiteCard(response: Response) {
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("public, max-age=0, s-maxage=30");
    expect(await response.text()).toBe(indexHtml);
  }

  it.each([429, 500, 502])("gives the site's own card on a %i", async (status) => {
    await expectSiteCard(await open(answers({}, status)));
  });

  it.each([null, {}, { name: "" }, { name: 7 }])("gives it for an answer that is no film: %j", async (body) => {
    await expectSiteCard(await open(answers(body)));
  });

  it("gives it when the connection fails, the answer isn't JSON or the address is missing", async () => {
    await expectSiteCard(await open(vi.fn<typeof fetch>().mockRejectedValue(new TypeError("fetch failed"))));
    await expectSiteCard(await open(vi.fn<typeof fetch>(async () => new Response("<html>"))));
    const api = answers(film);
    await expectSiteCard(await titlePage(ADDRESS, { html: indexHtml, host: undefined, fetch: api }));
    expect(api).not.toHaveBeenCalled();
  });

  it("stops waiting for a sleeping API within three seconds", async () => {
    const asleep: typeof fetch = (_, init) =>
      new Promise((_resolve, reject) => {
        init!.signal!.addEventListener("abort", () => reject(init!.signal!.reason));
      });
    const started = performance.now();
    await expectSiteCard(await open(asleep));
    expect(performance.now() - started).toBeLessThan(3_000);
  });
});

describe("the request to the API", () => {
  it("goes through the live site, and carries nothing from the visitor", async () => {
    const api = answers(film);
    await open(api, ADDRESS.replace(ID, ID.toUpperCase()));
    expect(api).toHaveBeenCalledTimes(1);
    const [address, init] = api.mock.calls[0];
    expect(address).toBe(`https://${HOST}/api/v1/guest/titles/${ID}`);
    expect(Object.keys(init!)).toEqual(["signal"]);
  });

  it("is kept by the CDN and never by the browser, whose page would outlive a release", async () => {
    const response = await open(answers(film));
    expect(response.headers.get("cache-control")).toBe(
      "public, max-age=0, s-maxage=3600, stale-while-revalidate=86400",
    );
  });
});

describe("the way there", () => {
  const { rewrites, functions } = JSON.parse(vercelJson) as {
    rewrites: { source: string; destination: string }[];
    functions: Record<string, { includeFiles: string }>;
  };

  it("sends a film's address to the function before the page every other address gets", () => {
    const sources = rewrites.map((r) => r.source);
    const film = sources.indexOf("/titles/:id");
    expect(rewrites[film].destination).toBe("/api/title");
    expect(film).toBeLessThan(rewrites.findIndex((r) => r.destination === "/index.html"));
  });

  it("brings the built page along with the function", () => {
    expect(functions["api/title.ts"].includeFiles).toBe("dist/index.html");
  });

  it("is open to the chats that ask robots.txt first", () => {
    expect(robots).not.toMatch(/^Disallow: .*\/titles/m);
  });
});

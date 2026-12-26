import { describe, expect, it, vi } from "vitest";
import { sitemap } from "../api/_sitemap.ts";
import robots from "../public/robots.txt?raw";
import vercelJson from "../vercel.json?raw";

/** What a search engine reads: /sitemap.xml (api/sitemap.ts) and robots.txt. */

const HOST = "cinetaste.test";
const IDS = ["0b9f3c52-6d1e-4a4e-9f0a-1c2d3e4f5a6b", "5d36ada4-4c20-4640-8565-52b78895fb4b"];

const answers = (body: unknown, status = 200) =>
  vi.fn<typeof fetch>(async () => Response.json(body, { status }));

describe("the sitemap", () => {
  it("lists the front page and every film, by its full address", async () => {
    const response = await sitemap({ host: HOST, fetch: answers({ ids: IDS }) });

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/xml; charset=utf-8");
    expect(await response.text()).toBe(`<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
<url><loc>https://cinetaste.test/</loc></url>
<url><loc>https://cinetaste.test/titles/${IDS[0]}</loc></url>
<url><loc>https://cinetaste.test/titles/${IDS[1]}</loc></url>
</urlset>
`);
  });

  it("is kept by the CDN for a day", async () => {
    const response = await sitemap({ host: HOST, fetch: answers({ ids: IDS }) });
    expect(response.headers.get("cache-control")).toBe(
      "public, max-age=0, s-maxage=86400, stale-while-revalidate=604800",
    );
  });

  it("asks the API through the live site", async () => {
    const api = answers({ ids: IDS });
    await sitemap({ host: HOST, fetch: api });
    const [address, init] = api.mock.calls[0];
    expect(address).toBe(`https://${HOST}/api/v1/guest/titles`);
    expect(Object.keys(init!)).toEqual(["signal"]);
  });
});

describe("a sitemap that can't be made", () => {
  async function expectComeBack(response: Response) {
    expect(response.status).toBe(503);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("retry-after")).toBe("600");
  }

  it.each([404, 429, 500, 502])("says to come back when the API answers %i", async (status) => {
    await expectComeBack(await sitemap({ host: HOST, fetch: answers({ ids: IDS }, status) }));
  });

  it.each([
    null,
    {},
    { ids: [] },
    { ids: "all" },
    { ids: [IDS[0], 7] },
    { ids: ["</loc><loc>https://evil.test/"] },
  ])("says so for an answer that is no list of films: %j", async (body) => {
    await expectComeBack(await sitemap({ host: HOST, fetch: answers(body) }));
  });

  it("says so when the connection fails or the site's address is missing", async () => {
    const broken = vi.fn<typeof fetch>().mockRejectedValue(new TypeError("fetch failed"));
    await expectComeBack(await sitemap({ host: HOST, fetch: broken }));
    const api = answers({ ids: IDS });
    await expectComeBack(await sitemap({ host: undefined, fetch: api }));
    expect(api).not.toHaveBeenCalled();
  });
});

describe("the way there", () => {
  it("goes to the function before the page every other address gets", () => {
    const { rewrites } = JSON.parse(vercelJson) as {
      rewrites: { source: string; destination: string }[];
    };
    const own = rewrites.findIndex((r) => r.source === "/sitemap.xml");
    expect(rewrites[own].destination).toBe("/api/sitemap");
    expect(own).toBeLessThan(rewrites.findIndex((r) => r.destination === "/index.html"));
  });

  it("is named in robots.txt, by its full address", () => {
    expect(robots).toMatch(/^Sitemap: https:\/\/cinetaste-rho\.vercel\.app\/sitemap\.xml$/m);
  });

  it("lets a search engine load a film's page, and nothing else of the API", () => {
    const rules = robots.split(/\r?\n/).filter((line) => /^(Allow|Disallow): \/api/.test(line));
    expect(rules).toEqual(["Allow: /api/v1/guest/titles/", "Disallow: /api/"]);
  });
});

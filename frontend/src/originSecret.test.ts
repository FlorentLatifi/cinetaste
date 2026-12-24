import { describe, expect, it } from "vitest";
import vercelJson from "../vercel.json?raw";

/**
 * The API tells requests that came through Vercel from direct ones by a secret
 * header that a route in vercel.json adds. Lose that route and nothing fails at
 * build time, but the API refuses every request the site makes.
 */

interface VercelConfig {
  rewrites: { source: string; destination: string }[];
  routes: { src: string; dest?: string; continue?: boolean; transforms: unknown[] }[];
}

const config = JSON.parse(vercelJson) as VercelConfig;
const [route, ...otherRoutes] = config.routes;

describe("the origin secret", () => {
  it("overwrites the header with the variable, never with a value kept in the repository", () => {
    expect(route.transforms).toEqual([
      {
        type: "request.headers",
        op: "set",
        target: { key: "x-origin-secret" },
        args: "$ORIGIN_SECRET",
        env: ["ORIGIN_SECRET"],
      },
    ]);
  });

  it("goes only to the API, and leaves the routing to the rewrites", () => {
    expect(otherRoutes).toEqual([]);
    expect(route.src).toBe("/api/(.*)");
    expect(route.dest).toBeUndefined();
    expect(route.continue).toBe(true);
  });

  it("covers every rewrite that leaves the site", () => {
    const external = config.rewrites.filter((r) => r.destination.startsWith("https://"));
    expect(external.map((r) => r.source)).toEqual(["/api/:path*"]);
  });
});

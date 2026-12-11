import { expect, test } from "@playwright/test";

/**
 * The SPA fallback answers every unknown path with index.html and a 200, so a
 * missing security.txt would still "load". Check that the real file is served.
 */
test("security.txt is served as plain text, not as the app", async ({ request }) => {
  const response = await request.get("/.well-known/security.txt");

  expect(response.status()).toBe(200);
  expect(response.headers()["content-type"]).toMatch(/^text\/plain/);
  const body = await response.text();
  expect(body).toContain("Contact: https://github.com/FlorentLatifi/cinetaste/security/advisories/new");
  expect(body).not.toContain("<html");
});

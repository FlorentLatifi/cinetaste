import { afterEach, describe, expect, it, vi } from "vitest";
import { loadAnalytics, redactUrl, shouldLoadAnalytics } from "./analytics";

const SITE = "https://cinetaste-rho.vercel.app";

describe("shouldLoadAnalytics", () => {
  it("loads on the production host", () => {
    expect(shouldLoadAnalytics("cinetaste-rho.vercel.app", SITE, {})).toBe(true);
  });

  it("stays off on previews and local builds", () => {
    expect(shouldLoadAnalytics("cinetaste-abc123-florent-latifi.vercel.app", SITE, {})).toBe(false);
    expect(shouldLoadAnalytics("127.0.0.1", SITE, {})).toBe(false);
    expect(shouldLoadAnalytics("localhost", SITE, {})).toBe(false);
  });

  it("stays off when the build has no site URL, or a broken one", () => {
    expect(shouldLoadAnalytics("cinetaste-rho.vercel.app", undefined, {})).toBe(false);
    expect(shouldLoadAnalytics("cinetaste-rho.vercel.app", "not a url", {})).toBe(false);
  });

  it("respects Global Privacy Control", () => {
    const signals = { globalPrivacyControl: true };
    expect(shouldLoadAnalytics("cinetaste-rho.vercel.app", SITE, signals)).toBe(false);
  });

  it("respects Do Not Track", () => {
    const signals = { doNotTrack: "1" };
    expect(shouldLoadAnalytics("cinetaste-rho.vercel.app", SITE, signals)).toBe(false);
  });
});

describe("redactUrl", () => {
  it("drops a one-time token from the query string", () => {
    expect(redactUrl(`${SITE}/reset-password?token=secret-value`)).toBe(`${SITE}/reset-password`);
  });

  it("drops the fragment", () => {
    expect(redactUrl(`${SITE}/try#picks`)).toBe(`${SITE}/try`);
  });

  it("keeps the path of an ordinary page", () => {
    expect(redactUrl(`${SITE}/titles/movie-603`)).toBe(`${SITE}/titles/movie-603`);
  });
});

describe("loadAnalytics", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  function stubPage(hostname: string) {
    const appended: { src: string; defer: boolean }[] = [];
    const win: { location: { hostname: string }; va?: unknown; vaq?: unknown[][] } = {
      location: { hostname },
    };
    vi.stubGlobal("window", win);
    vi.stubGlobal("navigator", { doNotTrack: null });
    vi.stubGlobal("document", {
      createElement: () => ({ src: "", defer: false }),
      head: { appendChild: (el: { src: string; defer: boolean }) => appended.push(el) },
    });
    vi.stubEnv("VITE_SITE_URL", SITE);
    return { win, appended };
  }

  it("adds the same-origin script and a redacting hook on the production host", () => {
    const { win, appended } = stubPage("cinetaste-rho.vercel.app");

    loadAnalytics();

    expect(appended).toEqual([{ src: "/_vercel/insights/script.js", defer: true }]);
    const [name, hook] = win.vaq?.[0] ?? [];
    expect(name).toBe("beforeSend");
    const send = hook as (e: { type: string; url: string }) => { url: string };
    expect(send({ type: "pageview", url: `${SITE}/verify-email?token=abc` }).url).toBe(
      `${SITE}/verify-email`,
    );
  });

  it("adds nothing anywhere else", () => {
    const { win, appended } = stubPage("127.0.0.1");

    loadAnalytics();

    expect(appended).toEqual([]);
    expect(win.va).toBeUndefined();
  });
});

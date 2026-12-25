import { afterEach, describe, expect, it, vi } from "vitest";
import indexHtml from "../../../index.html?raw";
import { resolveColorScheme } from "./colorScheme";

/**
 * The theme is decided twice: by the script in index.html, before the first
 * paint, and by the app when it starts. If the two ever disagree, every page
 * load flashes from one theme to the other.
 */

type Browser = { stored: string | null; prefersLight: boolean };

/** What both of them read: the stored choice, and what the device prefers. */
function browserWith({ stored, prefersLight }: Browser) {
  const localStorage = {
    getItem: (key: string) => (key === "ct_color_scheme" ? stored : null),
  };
  const matchMedia = (query: string) => ({
    matches: query.includes("prefers-color-scheme: light") && prefersLight,
  });
  return { localStorage, window: { localStorage, matchMedia } };
}

function themeInTheApp(browser: Browser): string {
  const { localStorage, window } = browserWith(browser);
  vi.stubGlobal("localStorage", localStorage);
  vi.stubGlobal("window", window);
  return resolveColorScheme();
}

function themeAtFirstPaint(browser: Browser): string | undefined {
  const script = indexHtml.split("<script>")[1]?.split("</script>")[0];
  if (!script) throw new Error("index.html has no inline script");
  const attributes = new Map<string, string>();
  const documentElement = {
    setAttribute: (name: string, value: string) => attributes.set(name, value),
    style: {},
  };
  const { localStorage, window } = browserWith(browser);
  new Function("window", "document", "localStorage", script)(
    window,
    { documentElement },
    localStorage,
  );
  return attributes.get("data-theme");
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("colour theme", () => {
  const cases: (Browser & { theme: string; why: string })[] = [
    { stored: null, prefersLight: false, theme: "dark", why: "nothing chosen" },
    { stored: null, prefersLight: true, theme: "dark", why: "nothing chosen, on a light device" },
    { stored: "light", prefersLight: false, theme: "light", why: "light chosen" },
    { stored: "dark", prefersLight: true, theme: "dark", why: "dark chosen, on a light device" },
    { stored: "system", prefersLight: true, theme: "light", why: "same as a light device" },
    { stored: "system", prefersLight: false, theme: "dark", why: "same as a dark device" },
    { stored: "purple", prefersLight: true, theme: "dark", why: "a stored value that is no theme" },
  ];

  it.each(cases)("is $theme with $why", ({ theme, ...browser }) => {
    expect(themeInTheApp(browser)).toBe(theme);
  });

  it.each(cases)("is already $theme at the first paint with $why", ({ theme, ...browser }) => {
    expect(themeAtFirstPaint(browser)).toBe(theme);
  });

  it("is dark when the browser blocks storage", () => {
    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new Error("blocked");
      },
    });
    expect(resolveColorScheme()).toBe("dark");
  });
});

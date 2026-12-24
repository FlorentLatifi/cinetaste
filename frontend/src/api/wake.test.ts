import { afterEach, describe, expect, it, vi } from "vitest";
import { wakeApi } from "./wake";

function memoryStorage() {
  const data = new Map<string, string>();
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  };
}

function visit(pathname: string, sessionStorage: unknown = memoryStorage()) {
  vi.stubGlobal("window", { location: { pathname }, sessionStorage });
}

function stubFetch(
  impl: typeof fetch = () => Promise.resolve(new Response("{}")),
) {
  const fetchMock = vi.fn<typeof fetch>(impl);
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

afterEach(() => vi.unstubAllGlobals());

describe("wakeApi", () => {
  it("asks /health once when the front page opens", () => {
    const fetchMock = stubFetch();
    visit("/");

    wakeApi();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[0]).toBe("/api/v1/health");
  });

  it.each(["/picks", "/try"])("asks /health when %s is the first page", (path) => {
    // A reload of the picks, and the old address of the films to tap.
    const fetchMock = stubFetch();
    visit(path);

    wakeApi();

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("sends no cookies: /health needs no session", () => {
    const fetchMock = stubFetch();
    visit("/");

    wakeApi();

    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({ credentials: "omit" });
  });

  it("does not ask again in the same tab session", () => {
    const fetchMock = stubFetch();
    const storage = memoryStorage();
    visit("/", storage);
    wakeApi();
    visit("/try", storage);
    wakeApi();

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("leaves other pages alone", () => {
    const fetchMock = stubFetch();
    for (const path of ["/login", "/watchlist", "/titles/abc", "/try/extra"]) {
      visit(path);
      wakeApi();
    }

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("still asks once when session storage is blocked", () => {
    const fetchMock = stubFetch();
    visit("/", {
      getItem() {
        throw new Error("SecurityError");
      },
      setItem() {
        throw new Error("SecurityError");
      },
    });

    expect(() => wakeApi()).not.toThrow();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("counts the API as awake once /health answers, not when the host says 502", async () => {
    // A page load of its own: the flag lives as long as the module.
    vi.resetModules();
    const { apiHasAnswered } = await import("./client");
    const { wakeApi: wake } = await import("./wake");
    stubFetch(() => Promise.resolve(new Response("", { status: 502 })));
    visit("/");
    wake();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(apiHasAnswered()).toBe(false);

    stubFetch();
    visit("/");
    wake();
    await vi.waitFor(() => expect(apiHasAnswered()).toBe(true));
  });

  it("swallows a failed request instead of surfacing an error", async () => {
    stubFetch(() => Promise.reject(new TypeError("Failed to fetch")));
    visit("/");

    wakeApi();

    // Vitest fails the run on an unhandled rejection; letting the event loop
    // turn once gives one the chance to surface.
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
});

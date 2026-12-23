import { afterEach, describe, expect, it, vi } from "vitest";
import { apiFetch, ApiError } from "./client";
import { retryWhileUnavailable } from "./retry";

const gatewayPage = () => new Response("<html><title>502</title></html>", { status: 502 });

afterEach(() => vi.unstubAllGlobals());

describe("retryWhileUnavailable", () => {
  const unavailable = new ApiError(502, "unavailable", "down");

  it("asks again until the API is there", async () => {
    const request = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(unavailable)
      .mockRejectedValueOnce(unavailable)
      .mockResolvedValue("picks");
    const slept: number[] = [];

    const result = await retryWhileUnavailable(request, async (ms) => void slept.push(ms));

    expect(result).toBe("picks");
    expect(slept).toEqual([5_000, 10_000]);
  });

  it("gives up after the last delay and passes the error on", async () => {
    const request = vi.fn<() => Promise<string>>().mockRejectedValue(unavailable);

    await expect(retryWhileUnavailable(request, async () => undefined)).rejects.toBe(unavailable);
    expect(request).toHaveBeenCalledTimes(4);
  });

  it("does not repeat a request the API itself refused", async () => {
    const busy = new ApiError(503, "service_busy", "Busy");
    const request = vi.fn<() => Promise<string>>().mockRejectedValue(busy);

    await expect(retryWhileUnavailable(request, async () => undefined)).rejects.toBe(busy);
    expect(request).toHaveBeenCalledTimes(1);
  });
});

describe("a gateway's error page", () => {
  it("becomes a sentence a visitor can act on", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => gatewayPage()));

    await expect(apiFetch("/guest/cards", {}, null)).rejects.toMatchObject({
      status: 502,
      code: "unavailable",
      message: expect.stringMatching(/isn’t answering/),
    });
  });
});

import { ApiError } from "./client";

/** Half a minute in all, about what the API needs to start. */
const DELAYS_MS = [5_000, 10_000, 15_000];

/**
 * Ask again while the host in front of the API says it is not there.
 *
 * Usually a sleeping API holds the request until it is awake. When an instance
 * fails to start, Render answers 502 at once instead, and someone who has just
 * rated three films got an error for it. Only for requests that are safe to
 * repeat; an answer from the API itself, whatever it says, is final.
 */
export async function retryWhileUnavailable<T>(
  request: () => Promise<T>,
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
): Promise<T> {
  for (const delay of DELAYS_MS) {
    try {
      return await request();
    } catch (err) {
      if (!(err instanceof ApiError) || err.code !== "unavailable") throw err;
      await sleep(delay);
    }
  }
  return request();
}

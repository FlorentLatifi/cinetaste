import * as authApi from "./auth";
import { captureFrontendError } from "../observability";
import { clearLegacyTokenStorage, getAccessToken, setAccessToken } from "./tokenStore";

export const API_BASE = import.meta.env.VITE_API_BASE_URL ?? "/api/v1";

/**
 * A request with no deadline can hang forever, and `fetch` has none by
 * default. Sixty seconds is deliberately generous: the API sleeps on its free
 * tier and a cold start costs about fifty, so a tighter bound would abort
 * requests that were seconds from succeeding. This is the backstop for a
 * connection that has actually died, not a latency budget.
 */
const DEFAULT_TIMEOUT_MS = 60_000;

/**
 * Has the API answered anything since this page loaded? Until it has, it may
 * be asleep, and a ready-made answer is better than waiting to find out.
 */
let answered = false;

export function apiHasAnswered(): boolean {
  return answered;
}

export function noteApiAnswered(): void {
  answered = true;
}

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "ApiError";
  }

  /** No response at all — a timeout or a dead connection, not a rejection. */
  get isTransport(): boolean {
    return this.status === 0;
  }
}

/** Called when access token is invalid and refresh fails (session dead). */
type SessionExpiredHandler = () => void;
let sessionExpiredHandler: SessionExpiredHandler | null = null;

export function setSessionExpiredHandler(handler: SessionExpiredHandler | null) {
  sessionExpiredHandler = handler;
}

function notifySessionExpired() {
  sessionExpiredHandler?.();
}

/**
 * Called when the server requires a confirmed email address and this one is
 * not. Only fires where REQUIRE_EMAIL_VERIFICATION is on. Without it the
 * user would get a bare error on a page they cannot fix anything from.
 */
type EmailUnverifiedHandler = () => void;
let emailUnverifiedHandler: EmailUnverifiedHandler | null = null;

export function setEmailUnverifiedHandler(handler: EmailUnverifiedHandler | null) {
  emailUnverifiedHandler = handler;
}

/**
 * Single-flight refresh: concurrent 401s *and* session restore on load share
 * one /auth/refresh call. Two calls with the same cookie would look like token
 * reuse to the server, which revokes the whole session family.
 */
let refreshInFlight: Promise<authApi.TokenResponse | null> | null = null;

/**
 * Did the server actually refuse this refresh token, as opposed to failing to
 * answer? Only a refusal means the session is over. A 429, a 5xx, a timeout or
 * a dropped connection says nothing about the session, and treating them as a
 * sign-out logged people out mid-task: rating a dozen titles in a minute was
 * enough to hit the refresh rate limit and land on /login.
 */
function refreshWasRefused(err: unknown): boolean {
  if (!(err instanceof ApiError)) return false;
  return err.status >= 400 && err.status < 500 && err.status !== 408 && err.status !== 429;
}

/**
 * Exchange the refresh cookie for a new access token.
 *
 * Resolves to the new tokens, or null when the server refused the refresh
 * (no session). Rejects when the server could not be asked — network, timeout,
 * rate limit, 5xx — and leaves the current session alone, because nothing is
 * known about it yet.
 */
export async function tryRefreshSession(): Promise<authApi.TokenResponse | null> {
  if (refreshInFlight) return refreshInFlight;

  refreshInFlight = (async () => {
    const before = getAccessToken();
    try {
      // Cookie sent automatically with credentials: "include"
      const tokens = await authApi.refresh();
      setAccessToken(tokens.access_token);
      return tokens;
    } catch (err) {
      if (!refreshWasRefused(err)) throw err;
      // A sign-in that finished while this was in flight holds a newer token;
      // only a token this refresh was meant to replace is cleared.
      if (getAccessToken() === before) setAccessToken(null);
      return null;
    } finally {
      refreshInFlight = null;
    }
  })();

  return refreshInFlight;
}

export async function tryRefreshAccessToken(): Promise<string | null> {
  return (await tryRefreshSession())?.access_token ?? null;
}

export async function apiFetch<T>(
  path: string,
  options: RequestInit = {},
  accessToken?: string | null,
  _retried = false,
): Promise<T> {
  const headers = new Headers(options.headers);
  if (!headers.has("Content-Type") && options.body) {
    headers.set("Content-Type", "application/json");
  }
  // The store holds the newest token: a silent refresh updates it, but not the
  // copy pages got from AuthContext at sign-in. Preferring the caller's copy
  // sent an expired token on every request once it was 15 minutes old, so each
  // call became 401 → refresh → retry, and the refreshes alone ran into the
  // auth rate limit. The argument is only a fallback for before the store is set.
  const token = getAccessToken() ?? accessToken;
  if (token) {
    headers.set("Authorization", `Bearer ${token}`);
  }

  // One signal for both ways of giving up: the deadline, and a caller that no
  // longer wants the answer. The caller's alone would leave no deadline.
  const cancel = new AbortController();
  const giveUp = () => cancel.abort();
  let timedOut = false;
  const deadline = setTimeout(() => {
    timedOut = true;
    giveUp();
  }, DEFAULT_TIMEOUT_MS);
  if (options.signal?.aborted) giveUp();
  options.signal?.addEventListener("abort", giveUp);
  let response: Response;
  let data;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      ...options,
      headers,
      credentials: "include",
      signal: cancel.signal,
    });
    if (response.status !== 204) {
      data = await response.json().catch((cause: unknown) => {
        // Cut off by us is no answer; a body that isn't JSON is an empty one.
        if (cancel.signal.aborted) throw cause;
        return {};
      });
    }
  } catch (cause) {
    // Abort and connection failure land here alike, and both mean the same
    // thing to the person waiting: it did not arrive.
    throw new ApiError(
      0,
      timedOut ? "timeout" : "network_error",
      timedOut
        ? "The server took too long to answer."
        : "Could not reach the server. Check your connection.",
      { cause },
    );
  } finally {
    clearTimeout(deadline);
    options.signal?.removeEventListener("abort", giveUp);
  }

  // A 5xx may come from the host in front of an API that is not up.
  if (response.status < 500) noteApiAnswered();

  // Attempt one silent refresh on expired access token (skip auth endpoints
  // except we allow refresh itself only once).
  if (response.status === 401 && !_retried && !path.startsWith("/auth/")) {
    const next = await tryRefreshAccessToken();
    if (next) {
      return apiFetch<T>(path, options, next, true);
    }
    // Refresh failed — clear React session so Protected routes → login
    notifySessionExpired();
  }

  if (response.status === 204) {
    return undefined as T;
  }

  if (!response.ok) {
    if (response.status === 403 && data.code === "email_not_verified") {
      emailUnverifiedHandler?.();
    }
    // A gateway status without our own error body came from the host in front
    // of the API: it is starting, restarting or down.
    const unavailable =
      [502, 503, 504].includes(response.status) && typeof data.code !== "string";
    const err = unavailable
      ? new ApiError(
          response.status,
          "unavailable",
          "The server isn’t answering right now. Give it a minute and try again.",
        )
      : new ApiError(
          response.status,
          typeof data.code === "string" ? data.code : "error",
          typeof data.message === "string" ? data.message : "Request failed",
        );
    // Report server failures (not 401/404 noise)
    if (response.status >= 500) {
      captureFrontendError(err, { path, status: response.status, code: err.code });
    }
    throw err;
  }

  return data as T;
}

// Wipe legacy localStorage tokens once per load
clearLegacyTokenStorage();

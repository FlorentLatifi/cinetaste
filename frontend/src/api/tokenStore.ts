/**
 * In-memory access token only.
 * Refresh lives in an httpOnly cookie set by the API — never localStorage.
 */

let accessToken: string | null = null;
let sessionsEnded = 0;

export function getAccessToken(): string | null {
  return accessToken;
}

export function setAccessToken(token: string | null): void {
  if (token === null) sessionsEnded += 1;
  accessToken = token;
}

/**
 * Moves on whenever someone is signed out, so work that takes several requests
 * can tell that the token in hand may by now be another person's.
 */
export function sessionGeneration(): number {
  return sessionsEnded;
}

/** Remove legacy keys from older clients. */
export function clearLegacyTokenStorage(): void {
  try {
    localStorage.removeItem("ct_access");
    localStorage.removeItem("ct_refresh");
  } catch {
    // ignore private mode / blocked storage
  }
}

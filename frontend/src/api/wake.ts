import { API_BASE, noteApiAnswered } from "./client";

/**
 * Start waking the API the moment a visitor arrives where they will need it.
 *
 * The API sleeps on Render's free plan and the first request after that takes
 * about half a minute. The front page leads straight to picks, so the wake-up
 * should begin before React has even rendered rather than whenever the first
 * real call happens to go out. One request per tab session, never repeated:
 * this is not a keep-alive, and a timer that pinged the API would spend the
 * free plan's hours on nobody.
 *
 * /health answers from the process alone (no database), so it is the
 * cheapest thing to ask. Nothing waits for the answer.
 */
const KEY = "ct_api_wake_sent";
const WAKE_PATHS = new Set(["/", "/picks", "/try"]);

function alreadySent(): boolean {
  try {
    return window.sessionStorage.getItem(KEY) === "1";
  } catch {
    return false;
  }
}

function markSent(): void {
  try {
    window.sessionStorage.setItem(KEY, "1");
  } catch {
    // Blocked storage: at worst one more /health per page load.
  }
}

export function wakeApi(): void {
  if (!WAKE_PATHS.has(window.location.pathname)) return;
  if (alreadySent()) return;
  markSent();
  void fetch(`${API_BASE}/health`, { credentials: "omit", cache: "no-store" }).then(
    (response) => {
      if (response.ok) noteApiAnswered();
    },
    () => undefined,
  );
}

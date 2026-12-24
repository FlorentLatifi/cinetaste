/**
 * Vercel Web Analytics: anonymous page views, no cookies, served from this
 * origin (/_vercel/insights), so the CSP needs no new host. It exists to count
 * how many visitors reach / and /picks, which the database cannot: guests
 * store nothing server-side.
 *
 * Loaded without the @vercel/analytics package; the queue below is all that
 * package's inject() adds for a plain SPA.
 */

const SCRIPT_SRC = "/_vercel/insights/script.js";

type AnalyticsEvent = { type: string; url: string };
type VaFunction = (...args: unknown[]) => void;

declare global {
  interface Window {
    va?: VaFunction;
    vaq?: unknown[][];
  }
  interface Navigator {
    globalPrivacyControl?: boolean;
  }
}

interface PrivacySignals {
  doNotTrack?: string | null;
  globalPrivacyControl?: boolean;
}

/**
 * Only on the production host: previews, local builds and Playwright stay
 * out of the numbers. A visitor who asks not to be tracked is not counted.
 */
export function shouldLoadAnalytics(
  hostname: string,
  siteUrl: string | undefined,
  signals: PrivacySignals,
): boolean {
  if (!siteUrl) return false;
  let siteHost: string;
  try {
    siteHost = new URL(siteUrl).hostname;
  } catch {
    return false;
  }
  if (hostname !== siteHost) return false;
  if (signals.globalPrivacyControl === true) return false;
  return signals.doNotTrack !== "1";
}

/**
 * Drops the query string and fragment. Reset and confirmation links carry
 * their one-time token in `?token=`; a page view never needs either part.
 */
export function redactUrl(url: string): string {
  try {
    const parsed = new URL(url);
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return url.split(/[?#]/)[0] ?? "";
  }
}

export function loadAnalytics(): void {
  const signals: PrivacySignals = {
    doNotTrack: navigator.doNotTrack,
    globalPrivacyControl: navigator.globalPrivacyControl,
  };
  if (!shouldLoadAnalytics(window.location.hostname, import.meta.env.VITE_SITE_URL, signals)) {
    return;
  }

  window.vaq = window.vaq ?? [];
  window.va =
    window.va ??
    ((...args: unknown[]) => {
      window.vaq?.push(args);
    });
  window.va("beforeSend", (event: AnalyticsEvent) => ({ ...event, url: redactUrl(event.url) }));

  const script = document.createElement("script");
  script.src = SCRIPT_SRC;
  script.defer = true;
  document.head.appendChild(script);
}

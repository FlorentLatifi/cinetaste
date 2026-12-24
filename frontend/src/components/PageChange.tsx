import { useEffect, useLayoutEffect, useRef } from "react";
import { useLocation, useNavigationType } from "react-router-dom";

/** Where each visited page was left, by history entry. Gone on a reload, which the browser handles. */
const left = new Map<string, number>();

/** How long a page may take to grow back to its old height. */
const SETTLE_MS = 2_000;

/**
 * What a browser does by itself between real pages, done for these.
 *
 * A new page starts at its top and Back returns to where the last one was
 * left. Without this, choosing the third film halfway down the front page
 * opened the picks halfway down as well. The focus moves to the new page's
 * content, so a keyboard continues there and a screen reader reads it, rather
 * than staying on a link that no longer exists.
 */
export function PageChange() {
  const { key, pathname } = useLocation();
  const type = useNavigationType();
  const current = useRef(key);
  const shown = useRef(pathname);

  useEffect(() => {
    const remember = () => left.set(current.current, window.scrollY);
    // The browser can only guess at pages it didn't load. A reload is one it did.
    const handOver = () => {
      window.history.scrollRestoration = "auto";
    };
    window.history.scrollRestoration = "manual";
    window.addEventListener("scroll", remember, { passive: true });
    window.addEventListener("pagehide", handOver);
    return () => {
      handOver();
      window.removeEventListener("scroll", remember);
      window.removeEventListener("pagehide", handOver);
    };
  }, []);

  useLayoutEffect(() => {
    const target = type === "POP" ? (left.get(key) ?? 0) : 0;
    current.current = key;
    // A search, a filter or a jump within the page: the page stays put.
    if (shown.current === pathname) return;
    shown.current = pathname;

    document.getElementById("main-content")?.focus({ preventScroll: true });

    window.scrollTo(0, target);
    if (target === 0) return;

    // Going back. The films arrive after the page does, so at first it is too
    // short, and as it grows the browser moves it to keep what is in view in
    // place. Hold the old position until that is over or the person scrolls.
    const until = performance.now() + SETTLE_MS;
    let frame = requestAnimationFrame(function hold(now) {
      if (Math.abs(window.scrollY - target) > 1) window.scrollTo(0, target);
      if (now < until) frame = requestAnimationFrame(hold);
    });
    const stop = () => cancelAnimationFrame(frame);
    const events = ["wheel", "touchstart", "pointerdown", "keydown"] as const;
    for (const event of events) window.addEventListener(event, stop, { passive: true, once: true });
    return () => {
      stop();
      for (const event of events) window.removeEventListener(event, stop);
    };
  }, [key, pathname, type]);

  return null;
}

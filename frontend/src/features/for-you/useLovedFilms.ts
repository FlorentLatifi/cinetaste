import { useEffect, useState } from "react";
import { getHistory } from "../../api/titles";
import type { LovedFilm } from "../../lib/citation";
import { useAuth } from "../auth/AuthContext";

/** The most the server gives at once. A reason cites the films it knows best. */
const LIMIT = 100;

/**
 * The films this person loved, latest first, for the pictures beside a reason.
 *
 * A reason names the films it comes from but brings no pictures of them. This
 * is asked on the side: nothing waits for it, and without an answer the name
 * stands where the poster would.
 */
export function useLovedFilms(enabled = true): LovedFilm[] {
  const { accessToken } = useAuth();
  const [films, setFilms] = useState<LovedFilm[]>([]);

  useEffect(() => {
    if (!enabled || !accessToken) return;
    let cancelled = false;
    getHistory(accessToken, { limit: LIMIT, state: "like" })
      .then(({ items }) => {
        if (cancelled) return;
        setFilms(items.map(({ title }) => ({ name: title.name, poster_path: title.poster_path })));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [accessToken, enabled]);

  return films;
}

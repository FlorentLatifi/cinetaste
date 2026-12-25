import { useEffect, useState } from "react";
import { getHistory } from "../../api/titles";
import type { LovedFilm } from "../../lib/citation";
import { useAuth } from "../auth/AuthContext";

type Options = {
  enabled?: boolean;
  /** Changes with every new set of picks: they can cite a film rated since the last. */
  round?: number;
};

/** The most the server gives at once. A reason cites the films it knows best. */
const LIMIT = 100;

/**
 * The films this person loved, latest first, for the pictures beside a reason.
 *
 * A reason names the films it comes from but brings no pictures of them. This
 * is asked on the side: nothing waits for it, and without an answer the name
 * stands where the poster would. While it is asked again the last answer stays.
 */
export function useLovedFilms({ enabled = true, round = 0 }: Options = {}) {
  const { accessToken } = useAuth();
  const [films, setFilms] = useState<LovedFilm[]>([]);
  const [loading, setLoading] = useState(enabled);

  useEffect(() => {
    if (!enabled || !accessToken) return;
    let cancelled = false;
    getHistory(accessToken, { limit: LIMIT, state: "like" })
      .then(({ items }) => {
        if (cancelled) return;
        setFilms(items.map(({ title }) => ({ name: title.name, poster_path: title.poster_path })));
      })
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [accessToken, enabled, round]);

  return { films, loading };
}

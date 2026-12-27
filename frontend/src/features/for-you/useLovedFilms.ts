import { useEffect, useState } from "react";
import { getHistory, type LovedFilm } from "../../api/titles";
import { useAuth } from "../auth/AuthContext";

/** The most the server gives at once. */
const LIMIT = 100;

/**
 * The films this person loved, latest first, for the strip on *You*. Raise
 * `changes` to read them again.
 */
export function useLovedFilms(changes = 0) {
  const { accessToken } = useAuth();
  const [films, setFilms] = useState<LovedFilm[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!accessToken) return;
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
  }, [accessToken, changes]);

  return { films, loading };
}

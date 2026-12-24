import { useCallback, useEffect, useRef, useState } from "react";
import { AVAILABILITY_BATCH, getAvailability, type Availability } from "../../api/availability";
import { loadRegion, saveRegion } from "./region";

/**
 * Where a row of picks can be watched, asked once for the whole row.
 *
 * `items[id]` is undefined until there is an answer, and null when nobody
 * could give one. Quiet by design: the cards then don't mention it. A pick is
 * still a pick without it.
 */
export function useAvailability(ids: readonly string[]) {
  const [region, setRegionState] = useState<string | null>(loadRegion);
  const [items, setItems] = useState<Record<string, Availability | null>>({});
  // Titles already asked about in this country, answered or not, so acting on
  // a card (which changes `ids`) never asks again.
  const asked = useRef<{ region: string | null; ids: Set<string> }>({ region: null, ids: new Set() });
  const key = ids.join(",");

  useEffect(() => {
    if (!region) return;
    if (asked.current.region !== region) {
      asked.current = { region, ids: new Set() };
      setItems({});
    }
    const seen = asked.current.ids;
    const wanted = key.split(",").filter((id) => id && !seen.has(id));
    if (wanted.length === 0) return;
    wanted.forEach((id) => seen.add(id));

    // Never cancelled when the row changes: acting on a card removes it while
    // the answer for the others is still on its way. Only a new country makes
    // an answer out of date.
    for (let i = 0; i < wanted.length; i += AVAILABILITY_BATCH) {
      const batch = wanted.slice(i, i + AVAILABILITY_BATCH);
      const settle = (found: Record<string, Availability>) => {
        if (asked.current.region !== region) return;
        const answers = Object.fromEntries(batch.map((id) => [id, found[id] ?? null]));
        setItems((prev) => ({ ...prev, ...answers }));
      };
      getAvailability(region, batch).then(
        (found) => settle(found.items),
        () => settle({}),
      );
    }
  }, [region, key]);

  const setRegion = useCallback((next: string) => {
    saveRegion(next);
    setRegionState(next);
  }, []);

  return { region, setRegion, items };
}

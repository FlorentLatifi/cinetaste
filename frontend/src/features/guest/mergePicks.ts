import type { LovedFilm, RecommendationItem, Title } from "../../api/titles";

/**
 * Ready-made picks for the films on the front page, one list per film, ranked
 * by the server for someone who loves that film (starterPicks.json).
 *
 * This file imports types only, so scripts/snapshot-starter-deck.mjs can run
 * the same merge in Node and compare it with what the server answers.
 */
export type StarterPick = {
  id: string;
  subtitle: string;
  /** Reason codes, the subtitle's first. Nothing on a pick shows their messages. */
  codes: string[];
  /** The loved films the subtitle names, by id: see ``films`` in the copy. */
  cited: string[];
  /** Named only when the director is the reason. */
  director?: string;
};

export type StarterPicks = {
  /** When the server ranked them. TMDb's terms allow a copy for six months. */
  generated_at: string;
  titles: Record<string, Omit<Title, "id" | "popularity" | "poster_url">>;
  /** The loved films a subtitle can name, by id. */
  films: Record<string, LovedFilm>;
  /** By the id of the loved film, best first. */
  picks: Record<string, StarterPick[]>;
};

/** How fast a place further down a list loses weight. */
const RANK_OFFSET = 5;

/** The server's own cap for a row this short (director_cap_for). */
const MAX_PER_DIRECTOR = 2;

/**
 * One row of picks from the lists of the films someone loved.
 *
 * The films take turns, so each one is answered by a card, and on its turn a
 * film offers the pick that ranks best over all the lists. A film with no list
 * has no turn. Nothing already answered is offered again, and three lists by
 * one director each don't add up to an evening of the same three names.
 */
export function mergePicks(
  copy: Pick<StarterPicks, "titles" | "films" | "picks">,
  loved: readonly string[],
  answered: ReadonlySet<string>,
  limit: number,
): RecommendationItem[] {
  const lists = loved.map((id) => copy.picks[id] ?? []).filter((list) => list.length > 0);

  const scores = new Map<string, number>();
  for (const list of lists) {
    list.forEach((pick, rank) => {
      scores.set(pick.id, (scores.get(pick.id) ?? 0) + 1 / (RANK_OFFSET + rank));
    });
  }
  const scoreOf = (pick: StarterPick) => scores.get(pick.id) ?? 0;
  const queues = lists.map((list) =>
    list.filter((pick) => !answered.has(pick.id)).sort((a, b) => scoreOf(b) - scoreOf(a)),
  );

  const taken = new Set<string>();
  const byDirector = new Map<string, number>();
  const allowed = ({ id, director }: StarterPick) =>
    !taken.has(id) && (!director || (byDirector.get(director) ?? 0) < MAX_PER_DIRECTOR);
  const row: RecommendationItem[] = [];
  while (row.length < limit && queues.some((queue) => queue.length > 0)) {
    for (const queue of queues) {
      while (queue.length > 0 && !allowed(queue[0])) queue.shift();
      const pick = queue.shift();
      const title = pick && copy.titles[pick.id];
      if (!pick || !title || row.length >= limit) continue;
      taken.add(pick.id);
      if (pick.director) byDirector.set(pick.director, (byDirector.get(pick.director) ?? 0) + 1);
      row.push({
        title: { id: pick.id, popularity: 0, poster_url: null, ...title },
        score: scoreOf(pick),
        subtitle: pick.subtitle,
        cited: pick.cited.flatMap((id) => (copy.films[id] ? [{ id, ...copy.films[id] }] : [])),
        reasons: pick.codes.map((code) => ({ code, message: pick.subtitle })),
      });
    }
  }
  return row;
}

import type { ImportRow } from "../features/letterboxd/ratingsFile";
import { apiFetch } from "./client";

/** The three add up to the rows sent. */
export type RatingsImportResult = {
  added: number;
  already_rated: number;
  not_found: { name: string; year: number | null }[];
};

export type RatingsImportStatus = {
  /** Imported ratings that an undo would remove. */
  count: number;
  imported_at: string | null;
};

const PATH = "/me/ratings/import";

export function importRatings(accessToken: string, ratings: ImportRow[]) {
  return apiFetch<RatingsImportResult>(
    PATH,
    { method: "POST", body: JSON.stringify({ source: "letterboxd", ratings }) },
    accessToken,
  );
}

export function getRatingsImport(accessToken: string) {
  return apiFetch<RatingsImportStatus>(PATH, {}, accessToken);
}

export function undoRatingsImport(accessToken: string) {
  return apiFetch<{ removed: number }>(PATH, { method: "DELETE" }, accessToken);
}

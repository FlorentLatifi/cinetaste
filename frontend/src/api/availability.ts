import { apiFetch } from "./client";

export type WatchOption = { name: string; logo_url: string | null };

/** Where one pick can be watched in one country. */
export type Availability = {
  /** Subscription, free or with ads. */
  stream: WatchOption[];
  /** Rent or buy. */
  paid: WatchOption[];
  link: string | null;
};

export type AvailabilityResponse = {
  region: string;
  /** By title id. A missing title is unknown, not unavailable. */
  items: Record<string, Availability>;
  attribution: string;
};

/** The server answers for this many titles at once. */
export const AVAILABILITY_BATCH = 20;

/** Public: the answer is the same for everyone in that country. */
export function getAvailability(region: string, ids: readonly string[]) {
  const params = new URLSearchParams({ region });
  for (const id of ids.slice(0, AVAILABILITY_BATCH)) params.append("ids", id);
  return apiFetch<AvailabilityResponse>(`/where-to-watch?${params}`, {}, null);
}

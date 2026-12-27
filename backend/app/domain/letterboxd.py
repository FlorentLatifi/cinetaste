"""Reading ratings exported from Letterboxd (pure — no database).

A row is a film's name, its year and 0.5 to 5 stars. Letterboxd has no id that
the catalog knows, so films are matched by name and year.
"""

from __future__ import annotations

import re
import unicodedata
from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from uuid import UUID

SOURCE = "letterboxd"

# The table app.recommendation.eval_datasets measures MovieLens with, except 2.5:
# a rated film has been seen, so it is "it was ok" and not "not interested".
_EVENT_BY_STARS: dict[float, str] = {
    0.5: "rate_1",
    1.0: "rate_1",
    1.5: "rate_1",
    2.0: "rate_1",
    2.5: "mid",
    3.0: "mid",
    3.5: "rate_2",
    4.0: "rate_3",
    4.5: "rate_4",
    5.0: "rate_4",
}


_ASCII_BREAKS = re.compile(r"[^a-z0-9]+")


def event_for_stars(stars: float) -> str:
    return _EVENT_BY_STARS[stars]


def normalize_title(name: str) -> str:
    """A name reduced to what two catalogs agree on: letters and digits.

    Case, accents on Latin, Greek and Cyrillic letters, and punctuation go.
    Other scripts keep their marks, which change the word.
    """
    name = name.replace("&", " and ")
    if name.isascii():
        # Most names, and there are thousands to read for one import.
        return " ".join(_ASCII_BREAKS.sub(" ", name.lower().replace("'", "")).split())
    decomposed = unicodedata.normalize("NFKD", name).casefold()
    kept: list[str] = []
    for char in decomposed:
        if "\u0300" <= char <= "\u036f" or char in "'\u2019":
            continue
        kept.append(char if unicodedata.category(char)[0] in "LNM" else " ")
    return " ".join(unicodedata.normalize("NFC", "".join(kept)).split())


@dataclass(frozen=True, slots=True)
class CatalogEntry:
    id: UUID
    name: str
    original_name: str | None
    year: int | None
    media_type: str
    vote_count: int


@dataclass(frozen=True, slots=True)
class RatingRow:
    name: str
    year: int | None
    stars: float


@dataclass(frozen=True, slots=True)
class MatchResult:
    # Title id -> the row that rates it.
    matched: dict[UUID, RatingRow]
    # Rows that repeat a matched one; the later of the two counts.
    repeated: int
    not_found: list[RatingRow]


class CatalogIndex:
    """The catalog looked up by name, built once per import."""

    def __init__(self, entries: Iterable[CatalogEntry]) -> None:
        # key -> [(entry, matched through original_name)]
        self._by_key: dict[str, list[tuple[CatalogEntry, bool]]] = {}
        for entry in entries:
            key = normalize_title(entry.name)
            self._add(key, entry, original=False)
            other = normalize_title(entry.original_name or "")
            if other != key:
                self._add(other, entry, original=True)

    def _add(self, key: str, entry: CatalogEntry, *, original: bool) -> None:
        if key:
            self._by_key.setdefault(key, []).append((entry, original))

    def find(self, name: str, year: int | None) -> tuple[CatalogEntry, int] | None:
        """The title a row means and how many years off it is, or None.

        Films before series; then the exact year before a neighbouring one, the
        name before the original name, and the better known. A row without a
        year matches only a name that one title alone carries.
        """
        candidates = self._by_key.get(normalize_title(name), [])
        if year is not None:
            candidates = [
                (e, o) for e, o in candidates if e.year is not None and abs(e.year - year) <= 1
            ]
        films = [(e, o) for e, o in candidates if e.media_type == "movie"]
        candidates = films or candidates
        if not candidates or (year is None and len(candidates) > 1):
            return None

        def distance(entry: CatalogEntry) -> int:
            return 0 if year is None or entry.year is None else abs(entry.year - year)

        best, _ = min(
            candidates,
            key=lambda c: (distance(c[0]), c[1], -c[0].vote_count, str(c[0].id)),
        )
        return best, distance(best)


def match_ratings(rows: Sequence[RatingRow], index: CatalogIndex) -> MatchResult:
    """Pair rows (oldest first) with catalog titles, at most one row per title.

    Two different rows can reach one title through the neighbouring year: the
    closer one keeps it and the other counts as not found.
    """
    chosen: dict[UUID, tuple[int, RatingRow]] = {}
    repeated = 0
    not_found: list[RatingRow] = []
    for row in rows:
        found = index.find(row.name, row.year)
        if found is None:
            not_found.append(row)
            continue
        entry, distance = found
        current = chosen.get(entry.id)
        if current is None:
            chosen[entry.id] = (distance, row)
            continue
        held_distance, held = current
        if (normalize_title(held.name), held.year) == (normalize_title(row.name), row.year):
            repeated += 1
            chosen[entry.id] = (distance, row)
        elif distance < held_distance:
            not_found.append(held)
            chosen[entry.id] = (distance, row)
        else:
            not_found.append(row)
    return MatchResult(
        matched={title_id: row for title_id, (_d, row) in chosen.items()},
        repeated=repeated,
        not_found=not_found,
    )

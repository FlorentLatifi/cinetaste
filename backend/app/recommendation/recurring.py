"""What a person's rated titles have in common, for the page that puts taste in words.

The weights on a profile are made for ranking: after clamping and family
normalisation they cannot say whether a director scored high because of four
films or one. "You keep liking Denis Villeneuve" has to be true, so the profile
also stores which features at least two rated titles share. Only ratings count:
saving a film for later is not liking it.

Stored on the profile under ``RECURRING_KEY``, beside the explain memory.
Profiles built before the key existed have none until their next rebuild.

Pure functions over plain mappings: no database, no FastAPI.
"""

from __future__ import annotations

from collections import Counter
from collections.abc import Iterable, Mapping
from typing import Any

from app.domain.taste_signals import POSITIVE_RATING_EVENT_TYPES, SIGNAL_POLICIES
from app.recommendation.embeddings import feature_family

RECURRING_KEY = "__recurring__"
# One film's director is a fact about the film. Two films make a pattern.
MIN_TITLES = 2
# Per kind and side: more than any page shows, and the block stays small for
# someone with a thousand ratings.
_KEPT_PER_FAMILY = 12

_DISLIKED_EVENT_TYPES = frozenset(
    name for name, p in SIGNAL_POLICIES.items() if p.tier == "opinion" and p.weight < 0
)


def _patterns(counts: Counter[str]) -> dict[str, int]:
    kept: dict[str, int] = {}
    per_family: Counter[str] = Counter()
    for key, titles in sorted(counts.items(), key=lambda kv: (-kv[1], kv[0])):
        family = feature_family(key)
        if titles >= MIN_TITLES and per_family[family] < _KEPT_PER_FAMILY:
            per_family[family] += 1
            kept[key] = titles
    return kept


def recurring_features(
    rated: Iterable[tuple[str, Mapping[str, Any]]],
    *,
    import_overlay: Mapping[str, float] | None = None,
) -> dict[str, dict[str, int]]:
    """``{"likes": {feature: titles}, "dislikes": {...}}`` from (event type, snapshot) pairs.

    What came from an imported taste file counts as a pattern: the person says
    it is theirs, and the films behind it are not here to be counted.
    """
    likes: Counter[str] = Counter()
    dislikes: Counter[str] = Counter()
    for event_type, snapshot in rated:
        if event_type in POSITIVE_RATING_EVENT_TYPES:
            side = likes
        elif event_type in _DISLIKED_EVENT_TYPES:
            side = dislikes
        else:
            continue
        side.update(str(key) for key in snapshot if not str(key).startswith("__"))
    for key, weight in (import_overlay or {}).items():
        side = likes if weight > 0 else dislikes
        side[key] = max(side[key], MIN_TITLES)
    return {"likes": _patterns(likes), "dislikes": _patterns(dislikes)}

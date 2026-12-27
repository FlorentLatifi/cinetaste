"""Build a taste profile from per-title signals (pure — no database).

``TasteService`` calls this in production and the offline evaluation harness
calls it too, so reported metrics come from the same code that serves users.

Inputs are the *effective* signals from
``app.domain.taste_signals.effective_title_signals`` — one per title, already
collapsed to the user's current opinion and time-decayed.
"""

from __future__ import annotations

from collections import Counter
from collections.abc import Collection, Iterable, Mapping, Sequence
from dataclasses import dataclass, field
from typing import Any
from uuid import UUID

from app.domain.taste_signals import (
    EXPLAIN_ANCHOR_EVENT_TYPES,
    EXPLAIN_ANCHOR_MIN_WEIGHT,
    EffectiveSignal,
)
from app.recommendation.embeddings import blend_vectors, normalize_feature_families
from app.recommendation.explanations import (
    MAX_ANCHORS,
    build_anchor_from_title,
    merge_explain_memory,
)
from app.recommendation.mix import TASTE_MIX_KEY, TasteMix, taste_mix
from app.recommendation.recurring import RECURRING_KEY, recurring_features

# Any single sparse feature is clamped to ±FEATURE_CAP before family normalisation.
FEATURE_CAP = 4.5
# Accumulated weights smaller than this are dropped as noise.
FEATURE_MIN_ABS = 0.05


@dataclass(frozen=True, slots=True)
class ProfileTitle:
    """The slice of a catalog title that profile building needs."""

    id: UUID
    name: str
    year: int | None
    feature_snapshot: Mapping[str, Any]
    embedding: Sequence[float] | None
    # person feature key -> original casing (from Title.extra["display_names"])
    display_names: Mapping[str, str] = field(default_factory=dict)


@dataclass(slots=True)
class BuiltProfile:
    features: dict[str, float]
    vector: list[float] | None
    anchors: list[dict[str, Any]]
    # Share of positive taste per original language and per format; the ranker
    # sizes its language and TV caps from it (app.recommendation.mix).
    mix: TasteMix = field(default_factory=TasteMix)
    # What two or more rated titles share, for the taste page (app.recommendation.recurring).
    recurring: dict[str, dict[str, int]] = field(default_factory=dict)
    # Ids of the titles whose current rating was imported (see merge_explain_memory).
    imported: frozenset[str] = frozenset()

    def features_with_memory(self) -> dict[str, Any]:
        """Scoring features plus the blocks stored beside them on TasteProfile."""
        out = merge_explain_memory(self.features, self.anchors, imported=self.imported)
        out[TASTE_MIX_KEY] = self.mix.as_json()
        out[RECURRING_KEY] = self.recurring
        return out


def build_profile(
    signals: Iterable[EffectiveSignal],
    titles: Mapping[UUID, ProfileTitle],
    *,
    import_overlay: Mapping[str, float] | None = None,
    imported_ids: Collection[UUID] = (),
) -> BuiltProfile:
    """Turn effective signals into sparse features, a dense vector and anchors.

    * Sparse features: each title's feature snapshot × signal weight (negative
      signals subtract), plus any imported overlay, clamped and normalised per
      feature family so one channel (e.g. keywords) cannot drown the rest.
    * Dense vector: weighted mean of **positively** rated titles only. Mixing in
      disliked titles makes the vector point "away from everything", which
      retrieves arbitrary titles; dislikes act through the sparse penalty instead.
    * Anchors: strongly liked titles, cited in "Because you liked X" reasons.
    * Mix: share of positive signal per original language and format, from the
      effective weights (not the clamped features), for the slate caps.
    * Recurring: the features two or more rated titles share, for the taste page.
    """
    accumulated: dict[str, float] = {}
    positives: list[tuple[Sequence[float], float]] = []
    anchors: list[dict[str, Any]] = []
    weighted_snapshots: list[tuple[Mapping[str, Any], float]] = []
    rated: list[tuple[str, Mapping[str, Any]]] = []
    imported = frozenset(imported_ids)
    # Anchors built so far per (strength, imported): no group can fill more than
    # every place, and describing a film is too costly to do for the rest.
    built: Counter[tuple[float, bool]] = Counter()

    # Most recent first so equally strong anchors are ordered by recency.
    for signal in sorted(signals, key=lambda s: s.created_at, reverse=True):
        title = titles.get(signal.title_id)
        if title is None:
            continue
        for key, value in title.feature_snapshot.items():
            if str(key).startswith("__"):
                continue
            try:
                contribution = float(value) * signal.weight
            except (TypeError, ValueError):
                continue
            accumulated[str(key)] = accumulated.get(str(key), 0.0) + contribution

        if signal.weight > 0 and title.embedding is not None:
            positives.append((title.embedding, signal.weight))
        weighted_snapshots.append((title.feature_snapshot, signal.weight))
        rated.append((signal.event_type, title.feature_snapshot))

        group = (signal.raw_weight, signal.title_id in imported)
        if (
            signal.event_type in EXPLAIN_ANCHOR_EVENT_TYPES
            and signal.raw_weight >= EXPLAIN_ANCHOR_MIN_WEIGHT
            and built[group] < MAX_ANCHORS
        ):
            built[group] += 1
            anchors.append(
                build_anchor_from_title(
                    title_id=title.id,
                    name=title.name,
                    event_type=signal.event_type,
                    weight=signal.raw_weight,
                    feature_snapshot=dict(title.feature_snapshot),
                    year=title.year,
                    display_names=title.display_names,
                )
            )

    for key, value in (import_overlay or {}).items():
        accumulated[key] = accumulated.get(key, 0.0) + float(value)

    clamped = {
        key: max(min(round(value, 4), FEATURE_CAP), -FEATURE_CAP)
        for key, value in accumulated.items()
        if abs(value) > FEATURE_MIN_ABS
    }
    return BuiltProfile(
        features=normalize_feature_families(clamped),
        vector=blend_vectors(positives),
        anchors=anchors,
        mix=taste_mix(weighted_snapshots),
        recurring=recurring_features(rated, import_overlay=import_overlay),
        imported=frozenset(str(title_id) for title_id in imported),
    )

"""The taste profile as the Account page, the taste file and its import see it."""

from __future__ import annotations

from collections import Counter
from collections.abc import Mapping
from dataclasses import dataclass
from typing import Any

from app.recommendation.explanations import (
    EXPLAIN_MEMORY_KEY,
    display_names_by_person,
    is_theme,
    keyword_label,
    person_label,
    strip_explain_memory,
)
from app.recommendation.recurring import RECURRING_KEY

# Durable sparse overlay applied after event recompute (survives clear/re-rate).
IMPORT_OVERLAY_KEY = "__import_overlay__"

# Soften imported weights so live ratings still dominate.
IMPORT_MERGE_SCALE = 0.65

# Keyword features are stored as "kw:<keyword>" (see recommendation.embeddings).
# "keyword:" was used by older exported snapshots; imports map it to "kw:".
_LEGACY_PREFIX_ALIASES = {"keyword:": "kw:"}

_ALLOWED_FEATURE_PREFIXES = (
    "person:director:",
    "person:writer:",
    "person:cast:",
    "genre:",
    "tone:",
    "kw:",
    "lang:",
    "country:",
    "decade:",
    "runtime:",
    "media:",
)


# How many of each kind the taste page lists, strongest first. With one limit for
# everything it read "English, United States, 2010s": the heaviest weights, and
# true of almost anyone.
_PAGE_LIMITS = {
    "genre:": 4,
    "person:director:": 3,
    "person:cast:": 3,
    "person:writer:": 2,
    "tone:": 3,
    "kw:": 4,
    "lang:": 3,
    "country:": 3,
    "decade:": 2,
    "runtime:": 1,
    "media:": 1,
}
# True of most films in the catalog, so it says nothing about one person.
_UNREMARKABLE = frozenset({"lang:en", "country:us", "media:movie", "runtime:medium"})


@dataclass(frozen=True)
class FeatureChip:
    key: str
    family: str
    label: str
    weight: float


_FAMILY_LABELS = {
    "genre:": "Genre",
    "person:director:": "Director",
    "person:writer:": "Writer",
    "person:cast:": "Cast",
    "tone:": "Tone",
    "kw:": "Theme",
    "lang:": "Language",
    "country:": "Country",
    "decade:": "Decade",
    "runtime:": "Runtime",
    "media:": "Format",
    "other:": "Other",
}


def feature_family_name(key: str) -> str:
    """Best-effort family key for display (mirrors embedding prefixes)."""
    prefixes = (
        "person:director:",
        "person:writer:",
        "person:cast:",
        "genre:",
        "tone:",
        "kw:",
        "lang:",
        "country:",
        "decade:",
        "runtime:",
        "media:",
    )
    for p in prefixes:
        if key.startswith(p):
            return p
    return "other:"


def humanize_feature_key(
    key: str, names: Mapping[str, str] | None = None
) -> tuple[str, str]:
    """Return (family_label, value_label) for a sparse feature key.

    ``names`` maps a lowercased person to how their name is really written.
    """
    fam = feature_family_name(key)
    family = _FAMILY_LABELS.get(fam, "Other")
    if fam == "other:":
        return family, key.replace(":", " · ").replace("_", " ").title()

    rest = key[len(fam) :].strip()
    if fam.startswith("person:"):
        return family, person_label(rest, (names or {}).get(rest)) if rest else key
    if fam == "kw:":
        return family, keyword_label(rest)
    if fam == "decade:":
        return family, rest if rest.endswith("s") else f"{rest}s"
    if fam == "lang:":
        return family, rest.upper() if len(rest) <= 3 else rest.title()
    value = rest.replace("_", " ").replace("-", " ").title()
    return family, value


def rank_features(
    features: Mapping[str, Any],
    *,
    positive: bool,
    limit: int | None = 8,
    names: Mapping[str, str] | None = None,
) -> list[FeatureChip]:
    scored: list[FeatureChip] = []
    for key, raw in features.items():
        try:
            weight = float(raw)
        except (TypeError, ValueError):
            continue
        if positive and weight <= 0:
            continue
        if not positive and weight >= 0:
            continue
        family_key = feature_family_name(key)
        family_label, value_label = humanize_feature_key(key, names)
        # Prefer value alone for genres; "Genre · Drama" is redundant in chips
        if family_key == "genre:":
            label = value_label
        else:
            label = f"{family_label}: {value_label}"
        scored.append(
            FeatureChip(
                key=key,
                family=family_key.rstrip(":"),
                label=label,
                weight=round(weight, 3),
            )
        )
    scored.sort(key=lambda c: abs(c.weight), reverse=True)
    return scored[:limit]


def summarize_profile_features(
    raw_features: dict[str, Any] | None,
    *,
    limit: int = 8,
) -> dict[str, Any]:
    """Build API payload fields from stored TasteProfile.features."""
    scoring, memory = strip_explain_memory(raw_features)
    likes = rank_features(scoring, positive=True, limit=limit)
    dislikes = rank_features(scoring, positive=False, limit=limit)
    anchors = memory.get("anchors") if isinstance(memory, dict) else None
    anchor_count = len(anchors) if isinstance(anchors, list) else 0
    overlay = {}
    if isinstance(raw_features, dict):
        raw_overlay = raw_features.get(IMPORT_OVERLAY_KEY)
        if isinstance(raw_overlay, dict):
            overlay = raw_overlay
    return {
        "likes": likes,
        "dislikes": dislikes,
        "anchor_count": anchor_count,
        "feature_count": len(scoring),
        "has_explain_memory": bool(memory) or EXPLAIN_MEMORY_KEY in (raw_features or {}),
        "anchors": anchors if isinstance(anchors, list) else [],
        "has_import_overlay": bool(overlay),
        "import_overlay_count": len(overlay),
    }


def recurring_chips(
    raw_features: dict[str, Any] | None,
) -> tuple[list[FeatureChip], list[FeatureChip]] | None:
    """What the taste page says: (keeps liking, usually doesn't like).

    Only what at least two rated titles share, a few of each kind, and nothing
    that is true of everyone. None for a profile saved before patterns were
    counted; it has them after the person's next rating.
    """
    recurring = (raw_features or {}).get(RECURRING_KEY)
    if not isinstance(recurring, dict):
        return None
    scoring, memory = strip_explain_memory(raw_features)
    names = display_names_by_person(None, memory.get("anchors") or [])

    def pick(side: str, *, positive: bool) -> list[FeatureChip]:
        shared = recurring.get(side) or {}
        ranked = rank_features(
            {k: w for k, w in scoring.items() if k in shared},
            positive=positive,
            limit=None,
            names=names,
        )
        chips: list[FeatureChip] = []
        listed: Counter[str] = Counter()
        for chip in ranked:
            family = f"{chip.family}:"
            value = chip.key.removeprefix(family)
            if chip.key.lower() in _UNREMARKABLE or (family == "kw:" and not is_theme(value)):
                continue
            # Someone who writes what they direct is named once.
            if family == "person:writer:" and f"person:director:{value}" in shared:
                continue
            if listed[family] < _PAGE_LIMITS.get(family, 0):
                listed[family] += 1
                chips.append(chip)
        return chips

    return pick("likes", positive=True), pick("dislikes", positive=False)


def extract_anchor_names(anchors: list[Any], *, limit: int = 12) -> list[dict[str, Any]]:
    """Public-safe anchor citations (title names only — no internal IDs)."""
    out: list[dict[str, Any]] = []
    for row in anchors[:limit]:
        if not isinstance(row, dict):
            continue
        name = row.get("name")
        if not name or not isinstance(name, str):
            continue
        entry: dict[str, Any] = {"name": name.strip()}
        year = row.get("year")
        if isinstance(year, int) and 1880 < year < 2100:
            entry["year"] = year
        out.append(entry)
    return out


def build_taste_export(
    *,
    profile_version: int,
    updated_at: Any,
    has_vector: bool,
    raw_features: dict[str, Any] | None,
    exported_at: str,
    chip_limit: int = 12,
) -> dict[str, Any]:
    """JSON-serializable snapshot for download / share (no dense embedding)."""
    summary = summarize_profile_features(raw_features, limit=chip_limit)
    likes = [
        {"key": c.key, "family": c.family, "label": c.label, "weight": c.weight}
        for c in summary["likes"]
    ]
    dislikes = [
        {"key": c.key, "family": c.family, "label": c.label, "weight": c.weight}
        for c in summary["dislikes"]
    ]
    anchors = extract_anchor_names(summary.get("anchors") or [])
    return {
        "schema": "cinetaste.taste_snapshot.v1",
        "exported_at": exported_at,
        "profile_version": int(profile_version or 0),
        "updated_at": updated_at.isoformat() if hasattr(updated_at, "isoformat") else updated_at,
        "has_vector": bool(has_vector),
        "feature_count": summary["feature_count"],
        "anchor_count": summary["anchor_count"],
        "likes": likes,
        "dislikes": dislikes,
        "anchors": anchors,
    }


def canonical_feature_key(key: str) -> str:
    """Map legacy prefixes in imported snapshots onto current feature keys."""
    for legacy, current in _LEGACY_PREFIX_ALIASES.items():
        if key.startswith(legacy):
            return current + key[len(legacy) :]
    return key


def is_allowed_feature_key(key: str) -> bool:
    if not key or key.startswith("__"):
        return False
    return any(key.startswith(p) for p in _ALLOWED_FEATURE_PREFIXES)


def merge_import_overlay(
    existing_overlay: dict[str, Any] | None,
    *,
    likes: list[dict[str, Any]],
    dislikes: list[dict[str, Any]],
    scale: float = IMPORT_MERGE_SCALE,
) -> dict[str, float]:
    """Merge snapshot chips into a durable import overlay map."""
    out: dict[str, float] = {}
    if existing_overlay:
        for k, v in existing_overlay.items():
            key = canonical_feature_key(str(k))
            if not is_allowed_feature_key(key):
                continue
            try:
                out[key] = float(v)
            except (TypeError, ValueError):
                continue

    def _add(rows: list[dict[str, Any]], *, expect_positive: bool) -> None:
        for row in rows:
            if not isinstance(row, dict):
                continue
            key = row.get("key")
            if not isinstance(key, str):
                continue
            key = canonical_feature_key(key)
            if not is_allowed_feature_key(key):
                continue
            try:
                weight = float(row.get("weight", 0))
            except (TypeError, ValueError):
                continue
            if expect_positive and weight <= 0:
                continue
            if not expect_positive and weight >= 0:
                continue
            out[key] = out.get(key, 0.0) + weight * scale

    _add(likes, expect_positive=True)
    _add(dislikes, expect_positive=False)
    # Cap so a re-import loop cannot explode the profile
    return {k: max(min(round(v, 4), 4.5), -4.5) for k, v in out.items() if abs(v) > 0.02}

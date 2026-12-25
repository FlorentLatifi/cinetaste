"""``cited``: the loved films a card's subtitle names, sent along with the words.

The card shows their posters, so the ids and the sentence must never disagree.
"""

from __future__ import annotations

import itertools
import re
from uuid import uuid4

import pytest

from app.api.schemas.titles import RecommendationItemOut
from app.application.recommendation_service import CitedFilm, RecommendationService
from app.infrastructure.db.models.catalog import Title
from app.recommendation.explanations import Reason, build_reasons
from app.recommendation.pipeline import RankedItem

_FIRST, _SECOND = "Paddington", "Stalker"


def _anchor(name: str, **shared: list[str]) -> dict:
    return {"title_id": f"id-{name}", "name": name, "weight": 1.55, "event_type": "rate_4"} | shared


def _named_in(sentence: str) -> list[str]:
    return [f"id-{name}" for name in re.findall(f"{_FIRST}|{_SECOND}", sentence)]


# What a title and the loved films can share: (feature, field on the loved film).
_LINKS = [
    ("tone:tense", "tones"),
    ("tone:something_new", "tones"),  # no plain word for it: the card falls back to the message
    ("kw:revenge", "keywords"),
    ("person:director:greta gerwig", "directors"),
    ("person:cast:song kang-ho", "cast"),
    ("person:writer:diablo cody", "writers"),
    ("lang:ko", "languages"),
    ("country:FR", "countries"),
    ("genre:drama", "genres"),
]


@pytest.mark.parametrize("use", [0, 1, 2])
def test_cited_is_exactly_the_films_the_sentence_names(use: int) -> None:
    kinds: set[str] = set()
    for size in (1, 2, 3):
        for links in itertools.combinations(_LINKS, size):
            for sharing in ((_FIRST,), (_SECOND,), (_FIRST, _SECOND)):
                features = {feature: 1.0 for feature, _field in links}
                shared: dict[str, list[str]] = {}
                for feature, field_name in links:
                    shared.setdefault(field_name, []).append(feature.split(":")[-1])
                anchors = [
                    _anchor(name, **(shared if name in sharing else {}))
                    for name in (_FIRST, _SECOND)
                ]
                reasons = build_reasons(
                    user_features=features,
                    explain_memory={"anchors": anchors},
                    title_name="Candidate",
                    title_extra={"feature_snapshot": features},
                    title_genres=["Drama"],
                    mood_uses={"tense": use, "genre:drama": use},
                )
                for reason in reasons:
                    sentence = reason.line or reason.message
                    assert reason.cited == _named_in(sentence), (reason.code, sentence, links)
                    if reason.cited:
                        kinds.add(reason.code)
    # Every kind of reason that can name a film was among them.
    assert kinds >= {
        "because_you_liked",
        "similar_language",
        "similar_origin",
        "shared_genre",
    }


@pytest.mark.parametrize(
    ("feature", "field_name", "code"),
    [
        ("tone:tense", "tones", "similar_style"),
        ("kw:revenge", "keywords", "similar_themes"),
        ("person:director:greta gerwig", "directors", "same_director"),
        ("person:cast:song kang-ho", "cast", "similar_cast"),
    ],
)
def test_a_film_too_lightly_liked_to_lead_is_still_cited(
    feature: str, field_name: str, code: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The later reasons lead only when no loved film matches first; they cite too."""
    monkeypatch.setattr("app.recommendation.explanations.match_anchors", lambda *a, **k: [])
    reasons = build_reasons(
        user_features={feature: 1.0},
        explain_memory={
            "anchors": [
                _anchor(name, **{field_name: [feature.split(":")[-1]]})
                for name in (_FIRST, _SECOND)
            ]
        },
        title_name="Candidate",
        title_extra={"feature_snapshot": {feature: 1.0}},
        title_genres=[],
    )
    reason = next(r for r in reasons if r.code == code)
    assert reason.cited == [f"id-{_FIRST}", f"id-{_SECOND}"] == _named_in(reason.line)


def test_a_reason_that_names_no_film_cites_none() -> None:
    reasons = build_reasons(
        user_features={"kw:revenge": 1.0},
        explain_memory={"anchors": []},
        title_name="Candidate",
        title_extra={"feature_snapshot": {"kw:revenge": 1.0}},
        title_genres=["Drama"],
    )
    assert [r.cited for r in reasons] == [[]]


def _title() -> Title:
    return Title(
        id=uuid4(),
        media_type="movie",
        name="Candidate",
        popularity=1.0,
        vote_average=7.0,
        genres=[],
    )


def _ranked(*cited: str) -> RankedItem:
    lead = Reason(code="because_you_liked", message="m", line="L.", cited=list(cited))
    second = Reason(code="similar_cast", message="n", line="N.", cited=["another film"])
    return RankedItem(title_id=uuid4(), score=0.5, reasons=[lead, second])


def test_the_answer_has_the_films_in_the_order_the_sentence_names_them() -> None:
    first, second = uuid4(), uuid4()
    films = {
        str(second): CitedFilm(second, "Arrival", None),
        str(first): CitedFilm(first, "Dune", "/dune.jpg"),
    }
    out = RecommendationItemOut.from_ranked(_title(), _ranked(str(first), str(second)), films)
    assert [film.model_dump() for film in out.cited] == [
        {"id": first, "name": "Dune", "poster_path": "/dune.jpg"},
        {"id": second, "name": "Arrival", "poster_path": None},
    ]


def test_a_cited_film_that_left_the_catalog_is_left_out() -> None:
    out = RecommendationItemOut.from_ranked(_title(), _ranked(str(uuid4())), films={})
    assert out.cited == []
    assert out.subtitle == "L."


def test_the_cache_keeps_only_the_ids() -> None:
    [stored] = RecommendationService.slate_payload([_ranked("film-id")])
    assert stored["cited"] == ["film-id"]

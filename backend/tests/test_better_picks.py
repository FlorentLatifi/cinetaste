"""What a person notices about their picks: the right film first, no odd ones, honest reasons.

Seen in the December 2026 launch review: exploration offered children's films to people
who never liked one, sequels came before their first film, one of several loved films got
no card at all, and reasons repeated themselves or said things true of most films.
"""

from __future__ import annotations

from datetime import UTC, date, datetime
from uuid import UUID, uuid4

import pytest

from app.application.catalog_discovery import REGION_LANGUAGES
from app.domain.taste_signals import SIGNAL_POLICIES, EffectiveSignal
from app.recommendation.embeddings import PersonSignal
from app.recommendation.explanations import (
    _LANGUAGE_NAMES,
    build_anchor_from_title,
    build_reasons,
    lead_match,
    match_anchors,
)
from app.recommendation.franchises import STORY_MAX_FILMS, story_order, waiting_sequels
from app.recommendation.pipeline import (
    EXPLORATION_MIN_FIT,
    RankedItem,
    gem_boost,
    made_for_kids,
    primary_genre,
    rank_titles,
    trusted_rating,
)
from app.recommendation.profile import BuiltProfile, ProfileTitle, build_profile
from tests.conftest import FakeTitle


def _profile(loved: list[FakeTitle]) -> BuiltProfile:
    weight = SIGNAL_POLICIES["rate_4"].weight
    now = datetime.now(UTC)
    signals = [
        EffectiveSignal(
            title_id=t.id, event_type="rate_4", weight=weight, raw_weight=weight, created_at=now
        )
        for t in loved
    ]
    return build_profile(
        signals,
        {
            t.id: ProfileTitle(
                id=t.id,
                name=t.name,
                year=t.release_year,
                feature_snapshot=t.extra["feature_snapshot"],
                embedding=t.embedding,
            )
            for t in loved
        },
    )


def _rank(
    catalog: list[FakeTitle], loved: list[FakeTitle], *, slate: int = 20, **kw
) -> list[RankedItem]:  # noqa: ANN003
    built = _profile(loved)
    return rank_titles(
        user_vector=built.vector,
        user_features=built.features_with_memory(),
        titles=catalog,
        exclude_ids={t.id for t in loved},
        slate_size=slate,
        mmr_lambda=0.8,
        **kw,
    )


def _thrillers(n: int, start: int = 0) -> list[FakeTitle]:
    genres = ["Thriller", "Crime", "Mystery", "Drama"]
    return [
        FakeTitle(
            name=f"Case {i}",
            genres=[genres[i % 4]],
            keywords=["detective", "serial killer"],
            people=[PersonSignal(f"Case Director {i}", "director")],
            vote_average=7.4,
            popularity=20.0 + i,
        )
        for i in range(start, start + n)
    ]


# ------------------------------------------------------------- children's films


def test_a_childrens_film_is_a_family_cartoon_or_family_first() -> None:
    assert made_for_kids(FakeTitle(name="Toy Story", genres=["Animation", "Comedy", "Family"]))
    assert made_for_kids(FakeTitle(name="Paddington", genres=["Family", "Comedy"]))
    assert made_for_kids(FakeTitle(name="Bluey", genres=["Kids"], media_type="tv"))
    # TMDb tags these Family too, but nobody would call them children's films.
    assert not made_for_kids(
        FakeTitle(name="It's a Wonderful Life", genres=["Drama", "Family", "Fantasy"])
    )
    assert not made_for_kids(FakeTitle(name="Akira", genres=["Animation", "Science Fiction"]))


def _catalog_with_cartoons() -> list[FakeTitle]:
    cartoons = [
        FakeTitle(
            name=f"Cartoon {i}",
            genres=["Animation", "Family"],
            keywords=["detective"],  # shares a theme with every loved film
            people=[PersonSignal(f"Cartoon Director {i}", "director")],
            vote_average=8.2,
            popularity=90.0,
        )
        for i in range(10)
    ]
    return cartoons + _thrillers(80)


def test_no_childrens_film_for_someone_who_never_liked_one() -> None:
    catalog = _catalog_with_cartoons()
    ranked = _rank(catalog, _thrillers(3, start=500))
    by_id = {t.id: t for t in catalog}
    assert len(ranked) == 20
    assert not [by_id[r.title_id].name for r in ranked if made_for_kids(by_id[r.title_id])]


def test_one_liked_family_film_brings_childrens_films_back() -> None:
    catalog = _catalog_with_cartoons()
    loved = [
        *_thrillers(3, start=500),
        FakeTitle(name="Loved Cartoon", genres=["Animation", "Family"], keywords=["toys"]),
    ]
    by_id = {t.id: t for t in catalog}
    assert any(made_for_kids(by_id[r.title_id]) for r in _rank(catalog, loved))


def test_childrens_films_still_fill_a_slate_nothing_else_can() -> None:
    catalog = _catalog_with_cartoons()[:16]  # ten cartoons, six thrillers
    assert len(_rank(catalog, _thrillers(3, start=500), slate=16)) == 16


# --------------------------------------------------------------- franchise order


def _saga(n: int, collection: int = 7) -> tuple[list[FakeTitle], dict[int, tuple[UUID, ...]]]:
    films = []
    for i in range(1, n + 1):
        film = FakeTitle(
            name=f"Saga {i}",
            genres=["Thriller"],
            keywords=["wizard school", "prophecy"],
            people=[PersonSignal(f"Saga Director {i}", "director")],
            release_year=2000 + i,
            vote_average=7.0 + i * 0.1,  # later parts score better
            popularity=50.0 + i,
        )
        film.extra["collection"] = {"id": collection, "name": "Saga"}
        films.append(film)
    return films, story_order((collection, date(f.release_year, 1, 1), f.id) for f in films)


@pytest.mark.parametrize(("seen", "expected"), [(0, "Saga 1"), (1, "Saga 2"), (3, "Saga 4")])
def test_the_next_film_of_a_story_is_the_one_offered(seen: int, expected: str) -> None:
    films, stories = _saga(4)
    watched = {f.id for f in films[:seen]}
    left = films[seen:]
    held_back = waiting_sequels(left, stories, watched)
    assert {f.name for f in left if f.id not in held_back} == {expected}

    # Every part is a better match than anything else in the catalog.
    loved = [
        FakeTitle(name=f"Loved {i}", genres=["Thriller"], keywords=["wizard school", "prophecy"])
        for i in range(3)
    ]
    catalog = [*left, *_thrillers(60)]
    names = {t.id: t.name for t in catalog}
    ranked = _rank(catalog, loved, held_back=held_back)
    assert [n for r in ranked if (n := names[r.title_id]).startswith("Saga")] == [expected]


def test_a_sequel_waits_even_when_the_first_film_is_not_a_candidate() -> None:
    films, stories = _saga(3)
    assert waiting_sequels(films[1:], stories, seen=set()) == {films[1].id, films[2].id}


def test_loose_series_and_single_films_have_no_order() -> None:
    films, stories = _saga(STORY_MAX_FILMS + 1)  # James Bond: start anywhere
    assert stories == {}
    assert waiting_sequels(films, stories, seen=set()) == frozenset()
    alone, stories = _saga(1)
    assert stories == {} and waiting_sequels(alone, stories, seen=set()) == frozenset()


def test_parts_released_in_one_year_go_by_date_and_in_one_day_by_arrival() -> None:
    first, second, third = sorted((uuid4() for _ in range(3)), reverse=True)  # ids must not decide
    rows = [
        (1, date(2003, 11, 5), third),
        (1, date(1999, 3, 31), first),
        (1, date(2003, 5, 15), second),
    ]
    assert story_order(rows) == {1: (first, second, third)}
    same_day = [(1, date(2003, 5, 15), i) for i in (first, second, third)]
    assert story_order(same_day) == {1: (first, second, third)}


def test_a_film_the_story_does_not_know_is_not_held_back() -> None:
    """No release date in the catalog: it cannot be placed, so it is left alone."""
    films, stories = _saga(2)
    undated = FakeTitle(name="Saga ?", genres=["Thriller"])
    undated.extra["collection"] = {"id": 7}
    assert undated.id not in waiting_sequels([undated], stories, seen=set())


# ------------------------------------------------------------------ loved films


def _outvoted_taste() -> tuple[list[FakeTitle], list[FakeTitle]]:
    """Four loved thrillers and one loved musical, in a catalog mostly of thrillers."""
    musicals = [
        FakeTitle(
            name=f"Musical {i}",
            genres=["Music"],
            keywords=["jazz", "musician"],
            people=[PersonSignal(f"Musical Director {i}", "director")],
            vote_average=7.3,
            popularity=5.0,
        )
        for i in range(4)
    ]
    loved = [
        *_thrillers(4, start=500),
        FakeTitle(name="Whiplash", genres=["Music"], keywords=["jazz", "musician", "drums"]),
    ]
    return musicals + _thrillers(120), loved


def test_every_loved_film_is_named_on_a_card() -> None:
    catalog, loved = _outvoted_taste()
    ranked = _rank(catalog, loved, exploration_slots=0)
    named = {
        n for r in ranked for reason in r.reasons for n in reason.evidence.get("liked_titles") or []
    }
    assert "Whiplash" in named
    assert len(ranked) == len({r.title_id for r in ranked}) == 20


def test_covering_loved_films_keeps_the_best_match_first_and_the_caps() -> None:
    catalog, loved = _outvoted_taste()
    ranked = _rank(catalog, loved, exploration_slots=0)
    by_id = {t.id: t for t in catalog}
    assert ranked[0].score == max(r.score for r in ranked)
    genres = [primary_genre(by_id[r.title_id]) for r in ranked]
    assert max(genres.count(g) for g in set(genres)) <= 8  # genre_cap_for(20)


# ------------------------------------------------------------------ exploration


def test_only_a_genre_new_to_the_slate_is_called_a_stretch() -> None:
    war_films = [
        FakeTitle(
            name=f"War {i}",
            genres=["War"],
            keywords=["detective"],
            people=[PersonSignal(f"War Director {i}", "director")],
            vote_average=8.0,
            popularity=3.0,
        )
        for i in range(3)
    ]
    catalog = war_films + _thrillers(60)
    by_id = {t.id: t for t in catalog}
    ranked = _rank(catalog, _thrillers(3, start=500), exploration_slots=3)
    stretches = [
        by_id[r.title_id] for r in ranked if any(reason.code == "discovery" for reason in r.reasons)
    ]
    assert [primary_genre(t) for t in stretches] == ["war"]


def test_a_stretch_still_has_to_fit_the_person() -> None:
    """Well rated and unlike anything they chose is unrelated, not a discovery."""
    unrelated = [
        FakeTitle(
            name=f"Cooking {i}",
            genres=["Documentary"],
            keywords=["cooking"],
            people=[PersonSignal(f"Chef {i}", "director")],
            original_language="fr",
            countries=["FR"],
            vote_average=9.0,
            popularity=1.0,
        )
        for i in range(5)
    ]
    catalog = unrelated + _thrillers(30)
    ranked = _rank(catalog, _thrillers(3, start=500), exploration_slots=3)
    by_id = {t.id: t.name for t in catalog}
    scores = sorted(r.score for r in ranked)
    assert not [n for r in ranked if (n := by_id[r.title_id]).startswith("Cooking")]
    assert scores[0] >= EXPLORATION_MIN_FIT * scores[len(scores) // 2]


def test_a_rating_from_few_people_counts_for_less() -> None:
    assert trusted_rating(9.0, 10) < trusted_rating(7.6, 5000)
    assert trusted_rating(7.4, 50_000) == pytest.approx(7.4, abs=0.01)
    assert trusted_rating(7.4, None) == 7.4  # unknown is not "nobody voted"
    # 7.9 from 60 people is not yet a hidden gem; 7.9 from 900 is.
    assert gem_boost(7.9, popularity_pct=0.1, vote_count_pct=0.2, vote_count=60) == 0.0
    assert gem_boost(7.9, popularity_pct=0.1, vote_count_pct=0.2, vote_count=900) > 0


# ---------------------------------------------------------------------- reasons


def _anchor(name: str, **features: float) -> dict:
    snapshot = {k.replace("__", ":").replace("_", " "): v for k, v in features.items()}
    return build_anchor_from_title(
        title_id=uuid4(), name=name, event_type="rate_4", weight=1.55, feature_snapshot=snapshot
    )


def _reasons(user: dict[str, float], title: dict[str, float], anchors: list[dict]) -> list:
    return build_reasons(
        user_features=user,
        explain_memory={"anchors": anchors},
        title_name="Candidate",
        title_extra={"feature_snapshot": title},
        title_genres=["Crime"],
    )


def test_a_second_reason_never_repeats_the_first() -> None:
    title = {"genre:crime": 1.0, "tone:stylish": 1.0, "kw:heist": 1.0}
    [only] = _reasons(title, title, [_anchor("Heat", kw__heist=1.0, tone__stylish=1.0)])
    assert "heist" in only.message and "stylish" in only.message


def test_reasons_leave_out_what_is_true_of_most_films() -> None:
    title = {
        "genre:crime": 1.0,
        "kw:heist": 1.0,
        "country:US": 0.8,
        "lang:en": 0.8,
        "decade:1990": 0.9,
    }
    text = " ".join(r.message for r in _reasons(title, title, [_anchor("Heat", kw__heist=1.0)]))
    for filler in ("American", "English", "1990", "center of your taste", "vein"):
        assert filler not in text


@pytest.mark.parametrize("code", REGION_LANGUAGES)
def test_a_film_from_the_region_can_be_explained_by_its_language(code: str) -> None:
    """The catalog fetches these on purpose, so a reason has to have a word for them."""
    title = {"genre:drama": 1.0, f"lang:{code}": 0.8}
    anchor = _anchor("Before the Rain", **{f"lang__{code}": 0.8})
    text = " ".join(r.message for r in _reasons(title, title, [anchor]))
    assert f"In {_LANGUAGE_NAMES[code]}, like Before the Rain" in text


def test_a_mood_tag_or_a_format_is_not_a_shared_theme() -> None:
    tags = {
        "kw:appreciative": 1.0,
        "kw:black and white": 1.0,
        "kw:based on comic": 1.0,
        "kw:frightened": 1.0,
    }
    title = {"genre:crime": 1.0, **tags}
    anchor = build_anchor_from_title(
        title_id=uuid4(), name="Heat", event_type="rate_4", weight=1.55, feature_snapshot=title
    )
    text = " ".join(r.message for r in _reasons(title, title, [anchor]))
    assert not any(tag.removeprefix("kw:") in text for tag in tags)
    assert "Heat" in text  # falls back to the genre they share


def test_two_films_are_named_only_for_what_both_share() -> None:
    extra = {"feature_snapshot": {"genre:crime": 1.0, "kw:heist": 1.0, "kw:prison": 1.0}}
    heat = _anchor("Heat", kw__heist=1.0)
    ronin = _anchor("Ronin", kw__heist=1.0)
    papillon = _anchor("Papillon", kw__prison=1.0)

    both = lead_match(match_anchors([heat, ronin], extra))
    assert both is not None
    assert [f["name"] for f in both.films] == ["Heat", "Ronin"]
    assert both.overlap["keywords"] == ["heist"]

    one = lead_match(match_anchors([heat, papillon], extra))
    assert one is not None and [f["name"] for f in one.films] == ["Heat"]
    assert lead_match([]) is None


def test_places_are_written_as_places() -> None:
    from app.recommendation.explanations import keyword_label

    assert keyword_label("washington dc, usa") == "Washington DC, USA"
    assert keyword_label("new orleans, louisiana") == "New Orleans, Louisiana"
    assert keyword_label("nazi") == "Nazi"

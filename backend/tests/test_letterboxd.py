"""Reading a Letterboxd export: stars, names, years, and who keeps a title."""

from __future__ import annotations

from uuid import UUID, uuid4

import pytest

from app.domain.letterboxd import (
    CatalogEntry,
    CatalogIndex,
    RatingRow,
    event_for_stars,
    match_ratings,
    normalize_title,
)
from app.recommendation.explanations import EXPLAIN_MEMORY_KEY, merge_explain_memory


def entry(
    name: str,
    year: int | None,
    *,
    original: str | None = None,
    media: str = "movie",
    votes: int = 100,
) -> CatalogEntry:
    return CatalogEntry(uuid4(), name, original, year, media, votes)


@pytest.mark.parametrize(
    ("stars", "event"),
    [
        (0.5, "rate_1"),
        (2.0, "rate_1"),
        (2.5, "mid"),
        (3.0, "mid"),
        (3.5, "rate_2"),
        (4.0, "rate_3"),
        (4.5, "rate_4"),
        (5.0, "rate_4"),
    ],
)
def test_stars_become_the_products_own_scale(stars: float, event: str) -> None:
    assert event_for_stars(stars) == event


@pytest.mark.parametrize(
    ("one", "other"),
    [
        ("Amélie", "amelie"),
        ("WALL·E", "Wall-E"),
        ("Schindler’s List", "Schindler's List"),
        ("Fast & Furious", "Fast and Furious"),
        ("  Se7en: ", "SE7EN"),
    ],
)
def test_names_agree_despite_case_accents_and_punctuation(one: str, other: str) -> None:
    assert normalize_title(one) == normalize_title(other)


def test_other_scripts_keep_the_marks_that_change_a_word() -> None:
    assert normalize_title("が") != normalize_title("か")
    assert normalize_title("七人の侍") == "七人の侍"
    assert normalize_title("!!!") == ""


def test_the_year_may_be_one_off_but_the_exact_one_wins() -> None:
    old, new = entry("The Thing", 1982), entry("The Thing", 2011)
    near = entry("Dune", 2021)
    exact = entry("Dune", 2020, votes=1)
    index = CatalogIndex([old, new, near, exact])

    assert index.find("the thing", 2011) == (new, 0)
    assert index.find("The Thing", 1983) == (old, 1)
    assert index.find("The Thing", 1990) is None
    assert index.find("Dune", 2020) == (exact, 0)


def test_a_film_wins_over_a_series_and_a_series_matches_alone() -> None:
    film = entry("Fargo", 1996, votes=10)
    series = entry("Fargo", 1996, media="tv", votes=10_000)
    lone = entry("Chernobyl", 2019, media="tv")
    index = CatalogIndex([series, film, lone])

    assert index.find("Fargo", 1996) == (film, 0)
    assert index.find("Chernobyl", 2019) == (lone, 0)


def test_among_equals_the_name_beats_the_original_name_then_the_better_known() -> None:
    renamed = entry("Another", 2000, original="Twin", votes=10_000)
    named = entry("Twin", 2000, votes=1)
    bigger = entry("Pair", 2000, votes=500)
    smaller = entry("Pair", 2000, votes=5)
    index = CatalogIndex([renamed, named, smaller, bigger])

    assert index.find("Twin", 2000) == (named, 0)
    assert index.find("Pair", 2000) == (bigger, 0)
    assert index.find("Another", 2000) == (renamed, 0)


def test_the_original_name_finds_a_film_listed_under_its_translation() -> None:
    spirited = entry("Spirited Away", 2001, original="千と千尋の神隠し")
    index = CatalogIndex([spirited])

    assert index.find("千と千尋の神隠し", 2001) == (spirited, 0)


def test_without_a_year_only_an_unshared_name_matches() -> None:
    once = entry("Heat", 1995)
    index = CatalogIndex([once, entry("Halloween", 1978), entry("Halloween", 2018)])

    assert index.find("Heat", None) == (once, 0)
    assert index.find("Halloween", None) is None
    assert index.find("Unknown", None) is None


def test_two_rows_never_rate_one_title_twice() -> None:
    film = entry("Alien", 1979)
    index = CatalogIndex([film])
    first = RatingRow("Alien", 1979, 3.0)
    again = RatingRow("alien", 1979, 5.0)
    neighbour = RatingRow("Alien", 1980, 1.0)
    missing = RatingRow("Nope", 2022, 4.0)

    result = match_ratings([neighbour, first, again, missing], index)

    # The later of two identical rows is the current opinion; the row a year
    # off is some other film the catalog lacks.
    assert result.matched == {film.id: again}
    assert result.repeated == 1
    assert result.not_found == [neighbour, missing]


def _anchor(name: str, weight: float) -> dict[str, object]:
    return {"title_id": str(UUID(int=hash(name) % (1 << 64))), "name": name, "weight": weight}


def _names(features: dict) -> list[str]:
    return [a["name"] for a in features[EXPLAIN_MEMORY_KEY]["anchors"]]


def test_equal_films_rated_here_and_imported_take_turns() -> None:
    # Newest first, as build_profile orders them: the import is the newer.
    imported = [_anchor(f"imp{i}", 1.55) for i in range(20)]
    here = [_anchor(f"here{i}", 1.55) for i in range(3)]

    names = _names(
        merge_explain_memory(
            {}, [*imported, *here], imported={str(a["title_id"]) for a in imported}
        )
    )

    assert names[:7] == ["here0", "imp0", "here1", "imp1", "here2", "imp2", "imp3"]
    assert len(names) == 16


def test_strength_still_comes_first_and_without_an_import_nothing_moves() -> None:
    anchors = [_anchor("good", 1.0), _anchor("loved", 1.55), _anchor("also good", 1.0)]

    assert _names(merge_explain_memory({}, anchors)) == ["loved", "good", "also good"]
    assert _names(merge_explain_memory({}, anchors, imported={str(anchors[0]["title_id"])})) == [
        "loved",
        "also good",
        "good",
    ]

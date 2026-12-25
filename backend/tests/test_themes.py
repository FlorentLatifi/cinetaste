"""What a reason says two films share: which keyword, and in which words.

Ranking never reads any of this, and the last test here holds it to that.
"""

from __future__ import annotations

from uuid import uuid4

import pytest

from app.recommendation import themes
from app.recommendation.explanations import Reason, build_anchor_from_title, build_reasons
from tests.test_better_picks import _profile, _rank, _thrillers


def _loved(name: str, features: dict[str, float]) -> dict:
    return build_anchor_from_title(
        title_id=uuid4(), name=name, event_type="rate_4", weight=1.55, feature_snapshot=features
    )


def _first(
    loved: list[dict],
    features: dict[str, float],
    *,
    counts: dict[str, int] | None = None,
    user: dict[str, float] | None = None,
    overused: frozenset[str] = frozenset(),
) -> Reason:
    return build_reasons(
        user_features=user or features,
        explain_memory={"anchors": loved},
        title_name="Candidate",
        title_extra={"feature_snapshot": features},
        title_genres=["Drama"],
        theme_counts=counts,
        overused_keywords=overused,
    )[0]


def _keywords(*names: str) -> dict[str, float]:
    return {f"kw:{name}": 0.9 for name in names}


def _line(film: str, *keywords: str, counts: dict[str, int] | None = None) -> str:
    features = _keywords(*keywords)
    return _first([_loved(film, features)], features, counts=counts).line


# ------------------------------------------------------------- which theme is named


def test_the_rarest_theme_is_named_first() -> None:
    counts = {"revenge": 116, "drugs": 40, "wormhole": 3}
    assert _line("Interstellar", "drugs", "revenge", "wormhole", counts=counts) == (
        "Because you loved Interstellar.\nSame themes: wormhole and drugs."
    )


def test_a_theme_the_catalog_has_once_counts_as_the_rarest() -> None:
    assert _line("Dune", "revenge", "sandworm", "ecology", counts={"revenge": 116}) == (
        "Because you loved Dune.\nSame themes: sandworm and ecology."
    )


def test_a_theme_beyond_the_first_eight_keywords_is_found() -> None:
    """ "A theme you tend to like: Paris, France": the film that brought it had it ninth."""
    first_eight = [f"label {n}" for n in range(8)]
    loved = _loved("Amélie", _keywords(*first_eight, "waitress"))
    reason = _first([loved], _keywords("waitress"))
    assert reason.line == "Because you loved Amélie.\nSame theme: waitresses."
    assert reason.cited == [loved["title_id"]]


def test_a_profile_from_before_still_names_what_it_kept() -> None:
    loved = _loved("Oldboy", _keywords("revenge"))
    del loved["themes"]
    assert _first([loved], _keywords("revenge")).line == (
        "Because you loved Oldboy.\nSame theme: revenge."
    )


def test_two_films_are_named_only_for_a_theme_both_have() -> None:
    features = _keywords("revenge", "hypnosis", "prison")
    both = [
        _loved("Oldboy", _keywords("revenge", "hypnosis")),
        _loved("Papillon", _keywords("revenge", "prison")),
    ]
    reason = _first(both, features, counts={"revenge": 116, "hypnosis": 5, "prison": 58})
    if len(reason.cited) == 2:
        assert reason.line.endswith("Same theme: revenge.")
    else:
        assert "Papillon" not in reason.line or "hypnosis" not in reason.line


@pytest.mark.parametrize(
    "keyword",
    [
        "fight",  # Fight Club and Little Big Man
        "hero",  # Schindler's List and Fury
        "aftercreditsstinger",
        "woman director",
        "marvel cinematic universe (mcu)",
        "suicide",
        "death of father",
        "rape",
        "tribal chief shaman relationship",
        "eiffel tower, paris",
    ],
)
def test_some_labels_are_never_said(keyword: str) -> None:
    features = {**_keywords(keyword), "genre:drama": 1.0}
    reason = _first([_loved("Fight Club", features)], features)
    assert reason.line == "A drama, like Fight Club."
    assert keyword not in reason.message


# ----------------------------------------------------------------- in which words


@pytest.mark.parametrize(
    ("keyword", "words"),
    [
        ("neighbor neighbor relationship", "neighbors"),
        ("artificial intelligence (a.i.)", "artificial intelligence"),
        ("father daughter relationship", "a father and daughter"),
        ("gangster", "gangsters"),
        ("spy", "spies"),
        ("witch", "witches"),
        ("central intelligence agency (cia)", "the CIA"),
        ("gay theme", "being gay"),
        ("black lgbt", "Black LGBTQ lives"),
        ("world war ii", "World War II"),
        ("dystopia", "dystopia"),
    ],
)
def test_a_label_becomes_words_a_person_would_use(keyword: str, words: str) -> None:
    assert _line("Her", keyword) == f"Because you loved Her.\nSame theme: {words}."


@pytest.mark.parametrize(
    ("one", "other"),
    [
        ("gay theme", "lgbt"),
        ("neo-noir", "film noir"),
        ("space travel", "space station"),
        ("space travel", "spacecraft"),
        ("alien contact", "extraterrestrial technology"),
        ("nazi", "national socialism"),
        ("racist", "racism"),
    ],
)
def test_two_labels_for_one_thing_are_said_once(one: str, other: str) -> None:
    assert "Same theme:" in _line("Moonlight", one, other)
    assert "Same theme:" in _line("Moonlight", other, one)


def test_two_different_themes_are_both_said() -> None:
    assert _line("Whiplash", "ambition", "jazz").endswith("Same themes: ambition and jazz.")


def test_one_theme_stays_when_two_are_too_long() -> None:
    line = _line(
        "Eternal Sunshine of the Spotless Mind", "post-apocalyptic future", "man vs machine"
    )
    assert line == (
        "Because you loved Eternal Sunshine of the Spotless Mind.\n"
        "Same theme: life after the apocalypse."
    )


# ------------------------------------------------------------------------- places


@pytest.mark.parametrize(
    ("keyword", "place"),
    [
        ("paris, france", "Paris"),
        ("new york city", "New York"),
        ("manhattan, new york city", "Manhattan"),
        ("kobe, hyōgo, japan", "Kobe"),
        ("mumbai (bombay), india", "Mumbai"),
        ("rio de janeiro", "Rio de Janeiro"),
        ("california", "California"),
        ("south korea", "South Korea"),
        ("united states of america (usa)", None),
        ("dystopia", None),
        ("myths, legends or folklore", None),
    ],
)
def test_places_are_told_from_themes(keyword: str, place: str | None) -> None:
    found = themes.place_of(keyword)
    assert (found.name if found else None) == place


def test_a_place_is_where_a_film_is_set_not_a_theme() -> None:
    assert _line("Amélie", "paris, france") == "Set in Paris, like Amélie."


def test_a_theme_says_more_than_a_place() -> None:
    assert _line("Amélie", "paris, france", "waitress") == (
        "Because you loved Amélie.\nSame theme: waitresses."
    )


def test_a_place_says_more_than_a_mood() -> None:
    features = {**_keywords("paris, france"), "tone:whimsical": 1.0}
    assert _first([_loved("Amélie", features)], features).line == "Set in Paris, like Amélie."


def test_two_films_made_in_one_country_are_its_cinema() -> None:
    """ "Because you loved Parasite. Same theme: South Korea." (*1987*)"""
    korean = {**_keywords("south korea"), "country:KR": 0.5, "lang:ko": 0.5}
    parasite = _loved("Parasite", korean)
    assert _first([parasite], korean).line == "Korean cinema, like Parasite."
    # Filmed there by someone else: a setting, not that country's cinema.
    visitor = {**_keywords("south korea"), "country:US": 0.5, "lang:en": 0.5}
    assert _first([parasite], visitor).line == "Set in South Korea, like Parasite."


# ------------------------------------------------------------------------ the order


def test_a_theme_with_its_film_comes_before_a_taste_in_general() -> None:
    """The mood and the genre fit, but only the theme leads back to a film."""
    first_eight = [f"label {n}" for n in range(8)]
    loved = _loved("Her", _keywords(*first_eight, "loneliness"))
    title = {**_keywords("loneliness"), "tone:dark": 1.0, "genre:drama": 1.0}
    reason = _first([loved], title, user={**title, **_keywords(*first_eight)})
    assert reason.line == "Because you loved Her.\nSame theme: loneliness."


def test_an_overused_theme_gives_way_to_another_films() -> None:
    first_eight = [f"label {n}" for n in range(8)]
    matrix = _loved("The Matrix", _keywords(*first_eight, "dystopia"))
    her = _loved("Her", _keywords(*first_eight, "loneliness"))
    reason = _first(
        [matrix, her],
        _keywords("dystopia", "loneliness"),
        counts={"dystopia": 2, "loneliness": 22},
        overused=frozenset({"dystopia"}),
    )
    assert reason.line == "Because you loved Her.\nSame theme: loneliness."


# ------------------------------------------------------------------ only the words


def test_the_counts_change_the_words_and_never_the_order_or_the_scores() -> None:
    catalog = _thrillers(60)
    loved, rest = catalog[:3], catalog[3:]
    assert _profile(loved).anchors
    plain = _rank(rest, loved)
    counted = _rank(rest, loved, theme_counts={"detective": 67, "serial killer": 51})
    assert [(i.title_id, i.score) for i in counted] == [(i.title_id, i.score) for i in plain]
    assert [i.reasons[0].line for i in counted] != [i.reasons[0].line for i in plain]


def test_a_theme_the_person_has_turned_against_is_not_a_reason() -> None:
    """One loved film has it, but they disliked most others that do."""
    first_eight = [f"label {n}" for n in range(8)]
    loved = _loved("Heat", _keywords(*first_eight, "heist"))
    title = {**_keywords("heist"), "genre:drama": 1.0}
    reason = _first([loved], title, user={"kw:heist": -1.2, "genre:drama": 1.0})
    assert "heist" not in f"{reason.line} {reason.message}"


@pytest.mark.parametrize(
    "keyword", ["techniscope", "metrocolor", "matter of fact", "tale", "short flims by pixar"]
)
def test_a_rare_label_that_says_nothing_never_comes_before_a_theme(keyword: str) -> None:
    line = _line("Django", "revenge", keyword, counts={"revenge": 116, keyword: 2})
    assert line == "Because you loved Django.\nSame theme: revenge."


@pytest.mark.parametrize(
    "keyword",
    [
        "father murder",
        "terminal cancer",
        "wrongful imprisonment",
        "masturbation",
        "deaf-mute",
        "transsexual",
        "child kidnapping",
    ],
)
def test_what_happens_in_the_film_and_unkind_labels_stay_unsaid(keyword: str) -> None:
    features = {**_keywords(keyword), "genre:drama": 1.0}
    reason = _first([_loved("Prisoners", features)], features)
    assert reason.line == "A drama, like Prisoners."
    assert keyword not in reason.message


@pytest.mark.parametrize(
    ("keyword", "words"), [("superhero", "superheroes"), ("werewolf", "werewolves")]
)
def test_an_irregular_plural_is_spelled_right(keyword: str, words: str) -> None:
    assert _line("Logan", keyword) == f"Because you loved Logan.\nSame theme: {words}."

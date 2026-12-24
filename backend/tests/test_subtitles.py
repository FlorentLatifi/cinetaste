"""The reason on a card is a subtitle: short, whole sentences, always true.

``subtitles`` holds the wording; ``explanations`` decides what to name. The
sweep at the end runs the two together over many combinations and reads every
line the way a person would.
"""

from __future__ import annotations

import itertools
import re

import pytest

from app.recommendation import subtitles
from app.recommendation.explanations import build_reasons


def test_same_director_names_the_film_and_the_director() -> None:
    assert (
        subtitles.same_director("loved", ["Parasite"], "Bong Joon Ho")
        == "Because you loved Parasite. Same director, Bong Joon Ho."
    )
    assert (
        subtitles.same_director("liked", ["Dune", "Arrival"], "Denis Villeneuve")
        == "You liked Dune and Arrival. This is also by Denis Villeneuve."
    )


@pytest.mark.parametrize(
    ("kwargs", "line"),
    [
        (
            {"tones": ["tense"], "themes": ["revenge"]},
            "Tense, like Get Out. Same theme: revenge.",
        ),
        (
            {"tones": ["satirical"], "themes": ["hypnosis", "revenge"]},
            "Satirical, like Get Out. Same themes: hypnosis and revenge.",
        ),
        ({"tones": ["dark", "tense"]}, "Dark and tense, like Get Out."),
        ({"tones": ["coming_of_age"]}, "A coming-of-age story, like Get Out."),
        ({"themes": ["South Korea"]}, "Because you loved Get Out. Same theme: South Korea."),
        ({"actor": "Song Kang-ho"}, "Because you loved Get Out. Song Kang-ho is in this one too."),
        ({"writer": "Jordan Peele"}, "Because you loved Get Out. Same writer, Jordan Peele."),
    ],
)
def test_what_a_film_shares(kwargs: dict, line: str) -> None:
    assert subtitles.shared_with("loved", ["Get Out"], **kwargs) == line


def test_a_repeated_mood_is_said_another_way() -> None:
    films = ["Get Out", "Parasite"]
    lines = [subtitles.shared_with("loved", films, tones=["tense"], use=n) for n in range(4)]
    assert lines[:3] == [
        "Tense, like Get Out and Parasite.",
        "If you liked how tense Get Out and Parasite were, try this.",
        "In the same tense mood as Get Out and Parasite.",
    ]
    assert lines[3] == lines[0]
    assert "how tense Get Out was" in subtitles.shared_with("loved", ["Get Out"], tones=["tense"], use=1)
    # "How a war story X was" is not English: a kind of film is only ever named plainly.
    assert subtitles.shared_with("loved", ["Dunkirk"], tones=["war"], use=1) == "A war story, like Dunkirk."


def test_a_long_title_costs_the_second_sentence_never_a_film() -> None:
    films = ["Eternal Sunshine of the Spotless Mind", "Everything Everywhere All at Once"]
    line = subtitles.shared_with("loved", films, tones=["surreal"], themes=["memory loss"])
    assert line == (
        "Surreal, like Eternal Sunshine of the Spotless Mind and Everything Everywhere All at Once."
    )


def test_a_tone_with_no_plain_word_is_not_forced_into_the_line() -> None:
    assert subtitles.feels_like(["something_new"]) == ""
    line = subtitles.shared_with("liked", ["Her"], tones=["something_new"])
    assert line == "Because you liked Her."


# ---------------------------------------------------------------- with explanations


def _anchor(name: str, *, event: str = "rate_4", **shared: list[str]) -> dict:
    return {
        "title_id": f"id-{name}",
        "name": name,
        "weight": 1.55,
        "event_type": event,
        "directors": [],
        "cast": [],
        "writers": [],
        "tones": [],
        "keywords": [],
        "genres": [],
        **shared,
    }


def _lead(anchors: list[dict], features: dict[str, float], user: dict[str, float] | None = None):
    reasons = build_reasons(
        user_features=user or dict(features),
        explain_memory={"anchors": anchors},
        title_name="Candidate",
        title_extra={"feature_snapshot": features},
        title_genres=["Drama"],
    )
    assert reasons
    return reasons[0]


def test_loved_is_only_said_of_the_top_rating() -> None:
    features = {"person:director:bong joon ho": 1.0}
    loved = _lead([_anchor("Parasite", directors=["bong joon ho"])], features)
    liked = _lead([_anchor("Parasite", event="rate_3", directors=["bong joon ho"])], features)
    assert loved.line == "Because you loved Parasite. Same director, Bong Joon Ho."
    assert liked.line == "Because you liked Parasite. Same director, Bong Joon Ho."


def test_the_line_and_the_message_name_the_same_films() -> None:
    features = {"tone:tense": 1.0, "kw:revenge": 1.0}
    lead = _lead(
        [
            _anchor("Get Out", tones=["tense"], keywords=["revenge"]),
            _anchor("Oldboy", tones=["tense"], keywords=["revenge"]),
        ],
        features,
    )
    for film in ("Get Out", "Oldboy"):
        assert film in lead.line and film in lead.message
    assert lead.line == "Tense, like Get Out and Oldboy. Same theme: revenge."


_TONES = [None, "tense", "satirical", "coming_of_age", "war", "action_heavy", "meditative"]
_THEMES = [None, "revenge", "time travel", "south korea", "dark comedy"]
_PEOPLE = [None, "person:director:greta gerwig", "person:cast:song kang-ho", "person:writer:diablo cody"]
_COUNTRY = [None, "country:FR", "lang:ko"]


def test_every_reason_has_a_line_a_person_could_say() -> None:
    fields = {"director": "directors", "cast": "cast", "writer": "writers"}
    for tone, theme, person, origin, with_anchor in itertools.product(
        _TONES, _THEMES, _PEOPLE, _COUNTRY, (True, False)
    ):
        features: dict[str, float] = {"genre:drama": 1.0}
        shared: dict[str, list[str]] = {"genres": ["drama"]}
        if tone:
            features[f"tone:{tone}"] = 1.0
            shared["tones"] = [tone]
        if theme:
            features[f"kw:{theme}"] = 1.0
            shared["keywords"] = [theme]
        if person:
            features[person] = 1.0
            _, role, name = person.split(":")
            shared[fields[role]] = [name]
        if origin:
            features[origin] = 1.0
        reasons = build_reasons(
            user_features=features,
            explain_memory={"anchors": [_anchor("Lady Bird", **shared)] if with_anchor else []},
            title_name="Candidate",
            title_extra={"feature_snapshot": features},
            title_genres=["Drama"],
        )
        assert reasons
        for reason in reasons:
            line = reason.line
            context = (reason.code, line, features)
            assert line, context
            assert len(line) <= subtitles.MAX_LENGTH, context
            assert line[0].isupper() and line.endswith("."), context
            assert not re.search(r"[()\[\]_—–;]|  |\.\.| ,|None", line), context
            assert line.count(".") <= 2, context


def test_a_slate_of_one_mood_does_not_repeat_itself() -> None:
    """The real slate behind this: ten of twenty cards said the same sentence."""
    from app.recommendation.pipeline import rank_titles
    from tests.conftest import FakeTitle

    pool = [
        FakeTitle(name=f"Thriller {n}", genres=["Thriller" if n % 2 else "Mystery"], keywords=["suspense"])
        for n in range(12)
    ]
    ranked = rank_titles(
        titles=pool,
        user_vector=None,
        user_features={
            "tone:tense": 2.0,
            "genre:thriller": 1.0,
            "__explain_memory__": {"version": 1, "anchors": [_anchor("Get Out", tones=["tense"])]},
        },
        exclude_ids=set(),
        slate_size=6,
        mmr_lambda=0.8,
        exploration_slots=0,
    )
    lines = [item.reasons[0].line for item in ranked]
    assert len(lines) == 6 and all("Get Out" in line for line in lines)
    assert all(a != b for a, b in itertools.pairwise(lines)), lines

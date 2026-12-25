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
        == "Because you loved Parasite.\nSame director, Bong Joon Ho."
    )
    assert (
        subtitles.same_director("liked", ["Dune", "Arrival"], "Denis Villeneuve")
        == "You liked Dune and Arrival.\nThis is also by Denis Villeneuve."
    )


@pytest.mark.parametrize(
    ("kwargs", "line"),
    [
        (
            {"tones": ["tense"], "themes": ["revenge"]},
            "Tense, like Get Out.\nSame theme: revenge.",
        ),
        (
            {"tones": ["satirical"], "themes": ["hypnosis", "revenge"]},
            "Satirical, like Get Out.\nSame themes: hypnosis and revenge.",
        ),
        ({"tones": ["dark", "tense"]}, "Dark and tense, like Get Out."),
        ({"tones": ["coming_of_age"]}, "A coming-of-age story, like Get Out."),
        ({"themes": ["South Korea"]}, "Because you loved Get Out.\nSame theme: South Korea."),
        ({"actor": "Song Kang-ho"}, "Because you loved Get Out.\nSong Kang-ho is in this one too."),
        ({"writer": "Jordan Peele"}, "Because you loved Get Out.\nSame writer, Jordan Peele."),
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
    assert "how tense Get Out was" in subtitles.shared_with(
        "loved", ["Get Out"], tones=["tense"], use=1
    )
    # "How a war story X was" is not English: a kind of film is only ever named plainly.
    assert (
        subtitles.shared_with("loved", ["Dunkirk"], tones=["war"], use=1)
        == "A war story, like Dunkirk."
    )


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
    assert loved.line == "Because you loved Parasite.\nSame director, Bong Joon Ho."
    assert liked.line == "Because you liked Parasite.\nSame director, Bong Joon Ho."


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
    assert lead.line == "Tense, like Get Out and Oldboy.\nSame theme: revenge."


def test_a_theme_never_repeats_the_mood_beside_it() -> None:
    """From the first real slates: "Tense, like Get Out. Same theme: suspense", twelve times over."""

    def line(tone: str, *keywords: str) -> str:
        features = {f"tone:{tone}": 1.0, **{f"kw:{k}": 1.0 for k in keywords}}
        return _lead([_anchor("Get Out", tones=[tone], keywords=list(keywords))], features).line

    assert line("tense", "suspense") == "Tense, like Get Out."
    assert line("tense", "psychological thriller") == "Tense, like Get Out."
    assert line("satirical", "social satire") == "Satirical, like Get Out."
    assert line("coming_of_age", "coming of age") == "A coming-of-age story, like Get Out."
    # The other theme two films share is worth its place, and so is one that says more.
    assert line("tense", "suspense", "hypnosis") == "Tense, like Get Out.\nSame theme: hypnosis."
    assert line("bleak", "dystopia") == "Bleak, like Get Out.\nSame theme: dystopia."
    assert line("war", "world war ii") == "A war story, like Get Out.\nSame theme: World War II."


def test_the_message_does_not_repeat_the_mood_either() -> None:
    features = {"tone:tense": 1.0, "kw:psychological thriller": 1.0}
    lead = _lead(
        [_anchor("Get Out", tones=["tense"], keywords=["psychological thriller"])], features
    )
    assert "psychological thriller" not in lead.message


def test_one_film_with_something_particular_beats_two_with_a_mood() -> None:
    features = {"tone:tense": 1.0, "kw:ambition": 1.0, "kw:obsession": 1.0}
    whiplash = _anchor("Whiplash", tones=["tense"], keywords=["ambition", "obsession"])
    get_out = _anchor("Get Out", tones=["tense"], keywords=["hypnosis"])
    assert _lead([whiplash, get_out], features).line == (
        "Tense, like Whiplash.\nSame themes: ambition and obsession."
    )
    # With nothing particular to lose, both are named.
    assert (
        _lead([whiplash, get_out], {"tone:tense": 1.0}).line == "Tense, like Whiplash and Get Out."
    )


def test_a_reason_never_gives_the_ending_away() -> None:
    features = {"tone:dark": 1.0, "kw:split personality": 1.0, "kw:twist ending": 1.0}
    loved = _anchor("Fight Club", tones=["dark"], keywords=["split personality", "twist ending"])
    lead = _lead([loved], features, {**features, "genre:drama": 1.0})
    assert lead.line == "Dark, like Fight Club."
    assert "personality" not in lead.message and "ending" not in lead.message


def test_the_weakest_reason_names_another_film_each_time() -> None:
    films = ["Amélie", "The Grand Budapest Hotel"]
    lines = [subtitles.genre_vein("comedy", "a comedy", films, use=n) for n in range(6)]
    assert lines[:3] == [
        "A comedy, like Amélie.",
        "In the same comedy vein as The Grand Budapest Hotel.",
        "If Amélie is your kind of comedy, try this.",
    ]
    assert len(set(lines)) == 6
    assert subtitles.genre_vein("action", "an action film", ["Dune"], use=2) == (
        "If Dune is your kind of action film, try this."
    )
    assert subtitles.genre_vein("crime", "a crime film", []) == "Fits the crime side of your taste."


def test_a_pick_that_shares_nothing_says_so_in_more_than_one_way() -> None:
    lines = [subtitles.outside_usual(n) for n in range(4)]
    assert lines[0] == "A step outside what you usually watch."
    assert len(set(lines[:3])) == 3 and lines[3] == lines[0]


def _only(anchor: dict, features: dict[str, float]):
    """The first reason for a title that shares no mood, theme or person with the loved film."""
    return _lead([anchor], features, {**features, "genre:none": 0.0})


def test_a_language_names_the_film_that_speaks_it() -> None:
    loved = _anchor("Spirited Away", languages=["ja"], countries=["jp"])
    assert _only(loved, {"lang:ja": 1.0}).line == "In Japanese, like Spirited Away."
    # A profile from before films kept their language still gets a true sentence.
    assert _only(_anchor("Spirited Away"), {"lang:ja": 1.0}).line == (
        "In Japanese, like other films you've liked."
    )


def test_a_co_production_is_not_a_national_cinema() -> None:
    """ "2001" was offered as British cinema to someone who loved "Inception"."""
    nolan = _anchor(
        "Inception", languages=["en"], countries=["gb", "us"], genres=["science fiction"]
    )
    title = {"lang:en": 1.0, "country:gb": 1.0, "country:us": 1.0, "genre:science fiction": 1.0}
    assert "British" not in _only(nolan, title).line

    amelie = _anchor("Amélie", languages=["fr"], countries=["de", "fr"], genres=["comedy"])
    german = {"lang:de": 1.0, "country:de": 1.0, "genre:comedy": 1.0}
    profile = {"country:de": 1.0, "genre:comedy": 1.0}
    assert "German" not in _lead([amelie], german, profile).line

    # Two languages of one country's cinema: here the country is the link.
    rrr = _anchor("RRR", languages=["te"], countries=["in"])
    hindi = {"lang:hi": 1.0, "country:in": 1.0}
    assert _lead([rrr], hindi, {"country:in": 1.0}).line == "Indian cinema, like RRR."


_TONES = [None, "tense", "satirical", "coming_of_age", "war", "action_heavy", "meditative"]
_THEMES = [None, "revenge", "time travel", "south korea", "dark comedy"]
_PEOPLE = [
    None,
    "person:director:greta gerwig",
    "person:cast:song kang-ho",
    "person:writer:diablo cody",
]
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
            # At most two sentences, broken between them and nowhere else.
            assert re.fullmatch(r"[A-Z][^\n]*\.(\n[A-Z][^\n]*\.)?", line), context
            assert not re.search(r"[()\[\]_—–;]|  |\.\.| ,|None", line), context
            assert line.count(".") <= 2, context


def test_a_slate_of_one_mood_does_not_repeat_itself() -> None:
    """The real slate behind this: ten of twenty cards said the same sentence."""
    from app.recommendation.pipeline import rank_titles
    from tests.conftest import FakeTitle

    pool = [
        FakeTitle(
            name=f"Thriller {n}", genres=["Thriller" if n % 2 else "Mystery"], keywords=["suspense"]
        )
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

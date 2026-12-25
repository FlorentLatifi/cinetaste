from app.application.taste_summary import (
    build_taste_export,
    humanize_feature_key,
    is_allowed_feature_key,
    merge_import_overlay,
    rank_features,
    recurring_chips,
    summarize_profile_features,
)
from app.recommendation.explanations import EXPLAIN_MEMORY_KEY
from app.recommendation.recurring import RECURRING_KEY, recurring_features


def test_humanize_feature_keys() -> None:
    assert humanize_feature_key("genre:science fiction") == ("Genre", "Science Fiction")
    fam, val = humanize_feature_key("person:director:christopher nolan")
    assert fam == "Director"
    assert "Nolan" in val
    assert humanize_feature_key("tone:cerebral")[0] == "Tone"
    assert humanize_feature_key("lang:en")[1] == "EN"


def test_rank_features_positive_and_negative() -> None:
    features = {
        "genre:drama": 2.1,
        "genre:comedy": 0.4,
        "person:director:ava voss": 1.8,
        "genre:horror": -1.5,
        "tone:campy": -0.6,
    }
    likes = rank_features(features, positive=True, limit=3)
    assert [c.key for c in likes] == [
        "genre:drama",
        "person:director:ava voss",
        "genre:comedy",
    ]
    assert likes[0].label == "Drama"
    assert likes[1].label.startswith("Director:")

    dislikes = rank_features(features, positive=False, limit=2)
    assert dislikes[0].key == "genre:horror"
    assert dislikes[0].weight < 0


def test_summarize_strips_explain_memory() -> None:
    raw = {
        "genre:thriller": 1.2,
        EXPLAIN_MEMORY_KEY: {
            "anchors": [
                {"name": "Inception", "weight": 1.5},
                {"name": "Heat", "weight": 1.0},
            ]
        },
    }
    out = summarize_profile_features(raw, limit=5)
    assert out["feature_count"] == 1
    assert out["anchor_count"] == 2
    assert out["likes"][0].key == "genre:thriller"
    assert all(not c.key.startswith("__") for c in out["likes"])


def test_build_taste_export() -> None:
    raw = {
        "genre:drama": 2.0,
        "genre:horror": -1.0,
        EXPLAIN_MEMORY_KEY: {
            "anchors": [{"name": "Inception", "year": 2010, "title_id": "secret"}]
        },
    }
    snap = build_taste_export(
        profile_version=4,
        updated_at=None,
        has_vector=True,
        raw_features=raw,
        exported_at="2026-07-17T12:00:00+00:00",
    )
    assert snap["schema"] == "cinetaste.taste_snapshot.v1"
    assert snap["profile_version"] == 4
    assert snap["likes"][0]["label"] == "Drama"
    assert snap["dislikes"][0]["label"] == "Horror"
    assert snap["anchors"] == [{"name": "Inception", "year": 2010}]


def test_merge_import_overlay_scales_and_filters() -> None:
    assert is_allowed_feature_key("genre:drama")
    assert not is_allowed_feature_key("__import_overlay__")
    assert not is_allowed_feature_key("hack:me")

    overlay = merge_import_overlay(
        {"genre:drama": 1.0},
        likes=[
            {"key": "genre:drama", "weight": 2.0, "label": "Drama", "family": "genre"},
            {"key": "evil:x", "weight": 9.0, "label": "Nope", "family": "x"},
        ],
        dislikes=[
            {"key": "genre:horror", "weight": -1.0, "label": "Horror", "family": "genre"},
        ],
        scale=0.5,
    )
    assert overlay["genre:drama"] == 2.0  # 1.0 + 2.0*0.5
    assert overlay["genre:horror"] == -0.5
    assert "evil:x" not in overlay


def _film(*keys: str) -> dict[str, float]:
    return dict.fromkeys(keys, 1.0)


def test_a_pattern_needs_two_rated_titles() -> None:
    counted = recurring_features(
        [
            ("rate_4", _film("genre:thriller", "person:director:bong joon ho")),
            ("rate_2", _film("genre:thriller", "person:director:david fincher")),
            ("rate_1", _film("genre:horror", "person:cast:someone")),
            ("not_interested", _film("genre:horror")),
            # Neither says the person liked it: one is a plan, one is a shrug.
            ("watchlist", _film("person:director:bong joon ho")),
            ("mid", _film("person:director:david fincher")),
        ]
    )
    assert counted == {"likes": {"genre:thriller": 2}, "dislikes": {"genre:horror": 2}}


def test_an_imported_taste_counts_without_its_films() -> None:
    counted = recurring_features([], import_overlay={"genre:western": 1.3, "genre:war": -0.6})
    assert counted == {"likes": {"genre:western": 2}, "dislikes": {"genre:war": 2}}


def test_the_stored_block_stays_small() -> None:
    films = [("rate_4", _film(*(f"kw:theme {i}" for i in range(200)), "genre:drama"))] * 3
    likes = recurring_features(films)["likes"]
    assert len([k for k in likes if k.startswith("kw:")]) == 12
    assert likes["genre:drama"] == 3


def test_the_taste_page_leaves_out_one_offs_and_the_obvious() -> None:
    raw = {
        "lang:en": 3.0,
        "country:US": 2.9,
        "media:movie": 2.0,
        "runtime:medium": 1.0,
        "person:cast:natalie portman": 2.5,  # in one film only
        "genre:thriller": 1.5,
        "person:director:denis villeneuve": 1.2,
        "person:writer:denis villeneuve": 1.1,
        "person:cast:frances mcdormand": 1.0,
        "kw:new york city": 0.9,
        "kw:suspense": 0.8,  # a mood, not a theme
        "lang:ko": 0.7,
        "genre:horror": -1.0,
        "person:cast:adam sandler": -0.9,  # one bad film is not a pattern
        RECURRING_KEY: {
            "likes": dict.fromkeys(
                [
                    "lang:en",
                    "country:US",
                    "media:movie",
                    "runtime:medium",
                    "genre:thriller",
                    "person:director:denis villeneuve",
                    "person:writer:denis villeneuve",
                    "person:cast:frances mcdormand",
                    "kw:new york city",
                    "kw:suspense",
                    "lang:ko",
                ],
                2,
            ),
            "dislikes": {"genre:horror": 3},
        },
        EXPLAIN_MEMORY_KEY: {"anchors": []},
    }
    chips = recurring_chips(raw)
    assert chips is not None
    likes, dislikes = chips
    assert [c.label for c in likes] == [
        "Thriller",
        "Director: Denis Villeneuve",
        "Cast: Frances McDormand",
        "Theme: New York City",
        "Language: KO",
    ]
    assert [c.label for c in dislikes] == ["Horror"]


def test_the_taste_page_lists_a_few_of_each_kind() -> None:
    genres = {f"genre:g{i}": 2.0 - i / 10 for i in range(9)}
    raw = {**genres, "decade:1990": 0.2, RECURRING_KEY: {"likes": {**genres, "decade:1990": 2}}}
    chips = recurring_chips(raw)
    assert chips is not None
    assert [c.key for c in chips[0]] == [
        "genre:g0",
        "genre:g1",
        "genre:g2",
        "genre:g3",
        "decade:1990",
    ]


def test_a_profile_from_before_patterns_has_none_to_show() -> None:
    assert recurring_chips({"genre:drama": 2.0}) is None
    assert recurring_chips(None) is None

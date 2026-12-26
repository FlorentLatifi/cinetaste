from types import SimpleNamespace
from uuid import uuid4

from app.api.schemas.titles import PublicTitleOut, TitleDetailOut


def test_title_detail_includes_ordered_credits_and_keywords() -> None:
    genre = SimpleNamespace(id=uuid4(), name="Thriller")
    # A theme, a place, and what no page about a film should say before it is seen.
    tags = ["neo-noir", "los angeles, california", "twist ending", "suspense", "1990s"]
    tags += ["aftercreditsstinger", "based on novel or book"]
    person_cast = SimpleNamespace(name="Lead Actor", profile_path="/p.jpg")
    person_dir = SimpleNamespace(name="Jane Director", profile_path=None)
    cast = SimpleNamespace(
        credit_type="cast",
        job=None,
        character="Hero",
        billing_order=0,
        person=person_cast,
    )
    crew = SimpleNamespace(
        credit_type="crew",
        job="Director",
        character=None,
        billing_order=None,
        person=person_dir,
    )
    title = SimpleNamespace(
        id=uuid4(),
        media_type="movie",
        name="Test Film",
        overview="A test.",
        release_date=None,
        runtime=100,
        popularity=10.0,
        vote_average=7.5,
        poster_path="/x.jpg",
        backdrop_path=None,
        original_language="en",
        genres=[genre],
        keywords=[SimpleNamespace(name=tag) for tag in tags],
        credits=[crew, cast],
    )
    out = TitleDetailOut.from_title_detail(title)
    assert out.name == "Test Film"
    assert out.poster_url and out.poster_url.endswith("/x.jpg")
    assert out.keywords == ["neo-noir", "Los Angeles, California"]
    assert len(out.credits) == 2
    assert out.credits[0].name == "Lead Actor"
    assert out.credits[0].credit_type == "cast"
    assert out.credits[1].job == "Director"


def test_what_depends_on_the_viewer_is_only_in_the_signed_in_card() -> None:
    """The public card is kept by the CDN and handed to everyone."""
    viewer_fields = set(TitleDetailOut.model_fields) - set(PublicTitleOut.model_fields)
    assert viewer_fields == {"my_state", "my_rating"}
    assert not [name for name in PublicTitleOut.model_fields if name.startswith("my_")]

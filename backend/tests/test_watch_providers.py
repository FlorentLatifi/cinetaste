import pytest

from app.application.watch_providers import (
    normalize_region,
    parse_watch_providers_payload,
)


def test_normalize_region_defaults_and_validates() -> None:
    assert normalize_region(None) == "US"
    assert normalize_region("us") == "US"
    assert normalize_region("  de ") == "DE"
    assert normalize_region("usa") == "US"  # invalid → default
    assert normalize_region("xx", default="GB") == "XX"
    assert normalize_region("bad", default="nope") == "US"


def test_parse_empty_region() -> None:
    out = parse_watch_providers_payload({"results": {}}, region="US")
    assert out.region == "US"
    assert out.available is False
    assert out.flatrate == []


def test_parse_providers_sorted_and_deduped() -> None:
    payload = {
        "results": {
            "US": {
                "link": "https://www.themoviedb.org/movie/550/watch?locale=US",
                "flatrate": [
                    {
                        "logo_path": "/netflix.jpg",
                        "provider_id": 8,
                        "provider_name": "Netflix",
                        "display_priority": 1,
                    },
                    {
                        "logo_path": "/disney.jpg",
                        "provider_id": 337,
                        "provider_name": "Disney Plus",
                        "display_priority": 0,
                    },
                    {
                        "logo_path": "/netflix.jpg",
                        "provider_id": 8,
                        "provider_name": "Netflix",
                        "display_priority": 1,
                    },
                ],
                "rent": [
                    {
                        "logo_path": "/apple.jpg",
                        "provider_id": 2,
                        "provider_name": "Apple TV",
                        "display_priority": 3,
                    }
                ],
                "buy": [],
            }
        }
    }
    out = parse_watch_providers_payload(payload, region="us")
    assert out.available is True
    assert out.link and "watch" in out.link
    assert [p.name for p in out.flatrate] == ["Disney Plus", "Netflix"]
    assert out.flatrate[0].logo_url == "https://image.tmdb.org/t/p/w92/disney.jpg"
    assert len(out.flatrate) == 2
    assert out.rent[0].name == "Apple TV"
    assert out.buy == []
    assert "JustWatch" in out.attribution


def test_parse_other_region_missing() -> None:
    payload = {
        "results": {
            "US": {
                "flatrate": [
                    {
                        "provider_id": 8,
                        "provider_name": "Netflix",
                        "logo_path": "/n.jpg",
                        "display_priority": 0,
                    }
                ]
            }
        }
    }
    out = parse_watch_providers_payload(payload, region="GB")
    assert out.region == "GB"
    assert out.available is False


# ---------------------------------------------------------------- a whole slate


def _offer(provider_id: int, name: str, priority: int = 1) -> dict:
    return {
        "provider_id": provider_id,
        "provider_name": name,
        "logo_path": f"/{provider_id}.jpg",
        "display_priority": priority,
    }


def test_a_service_listed_twice_is_shown_once() -> None:
    payload = {
        "results": {
            "XK": {
                "flatrate": [_offer(8, "Netflix"), _offer(9, "Prime Video", 2)],
                "ads": [_offer(8, "Netflix"), _offer(10, "Plex", 3)],
                "rent": [_offer(2, "Apple TV")],
                "buy": [_offer(2, "Apple TV")],
            }
        }
    }
    result = parse_watch_providers_payload(payload, region="xk")
    assert [o.name for o in result.streaming()] == ["Netflix", "Prime Video", "Plex"]
    assert [o.name for o in result.paid()] == ["Apple TV"]


class _Rows:
    def __init__(self, rows: list) -> None:
        self._rows = rows

    def all(self) -> list:
        return self._rows


class _SlateSession:
    """The one query ``for_titles`` makes, and whether it let go of the connection."""

    def __init__(self, rows: list) -> None:
        self.rows = rows
        self.committed = False

    async def execute(self, _stmt) -> _Rows:
        return _Rows(self.rows)

    async def commit(self) -> None:
        self.committed = True


@pytest.fixture
def _fresh_store(monkeypatch):
    from app.application import watch_providers
    from app.infrastructure.cache import MemoryStore

    store = MemoryStore()
    monkeypatch.setattr(watch_providers, "get_store", lambda: store)
    return store


async def test_a_slate_is_asked_for_once_and_unknown_titles_are_left_out(
    monkeypatch, _fresh_store
) -> None:
    from uuid import uuid4

    from app.application import watch_providers
    from app.application.watch_providers import WatchProvidersService
    from app.core.config import get_settings

    listed, nowhere, broken = uuid4(), uuid4(), uuid4()
    session = _SlateSession([(listed, "movie", 1), (nowhere, "movie", 2), (broken, "tv", 3)])
    calls: list[tuple[str, int]] = []

    class FakeTmdb:
        def __init__(self, _settings) -> None:
            assert session.committed, "the database connection is released before TMDb is asked"

        async def get_watch_providers(self, media_type: str, tmdb_id: int) -> dict:
            calls.append((media_type, tmdb_id))
            if tmdb_id == 3:
                raise RuntimeError("TMDb is having a moment")
            return {"results": {"AL": {"flatrate": [_offer(8, "Netflix")]}} if tmdb_id == 1 else {}}

        async def aclose(self) -> None:
            pass

    monkeypatch.setattr(watch_providers, "TmdbClient", FakeTmdb)
    settings = get_settings().model_copy(update={"tmdb_api_key": "k"})
    service = WatchProvidersService(session, settings)  # type: ignore[arg-type]

    region, found = await service.for_titles([listed, nowhere, broken], region="al")
    assert region == "AL"
    assert [o.name for o in found[listed].streaming()] == ["Netflix"]
    assert found[nowhere].available is False, "asked, and it is not available there"
    assert broken not in found, "not asked successfully, so nothing may be claimed"

    calls.clear()
    _region, again = await service.for_titles([listed, nowhere, broken], region="AL")
    assert set(again) == {listed, nowhere}
    assert calls == [("tv", 3)], "answers are cached; only the failure is asked for again"


async def test_without_a_tmdb_key_a_slate_has_no_answers(_fresh_store) -> None:
    from uuid import uuid4

    from app.application.watch_providers import WatchProvidersService
    from app.core.config import get_settings

    settings = get_settings().model_copy(update={"tmdb_api_key": ""})
    service = WatchProvidersService(_SlateSession([(uuid4(), "movie", 1)]), settings)  # type: ignore[arg-type]
    assert await service.for_titles([uuid4()], region="DE") == ("DE", {})


class _TitleSession:
    """Answers the one lookup ``for_title`` makes."""

    async def get(self, _model, title_id):
        from types import SimpleNamespace

        return SimpleNamespace(id=title_id, media_type="movie", external_tmdb_id=1)


async def test_one_title_says_when_nobody_could_be_asked(monkeypatch, _fresh_store) -> None:
    """ "Not on any service" is a claim; a failed request must not turn into it."""
    from uuid import uuid4

    from app.application import watch_providers
    from app.application.watch_providers import WatchProvidersService
    from app.core.config import get_settings

    answers: list[dict | Exception] = [RuntimeError("TMDb is having a moment"), {"results": {}}]

    class FakeTmdb:
        def __init__(self, _settings) -> None: ...

        async def get_watch_providers(self, _media_type: str, _tmdb_id: int) -> dict:
            answer = answers.pop(0)
            if isinstance(answer, Exception):
                raise answer
            return answer

        async def aclose(self) -> None: ...

    monkeypatch.setattr(watch_providers, "TmdbClient", FakeTmdb)
    settings = get_settings().model_copy(update={"tmdb_api_key": "k"})
    service = WatchProvidersService(_TitleSession(), settings)  # type: ignore[arg-type]

    failed = await service.for_title(uuid4(), region="XK")
    assert (failed.available, failed.source) == (False, "none")
    asked = await service.for_title(uuid4(), region="XK")
    assert (asked.available, asked.source) == (False, "tmdb")

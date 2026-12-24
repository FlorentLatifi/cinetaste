"""The per-IP limit has to count visitors, not the proxies they come through."""

from collections.abc import Callable, Iterator

import pytest
from fastapi.testclient import TestClient

import app.core.middleware as middleware
import app.main as main
from app.core.config import Settings, get_settings
from app.infrastructure.cache import MemoryStore

SECRET = "s" * 32
LIMIT = 3
# limit=1 is below what the route accepts, so it answers 422 without a database.
PATH = "/api/v1/guest/cards?limit=1"

Send = Callable[..., int]


@pytest.fixture
def make_send(monkeypatch: pytest.MonkeyPatch) -> Iterator[Callable[[str], Send]]:
    store = MemoryStore()
    monkeypatch.setattr(middleware, "get_rate_limit_store", lambda: store)
    monkeypatch.setattr(main, "configure_logging", lambda **_: None)

    def build(origin_secret: str) -> Send:
        settings = Settings(
            **{
                **get_settings().model_dump(),
                "origin_secret": origin_secret,
                "trusted_proxy_hops": 4,
                "rate_limit_enabled": True,
                "rate_limit_guest_requests": LIMIT,
            }
        )
        monkeypatch.setattr(main, "get_settings", lambda: settings)
        client = TestClient(main.create_app())

        def send(vercel_ip: str | None = None, chain: str = "") -> int:
            headers = {"X-Origin-Secret": SECRET, "X-Forwarded-For": chain}
            if vercel_ip is not None:
                headers["X-Vercel-Forwarded-For"] = vercel_ip
            return client.get(PATH, headers=headers).status_code

        return send

    yield build


def _chain(visitor: str, n: int) -> str:
    """What the live API receives: the visitor, then proxies that keep changing."""
    return f"{visitor}, 198.51.100.{n}, 192.0.2.{n}, 10.0.0.{n}"


def test_one_visitor_is_limited_whichever_proxies_carry_the_request(make_send) -> None:
    send = make_send(SECRET)
    codes = [send("203.0.113.7", _chain("203.0.113.7", n)) for n in range(LIMIT + 2)]
    assert codes == [422] * LIMIT + [429, 429]


def test_visitors_behind_the_same_proxies_do_not_share_a_limit(make_send) -> None:
    send = make_send(SECRET)
    for _ in range(LIMIT + 1):
        send("203.0.113.7", _chain("203.0.113.7", 1))
    assert send("203.0.113.8", _chain("203.0.113.8", 1)) == 422


def test_without_a_secret_the_vercel_header_buys_no_new_budget(make_send) -> None:
    """Anyone could have written it then."""
    send = make_send("")
    codes = [send(f"203.0.113.{n}", _chain("203.0.113.7", 1)) for n in range(LIMIT + 1)]
    assert codes[-1] == 429


@pytest.mark.parametrize("vercel_ip", [None, "", "not-an-address"])
def test_a_missing_or_broken_header_falls_back_to_the_counted_chain(make_send, vercel_ip) -> None:
    send = make_send(SECRET)
    codes = [send(vercel_ip, _chain("203.0.113.9", n)) for n in range(LIMIT + 1)]
    assert codes == [422] * LIMIT + [429]

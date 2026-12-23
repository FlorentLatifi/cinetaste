"""The container's start: wait for the database, migrate, serve, in that order."""

from typing import Any

import pytest

from app.scripts import serve


class FlakyDatabase:
    """Refuses the first ``failures`` probes, then answers."""

    def __init__(self, failures: int) -> None:
        self.failures = failures
        self.probes = 0
        self.slept: list[float] = []

    async def probe(self) -> None:
        self.probes += 1
        if self.probes <= self.failures:
            raise ConnectionRefusedError("postgresql://user:hunter2@host/db refused")

    async def sleep(self, seconds: float) -> None:
        self.slept.append(seconds)


async def test_a_reachable_database_costs_no_wait() -> None:
    db = FlakyDatabase(failures=0)

    await serve.wait_for_database(db.probe, sleep=db.sleep)

    assert (db.probes, db.slept) == (1, [])


async def test_a_brief_outage_is_waited_out(capsys: pytest.CaptureFixture[str]) -> None:
    db = FlakyDatabase(failures=2)

    await serve.wait_for_database(db.probe, sleep=db.sleep)

    assert db.probes == 3
    assert db.slept == list(serve.DATABASE_RETRY_DELAYS[:2])
    out = capsys.readouterr().out
    assert "ConnectionRefusedError" in out
    assert "hunter2" not in out


async def test_a_long_outage_raises_after_the_last_try() -> None:
    db = FlakyDatabase(failures=99)

    with pytest.raises(ConnectionRefusedError):
        await serve.wait_for_database(db.probe, sleep=db.sleep)

    assert db.slept == list(serve.DATABASE_RETRY_DELAYS)
    assert db.probes == len(serve.DATABASE_RETRY_DELAYS) + 1


@pytest.fixture
def calls(monkeypatch: pytest.MonkeyPatch) -> list[Any]:
    """main() with its three steps recorded instead of run."""
    made: list[Any] = []

    async def ready() -> None:
        made.append("wait")

    monkeypatch.setattr(serve, "wait_for_database", ready)
    monkeypatch.setattr(serve, "migrate", lambda: made.append("migrate"))
    monkeypatch.setattr(serve.uvicorn, "run", lambda app, **kw: made.append((app, kw)))
    for name in ("PORT", "WEB_CONCURRENCY", "FORWARDED_ALLOW_IPS"):
        monkeypatch.delenv(name, raising=False)
    return made


def test_waits_migrates_then_serves(calls: list[Any], monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("PORT", "10000")
    monkeypatch.setenv("WEB_CONCURRENCY", "1")

    assert serve.main() == 0

    assert calls[:2] == ["wait", "migrate"]
    app, options = calls[2]
    assert app == "app.main:app"
    assert (options["host"], options["port"], options["workers"]) == ("0.0.0.0", 10000, 1)


def test_forwarded_headers_are_trusted_from_loopback_only_by_default(calls: list[Any]) -> None:
    serve.main()

    assert calls[2][1]["proxy_headers"] is True
    assert calls[2][1]["forwarded_allow_ips"] == "127.0.0.1"


def test_an_unreachable_database_never_migrates_or_serves(
    calls: list[Any], monkeypatch: pytest.MonkeyPatch
) -> None:
    async def down() -> None:
        raise TimeoutError

    monkeypatch.setattr(serve, "wait_for_database", down)

    assert serve.main() == 1
    assert calls == []


def test_a_failed_migration_never_serves(calls: list[Any], monkeypatch: pytest.MonkeyPatch) -> None:
    def broken() -> None:
        raise RuntimeError("bad revision")

    monkeypatch.setattr(serve, "migrate", broken)

    with pytest.raises(RuntimeError):
        serve.main()
    assert calls == ["wait"]

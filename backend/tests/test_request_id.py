"""X-Request-ID comes from the caller and ends up in our logs."""

import logging
from uuid import UUID

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.core.middleware import RequestContextMiddleware


@pytest.fixture
def client() -> TestClient:
    app = FastAPI()
    app.add_middleware(RequestContextMiddleware)

    @app.get("/ping")
    async def ping() -> dict[str, bool]:
        return {"ok": True}

    return TestClient(app)


@pytest.mark.parametrize(
    "request_id",
    ["a" * 8, "a" * 64, "3f2b8c1e-0d4a-4c55-9a51-6d1f7e2b9c03", "REQ-0001"],
)
def test_a_well_formed_id_is_kept(client: TestClient, request_id: str) -> None:
    response = client.get("/ping", headers={"X-Request-ID": request_id})
    assert response.headers["X-Request-ID"] == request_id


@pytest.mark.parametrize(
    "request_id",
    [
        "",
        "a" * 7,
        "a" * 65,
        "abcdefgh status=200",
        "abcdefgh_ijkl",
        "abcdefgh\n",
        "<script>alert(1)</script>",
        "përshëndetje".encode(),
    ],
)
def test_anything_else_is_replaced_and_never_logged(
    client: TestClient, caplog: pytest.LogCaptureFixture, request_id: str | bytes
) -> None:
    with caplog.at_level(logging.INFO, logger="cinetaste.request"):
        response = client.get("/ping", headers={"X-Request-ID": request_id})

    issued = response.headers["X-Request-ID"]
    assert str(UUID(issued)) == issued
    [line] = [r.getMessage() for r in caplog.records if r.name == "cinetaste.request"]
    fields = dict(part.split("=", 1) for part in line.split())
    assert fields["request_id"] == issued
    assert fields["status"] == "200" and line.count("status=") == 1


def test_a_request_without_an_id_gets_one(client: TestClient) -> None:
    first, second = (client.get("/ping").headers["X-Request-ID"] for _ in range(2))
    assert str(UUID(first)) == first
    assert first != second

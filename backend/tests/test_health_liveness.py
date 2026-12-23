"""/health is what the frontend sends to wake a sleeping API, so it must
answer from the process alone: no database round trip, which on Neon's free
plan could mean waiting for a suspended compute too."""

from unittest.mock import MagicMock

import pytest
from fastapi.testclient import TestClient

from app.api.routes import health as health_routes
from app.main import create_app


@pytest.fixture
def unreachable_db(monkeypatch: pytest.MonkeyPatch) -> MagicMock:
    engine = MagicMock()
    engine.connect.side_effect = AssertionError("/health touched the database")
    monkeypatch.setattr(health_routes, "engine", engine)
    return engine


def test_health_answers_without_touching_the_database(unreachable_db: MagicMock) -> None:
    with TestClient(create_app()) as client:
        response = client.get("/api/v1/health")

    assert response.status_code == 200
    assert response.json()["status"] == "ok"
    unreachable_db.connect.assert_not_called()


def test_ready_does_use_the_database(unreachable_db: MagicMock) -> None:
    # The control: the same stub is visible to /ready, so the test above
    # would have caught a database call.
    with TestClient(create_app()) as client:
        response = client.get("/api/v1/ready")

    assert response.status_code == 503
    unreachable_db.connect.assert_called_once()


def test_probes_answer_head_as_well_as_get(unreachable_db: MagicMock) -> None:
    # Uptime monitors and `curl -I` send HEAD; a 405 looks like an outage.
    with TestClient(create_app()) as client:
        assert client.head("/api/v1/health").status_code == 200
        assert client.head("/api/v1/ready").status_code == 503

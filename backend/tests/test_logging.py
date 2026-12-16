"""Request correlation, sink isolation and admin log inspection."""

import json
import logging
import re

from fastapi.testclient import TestClient
from loguru import logger
import pytest

from app.config import get_settings
from app.logging_config import get_request_id, setup_logging


@pytest.fixture
def logs(tmp_path, monkeypatch, migrated_pg):
    settings = get_settings()
    with monkeypatch.context() as patch:
        patch.setattr(settings, "log_dir", str(tmp_path))
        patch.setattr(settings, "log_to_file", True)
        patch.setattr(settings, "log_format", "text")
        patch.setattr(settings, "log_level", "INFO")
        setup_logging(settings)
        yield tmp_path
    setup_logging(settings)


def _read(directory, channel="app"):
    logger.complete()
    return (directory / f"{channel}.log").read_text(encoding="utf-8")


def _login(client, username="admin", password="test-admin-secret"):
    response = client.post("/api/auth/login", json={"username": username, "password": password})
    assert response.status_code == 200
    return {"Authorization": "Bearer " + response.json()["access_token"]}


def test_request_ids_and_access_levels(logs, client):
    for headers in ({}, {"X-Request-ID": "a" * 65}, {"X-Request-ID": "unsafe value"}):
        response = client.get("/api/health", headers=headers)
        assert re.fullmatch("[a-f0-9]{12}", response.headers["x-request-id"])
    response = client.get("/api/health", headers={"X-Request-ID": "trace-01.test"})
    assert response.headers["x-request-id"] == "trace-01.test"
    assert "/api/health" not in _read(logs)
    response = client.get("/unavailable?token=query-secret", headers={"X-Request-ID": "trace-02"})
    assert response.status_code == 404
    assert response.headers["x-request-id"] == "trace-02"
    line = _read(logs, "error")
    assert "WARNING" in line and "trace-02" in line
    assert "query=True status=404 duration_ms=" in line and "client=testclient" in line
    assert "query-secret" not in _read(logs)
    assert get_request_id() == "-"


def test_debug_health_and_access_deduplication(logs, client):
    settings = get_settings()
    settings.log_level = "DEBUG"
    setup_logging(settings)
    client.get("/api/health?token=health-secret")
    lines = [line for line in _read(logs).splitlines() if "/api/health" in line]
    assert len(lines) == 1 and "DEBUG" in lines[0] and "health-secret" not in lines[0]


def test_unhandled_exception(logs):
    from app.main import create_app

    app = create_app()

    @app.get("/boom")
    def boom():
        logging.getLogger("uvicorn.access").info("GET /boom?token=duplicate-secret")
        logging.getLogger(__name__).info("before error %s", get_request_id())
        raise RuntimeError("sensitive-exception-detail")

    response = TestClient(app, raise_server_exceptions=False).get("/boom")
    assert response.status_code == 500
    request_id = response.headers["x-request-id"]
    assert f"before error {request_id}" in _read(logs)
    assert "duplicate-secret" not in _read(logs)
    error = _read(logs, "error")
    assert "ERROR" in error and request_id in error and "status=500" in error
    assert "Traceback" in error and "RuntimeError" in error
    assert "sensitive-exception-detail" not in error


def test_intercept_once(logs):
    setup_logging(get_settings())
    logging.getLogger(__name__).info("ordinary %s", "event")
    for name in ("uvicorn", "uvicorn.error", "uvicorn.access", "fastapi", "alembic"):
        logging.getLogger(name).warning("framework [%s]", name)
    app, error = _read(logs), _read(logs, "error")
    assert app.count("ordinary event") == 1 and "ordinary event" not in error
    for name in ("uvicorn", "uvicorn.error", "uvicorn.access", "fastapi", "alembic"):
        assert app.count(f"framework [{name}]") == error.count(f"framework [{name}]") == 1


def test_login_privacy(logs, client):
    headers = _login(client)
    client.get("/api/auth/me", headers={**headers, "Cookie": "session=cookie-secret"})
    response = client.post("/api/auth/login", json={"username": "admin", "password": "wrong-secret"},
                           headers={"X-Request-ID": "failed-login"})
    assert response.status_code == 401
    app = _read(logs)
    assert "Login succeeded" in app
    assert any("failed-login" in line and "Login failed" in line and "admin" in line for line in app.splitlines())
    for secret in ("test-admin-secret", "wrong-secret", "cookie-secret", headers["Authorization"].split()[1]):
        assert secret not in app + _read(logs, "error")


def test_log_access(logs, client):
    assert client.get("/api/admin/logs").status_code == 401
    admin = _login(client)
    member = {"student_id": "1234567890", "display_name": "Member", "password": "member-secret"}
    assert client.post("/api/admin/users", headers=admin, json=member).status_code == 201
    headers = _login(client, member["student_id"], member["password"])
    assert client.get("/api/admin/logs", headers=headers).status_code == 403
    for params in ({"channel": "../other"}, {"limit": 0}, {"limit": 1001}):
        assert client.get("/api/admin/logs", headers=admin, params=params).status_code == 422


@pytest.mark.parametrize("mode", ["json", "text"])
def test_filtered_tail(logs, client, mode):
    headers = _login(client)
    settings = get_settings()
    settings.log_format = mode
    # Start fresh so every line has the same format.
    logger.remove()
    for path in logs.glob("*.log"):
        path.unlink()
    setup_logging(settings)
    logger.info("Marker WARNING")
    for index in range(4):
        logging.getLogger(__name__).warning("Marker %s", index)
    logger.error("Marker final")
    logger.complete()
    if mode == "json":
        for channel in ("app", "error"):
            records = [json.loads(line)["record"] for line in _read(logs, channel).splitlines()]
            assert records[-1]["level"]["name"] == "ERROR"
            assert records[-1]["extra"]["request_id"] == "-"
    response = client.get("/api/admin/logs", headers=headers,
                          params={"level": "warning", "limit": 2, "search": "mARKer"}).json()
    assert response["channel"] == "app" and response["file_exists"]
    assert response["total_matched"] == 4
    assert len(response["lines"]) == 2
    assert "Marker 2" in response["lines"][0] and "Marker 3" in response["lines"][1]
    error = client.get("/api/admin/logs", headers=headers, params={"channel": "error", "search": "marker"}).json()
    assert error["channel"] == "error" and error["total_matched"] == 5
    assert "Marker final" in error["lines"][-1]


def test_missing_file_and_symlink(logs, client):
    headers = _login(client)
    logger.complete()
    path = logs / "error.log"
    path.unlink()
    expected = {"channel": "error", "file_exists": False, "total_matched": 0, "lines": []}
    assert client.get("/api/admin/logs?channel=error", headers=headers).json() == expected
    path.symlink_to(logs / "app.log")
    assert client.get("/api/admin/logs?channel=error", headers=headers).json() == expected

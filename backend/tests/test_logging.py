"""Request correlation, sink isolation and admin log inspection."""

import json
import logging
import re

from fastapi.testclient import TestClient
from loguru import logger
import pytest

from app.config import get_settings
from app.logging_config import get_request_id, read_log_tail, setup_logging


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
    for status in (401, 403):
        assert any(
            "WARNING" in line and "/api/admin/logs" in line and f"status={status}" in line
            for line in _read(logs, "error").splitlines()
        )
    for params in ({"channel": "../other"}, {"limit": 0}, {"limit": 1001}):
        assert client.get("/api/admin/logs", headers=admin, params=params).status_code == 422


def test_log_queries_only_at_debug(logs, client):
    headers = _login(client)
    assert client.get("/api/admin/logs", headers=headers).status_code == 200
    assert "/api/admin/logs" not in _read(logs)
    settings = get_settings()
    settings.log_level = "DEBUG"
    setup_logging(settings)
    assert client.get("/api/admin/logs", headers=headers).status_code == 200
    lines = [line for line in _read(logs).splitlines() if "/api/admin/logs" in line]
    assert len(lines) == 1 and "DEBUG" in lines[0] and "status=200" in lines[0]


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

    for exclude, count, last in (
        (" MaRker 3 ", 3, [1, 2]),
        (["marker 1", "MARKER 3"], 2, [0, 2]),
        ("marker 1, , Marker 3", 2, [0, 2]),
        ("marker 1，marker 3\nmarker 2", 1, [0]),
    ):
        params = {"level": "warning", "limit": 2, "search": "MARKER", "exclude": exclude}
        result = client.get("/api/admin/logs", headers=headers, params=params).json()
        assert result["total_matched"] == count
        assert len(result["lines"]) == len(last)
        for index, line in zip(last, result["lines"]):
            assert f"Marker {index}" in line


def test_single_string_exclusion(tmp_path):
    settings = get_settings().model_copy(update={"log_dir": str(tmp_path)})
    (tmp_path / "app.log").write_text("keep\nnoise\nother\n", encoding="utf-8")
    result = read_log_tail(settings, "app", 1, None, None, " NOISE，\nother ")
    assert result["lines"] == ["keep"]
    assert result["total_matched"] == 1


def test_missing_file_and_symlink(logs, client):
    headers = _login(client)
    logger.complete()
    logger.remove()  # Release the open file before unlinking it on Windows.
    path = logs / "error.log"
    path.unlink()
    expected = {"channel": "error", "file_exists": False, "total_matched": 0, "lines": []}
    assert client.get("/api/admin/logs?channel=error", headers=headers).json() == expected
    try:
        path.symlink_to(logs / "app.log")
    except OSError as exc:
        if getattr(exc, "winerror", None) == 1314:
            pytest.skip("Windows account lacks permission to create symlinks")
        raise
    assert client.get("/api/admin/logs?channel=error", headers=headers).json() == expected


def test_actor_access_and_login_logs(logs, client):
    from app.logging_config import format_actor, get_request_actor

    admin = _login(client)
    admin_actor = f"{get_settings().admin_display_name}(admin)"
    member = {"student_id": "1234567890", "display_name": "张|三\n甲", "password": "member-secret"}
    assert client.post("/api/admin/users", headers=admin, json=member).status_code == 201
    headers = _login(client, member["student_id"], member["password"])
    failed = client.post("/api/auth/login", json={"username": member["student_id"], "password": "wrong"})
    assert failed.status_code == 401
    assert failed.json()["detail"] == "学号/账号或密码错误"
    path = "/api/practice-rating/config"  # No authentication dependency.
    for auth in (headers, admin, {}, {"Authorization": "Bearer invalid"}):
        assert client.get(path, headers=auth).status_code == 200
    assert client.patch("/api/admin/users/1234567890", headers=admin, json={"display_name": "New"}).is_success
    assert client.get("/api/auth/me", headers=headers).is_success
    logger.bind(actor="a\r\n|b\teyJabc.def.ghi").info("bound actor")
    lines = [line.split(" | ", 5) for line in _read(logs).splitlines()]
    assert all(len(line) == 6 for line in lines)
    actor = "张三甲(1234567890)"

    def actors(fragment):
        return [line[3] for line in lines if fragment in line[5]]

    assert actors("Login succeeded") == [admin_actor, actor]
    assert actors("Login failed") == [actor]
    assert actors("/api/auth/login") == [admin_actor, actor, actor]
    assert actors(path) == [actor, admin_actor, "-", "-"]
    assert actors("/api/auth/me") == ["New(1234567890)"]
    assert actors("bound actor") == ["ab[redacted]"]
    assert get_request_actor() == "-"
    assert format_actor(None, "123", "user") == "123"
    assert format_actor(None, None, "user") == "user"
    assert format_actor(None, None) == "-"


def test_proxy_client_logging(logs, client):
    from starlette.datastructures import Headers
    from app.logging_config import _client_ip

    path = "/api/practice-rating/config"
    forwarded = {"X-Forwarded-For": "203.0.113.11, 127.0.0.1"}
    both = {**forwarded, "X-Real-IP": "2001:db8::2"}
    client.get(path, headers=both)
    proxy = TestClient(client.app, client=("127.0.0.1", 9000))
    proxy.get(path, headers=both)
    proxy.get(path, headers=forwarded)
    proxy.get(path, headers={"X-Real-IP": "127.0.0.1 | forged"})
    clients = [line.split("client=")[1] for line in _read(logs).splitlines() if path in line]
    assert clients == ["testclient", "2001:db8::2", "203.0.113.11", "127.0.0.1"]
    for invalid in ("x" * 65, "192.0.2.1\nfake", "192.0.2.1 192.0.2.2", "192.0.2.1\t"):
        assert _client_ip({"client": ("::1", 9000)}, Headers({"x-real-ip": invalid})) == "::1"


def test_json_actor(logs, client):
    settings = get_settings()
    settings.log_format = "json"
    setup_logging(settings)
    _login(client)
    record = json.loads(_read(logs).splitlines()[-1])["record"]
    assert record["extra"]["actor"] == f"{settings.admin_display_name}(admin)"


def test_practice_worker_actor_on_success_and_failure(logs, client, monkeypatch):
    from app.platforms import user_practice_backfill as backfill

    admin = _login(client)
    response = client.post("/api/admin/users", headers=admin,
                           json={"student_id": "1234567890", "display_name": "Worker"})
    uid = response.json()["user"]["id"]
    manager = backfill.practice_backfill_manager
    manager.enqueue(uid, ["codeforces"])
    assert manager.wait_until_idle(uid)
    assert manager.get_status(uid)["status"] == "completed"

    def fail(*args, **kwargs):
        raise RuntimeError("Test worker failure")

    monkeypatch.setattr(backfill, "sync_user_season_contests", fail)
    manager.enqueue(uid, ["codeforces"])
    assert manager.wait_until_idle(uid)
    assert manager.get_status(uid)["status"] == "failed"
    lines = [line for line in _read(logs).splitlines() if "Practice backfill" in line]
    assert len(lines) == 2
    assert all(line.split(" | ", 5)[3] == "Worker(1234567890)" for line in lines)

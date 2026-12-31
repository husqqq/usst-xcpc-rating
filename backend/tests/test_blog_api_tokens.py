"""Blog PAT authorization, image storage and migration on real PostgreSQL."""
from base64 import b64decode
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from hashlib import sha256
from pathlib import Path
from threading import Barrier

from alembic import command
from alembic.config import Config
import pytest
from sqlalchemy import create_engine, event, func, inspect, select, text
from sqlalchemy.pool import QueuePool

from app import deps
from app.database import SessionLocal
from app.models import BlogApiToken, BlogImage, BlogPost, User, utcnow
from app.security import BLOG_PAT_SCOPES, PAT_PREFIX, create_access_token, hash_password

ROOT = "/api/blogs"
TOKENS = ROOT + "/api-tokens"
PNG = b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGNgAAAAAgABSK+kcQAAAABJRU5ErkJggg==")
WHITE = b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGP4DwABAQEAsTj2FAAAAABJRU5ErkJggg==")
FILES = {"file": ("pic.png", PNG, "image/png")}


def bearer(raw):
    return {"Authorization": "Bearer " + raw}


@pytest.fixture
def actors(client):
    with SessionLocal() as db:
        db.execute(text("TRUNCATE blog_site_settings, blog_categories RESTART IDENTITY CASCADE"))
        admin = db.scalar(select(User).where(User.role == "admin"))
        password = hash_password("pass123")
        members = [User(username=sid, student_id=sid, display_name=sid, password_hash=password)
                   for sid in ("2026010001", "2026010002")]
        db.add_all(members)
        db.commit()
        return [bearer(create_access_token(u.id, u.username, u.role)) for u in [*members, admin]]


def request(client, headers, method, path, status=200, **kw):
    result = client.request(method, path, headers=headers, **kw)
    assert result.status_code == status, (method, path, result.status_code, result.text)
    return result


def issue(client, jwt, **extra):
    response = request(client, jwt, "POST", TOKENS, 201, json={"name": "test", **extra})
    assert response.headers["cache-control"] == "no-store"
    data = response.json()
    assert data["token"].startswith(PAT_PREFIX)
    assert data["item"]["token_prefix"] == data["token"][:20]
    assert data["item"]["status"] == "active"
    assert "token_hash" not in response.text
    return bearer(data["token"]), data["item"]["id"]


def post(client, headers, **kw):
    return request(client, headers, "POST", ROOT, 201, json={"title": "post", **kw}).json()


def test_scope_matrix(client, actors):
    me, _, _ = actors
    single = {scope: issue(client, me, scopes=[scope])[0] for scope in BLOG_PAT_SCOPES}
    original = post(client, me, visibility="draft")
    path = ROOT + "/" + original["slug"]
    routes = [
        ("GET", ROOT + suffix, "blog:read", 200, {})
        for suffix in ("/me", "/categories", "?mine=true", "/" + original["slug"], "/images/mine", "/moments")
    ] + [
        ("POST", ROOT, "blog:write", 201, {"json": {"title": "title"}}),
        ("PATCH", f"{ROOT}/{original['id']}", "blog:write", 200, {"json": {"title": "edit"}}),
        ("POST", ROOT + "/moments", "blog:write", 201, {"json": {"content": "new"}}),
        ("POST", ROOT + "/images", "media:write", 201, {"files": FILES}),
    ]
    for method, url, required, code, kwargs in routes:
        request(client, me, method, url, code, **kwargs)
        for scope, token in single.items():
            request(client, token, method, url, code if scope == required else 403, **kwargs)
    for url in (ROOT + "/me", ROOT + "/images/mine", ROOT + "?mine=true"):
        request(client, {}, "GET", url, 401)
    request(client, {}, "GET", path, 404)
    for slug in ("me", "ME", "api-tokens", "Api-Tokens"):
        request(client, me, "POST", ROOT, 422, json={"title": "reserved", "slug": slug})


def test_admin_pat_is_a_member(client, actors):
    me, _, admin = actors
    token, _ = issue(client, admin)
    public = post(client, me, visibility="team")
    private = post(client, me, visibility="private")
    path = f"{ROOT}/{public['id']}"
    request(client, me, "POST", ROOT + "/moments", 201, json={"content": "hello"})
    category = request(client, admin, "POST", ROOT + "/admin/categories", 201,
                       json={"name": "Disabled", "slug": "disabled", "is_enabled": False}).json()
    for auth, privileged in [(admin, True), (token, False)]:
        info = request(client, auth, "GET", ROOT + "/me").json()
        assert "role" not in info and info["username"] == "admin"
        cats = request(client, auth, "GET", ROOT + "/categories?include_disabled=true").json()
        assert cats["include_disabled"] is privileged
        assert (category["id"] in [item["id"] for item in cats["items"]]) is privileged
        assert request(client, auth, "GET", ROOT).json()["total"] == 1
        detail = request(client, auth, "GET", path).json()
        assert detail["can_moderate"] is detail["can_delete"] is privileged
        assert request(client, auth, "GET", ROOT + "/moments").json()["items"][0]["can_delete"] is privileged
        request(client, auth, "GET", f"{ROOT}/{private['id']}", 404)
        request(client, auth, "PATCH", path, 403, json={"title": "other"})
    own = post(client, token)
    assert own["can_moderate"] is False
    patched = request(client, token, "PATCH", f"{ROOT}/{own['id']}", json={"title": "mine"}).json()
    assert patched["can_moderate"] is False and patched["can_edit"] is True


def test_public_jwt_only_and_moment_like(client, actors):
    me, _, _ = actors
    token, _ = issue(client, me)
    post(client, me, visibility="team")
    post(client, me, visibility="private")
    for suffix in ("/overview", "/authors/2026010001", "/rss.xml", "/sitemap.xml", "/authors", "/activity"):
        url = ROOT + suffix
        anonymous = request(client, {}, "GET", url)
        assert request(client, token, "GET", url).content == anonymous.content
    assert client.get(ROOT + "/authors/2026010001", headers=me).json()["own_counts"]["total"] == 2
    for visibility, code in [("public", 401), ("private", 404)]:
        moment = request(client, me, "POST", ROOT + "/moments", 201,
                         json={"content": "hello", "visibility": visibility}).json()
        url = f"{ROOT}/moments/{moment['id']}/like"
        request(client, {}, "POST", url, code)
        request(client, me, "POST", url)
        request(client, token, "POST", url, 403)


def web_only(client, jwt, token, method, url, code=200, **kw):
    result = request(client, jwt, method, url, code, **kw)
    request(client, token, method, url, 403, **kw)
    return result


def test_jwt_only_blog_routes(client, actors):
    me, other, admin = actors
    token, _ = issue(client, me)
    admin_pat, _ = issue(client, admin)
    path = f"{ROOT}/{post(client, me)['id']}"
    image = request(client, me, "POST", ROOT + "/images", 201, files=FILES).json()
    moment = request(client, me, "POST", ROOT + "/moments", 201, json={"content": "hi"}).json()
    request(client, other, "POST", path + "/comments", 201, json={"content": "other"})
    notice = client.get(ROOT + "/notifications", headers=me).json()["items"][0]

    def check(method, url, code=200, **kw):
        return web_only(client, me, token, method, url, code, **kw)

    check("GET", "/api/auth/me")
    check("GET", ROOT + "/profile/me")
    check("PATCH", ROOT + "/profile/me", json={"nickname": "Nick"})
    check("POST", path + "/bookmark")
    check("POST", path + "/like")
    comment = check("POST", path + "/comments", 201, json={"content": "comment"}).json()
    check("GET", ROOT + "/notifications")
    check("POST", f"{ROOT}/notifications/{notice['id']}/read")
    check("POST", ROOT + "/notifications/read-all")
    check("GET", TOKENS)
    created = check("POST", TOKENS, 201, json={"name": "new"}).json()
    check("DELETE", f"{TOKENS}/{created['item']['id']}")
    for url in (f"{ROOT}/comments/{comment['id']}", f"{ROOT}/moments/{moment['id']}", image["url"], path):
        check("DELETE", url)
        request(client, admin_pat, "DELETE", url, 403)
    # Revoke-all invalidates its own user's PAT, so use another still-valid token for the denial.
    web_only(client, me, admin_pat, "POST", TOKENS + "/revoke-all")
    request(client, token, "GET", ROOT + "/me", 401)


def test_admin_routes(client, actors, monkeypatch):
    from app.platforms import season_practice_backfill as backfill

    me, other, admin = actors
    token, _ = issue(client, admin)
    deleted_pat, deleted_id = issue(client, other)

    def check(method, url, code=200, **kw):
        return web_only(client, admin, token, method, url, code, **kw)

    check("GET", ROOT + "/admin/comments")
    check("PATCH", ROOT + "/admin/site-config", json={"site_title": "Garden"})
    cat = check("POST", ROOT + "/admin/categories", 201, json={"name": "Pat", "slug": "pat"}).json()
    check("PATCH", f"{ROOT}/admin/categories/{cat['id']}", json={"is_enabled": False})
    check("DELETE", f"{ROOT}/admin/categories/{cat['id']}")
    check("PATCH", f"{ROOT}/{post(client, me)['id']}/moderate", json={"is_featured": True})
    check("GET", ROOT + "/analytics/summary")
    check("GET", "/api/admin/users")
    check("DELETE", "/api/admin/users/2026010002", 204)
    request(client, deleted_pat, "GET", ROOT + "/me", 401)
    with SessionLocal() as db:
        assert db.get(BlogApiToken, deleted_id) is None
    monkeypatch.setattr(backfill, "sync_online_contest_list", lambda db: {})
    monkeypatch.setattr(backfill, "sync_all_bound_users", lambda db, **kw: {})
    check("GET", "/api/admin/practice-rating/backfill")
    check("POST", "/api/admin/practice-rating/backfill", 202)
    assert backfill.season_backfill_manager.wait_until_idle()


def test_member_profile_routes(client, actors, monkeypatch):
    from app.routers import profile

    me, _, _ = actors
    token, _ = issue(client, me)
    monkeypatch.setattr(profile, "handles_committed", lambda *args: None)
    monkeypatch.setattr(profile, "refresh_accounts", lambda *args, **kw: None)
    monkeypatch.setattr(profile, "sync_atcoder_direct_contests", lambda *args, **kw: [])
    monkeypatch.setattr(profile, "sync_user_quick_solves", lambda *args, **kw: {"mode": kw["mode"]})
    monkeypatch.setattr(profile.practice_backfill_manager, "request_manual", lambda *args: ({}, 0))

    def check(method, path, **kw):
        web_only(client, me, token, method, "/api/profile/" + path, **kw)

    check("PUT", "handles", json={"atcoder_handles": ["blogtest"], "verify_online": False})
    check("POST", "refresh-external")
    check("POST", "avatar", files=FILES)
    check("DELETE", "avatar")
    check("GET", "practice-sync")
    check("POST", "practice-sync")
    check("POST", "atcoder-verify", json={"text": "abc123"})
    check("POST", "sync-today")
    check("POST", "sync-sheets")


def assert_invalid(client, token, slug):
    for path in (ROOT, ROOT + "/categories", ROOT + "/moments", ROOT + "/" + slug,
                 ROOT + "/me", TOKENS, "/api/auth/me"):
        assert request(client, token, "GET", path, 401).json()["detail"] == "Invalid or expired token"


def test_lifecycle_and_active_limit(client, actors):
    me, other, _ = actors
    slug = post(client, me)["slug"]
    for patch in ({"name": " "}, {"name": "x" * 65}, {"scopes": []}, {"scopes": ["admin"]},
                  {"scopes": ["blog:read"] * 2}, {"expires_at": "2000-01-01T00:00:00Z"}):
        request(client, me, "POST", TOKENS, 422, json={"name": "bad", **patch})
    assert_invalid(client, bearer(PAT_PREFIX + "invalid"), slug)
    first, first_id = issue(client, me, expires_at=(utcnow() + timedelta(days=1)).isoformat())
    raw = first["Authorization"].split()[1]
    with SessionLocal() as db:
        row = db.get(BlogApiToken, first_id)
        assert row.token_hash == sha256(raw.encode()).hexdigest()
        assert row.scopes_json == list(BLOG_PAT_SCOPES)
        user = db.get(User, row.user_id)
        user.is_active = False
        db.commit()
    request(client, first, "GET", ROOT + "/me")
    post(client, first)
    listing = request(client, me, "GET", TOKENS)
    assert raw not in listing.text and "token_hash" not in listing.text and "token_encrypted" not in listing.text
    assert listing.json()["items"][0]["can_reveal"] is True
    assert request(client, other, "GET", TOKENS).json()["items"] == []
    request(client, other, "DELETE", f"{TOKENS}/{first_id}", 404)
    with SessionLocal() as db:
        db.get(BlogApiToken, first_id).expires_at = utcnow() - timedelta(seconds=1)
        db.commit()
    assert_invalid(client, first, slug)
    # Expired tokens are automatically purged on list refresh and never linger.
    assert client.get(TOKENS, headers=me).json()["items"] == []
    with SessionLocal() as db:
        assert db.get(BlogApiToken, first_id) is None
    tokens = [issue(client, me) for _ in range(10)]
    request(client, me, "POST", TOKENS, 409, json={"name": "eleventh"})
    request(client, me, "DELETE", f"{TOKENS}/{tokens[0][1]}")
    assert_invalid(client, tokens[0][0], slug)
    with SessionLocal() as db:
        assert db.get(BlogApiToken, tokens[0][1]) is None
    replacement, _ = issue(client, me)
    foreign, _ = issue(client, other)
    request(client, me, "POST", TOKENS + "/revoke-all")
    for token in (tokens[1][0], replacement):
        assert_invalid(client, token, slug)
    request(client, foreign, "GET", ROOT + "/me")
    assert client.get(TOKENS, headers=me).json()["items"] == []


def test_reveal_api_token_with_password(client, actors):
    me, other, admin = actors
    token_hdr, token_id = issue(client, me)
    admin_pat, _ = issue(client, admin)
    raw = token_hdr["Authorization"].split()[1]

    # PAT cannot call reveal even for itself or as admin.
    request(client, token_hdr, "POST", f"{TOKENS}/{token_id}/reveal", 403, json={"password": "pass123"})
    request(client, admin_pat, "POST", f"{TOKENS}/{token_id}/reveal", 403, json={"password": "pass123"})
    # Wrong password rejected.
    request(client, me, "POST", f"{TOKENS}/{token_id}/reveal", 401, json={"password": "wrong"})
    # Other user cannot view someone else's token.
    request(client, other, "POST", f"{TOKENS}/{token_id}/reveal", 404, json={"password": "pass123"})
    # Valid password reveals exact original token with no-store header.
    revealed = request(client, me, "POST", f"{TOKENS}/{token_id}/reveal", 200, json={"password": "pass123"})
    assert revealed.headers["cache-control"] == "no-store"
    assert revealed.json() == {"id": token_id, "token": raw}

    # Tampered ciphertext fails MAC/integrity check.
    with SessionLocal() as db:
        row = db.get(BlogApiToken, token_id)
        row.token_encrypted = row.token_encrypted[:-4] + "AAAA"
        db.commit()
    request(client, me, "POST", f"{TOKENS}/{token_id}/reveal", 409, json={"password": "pass123"})

    # Legacy token without encrypted payload shows can_reveal=False and returns 409 on reveal.
    with SessionLocal() as db:
        db.get(BlogApiToken, token_id).token_encrypted = None
        db.commit()
    assert request(client, me, "GET", TOKENS).json()["items"][0]["can_reveal"] is False
    request(client, me, "POST", f"{TOKENS}/{token_id}/reveal", 409, json={"password": "pass123"})

    # Expired token is automatically purged on reveal attempt.
    with SessionLocal() as db:
        db.get(BlogApiToken, token_id).expires_at = utcnow() - timedelta(seconds=1)
        db.commit()
    request(client, me, "POST", f"{TOKENS}/{token_id}/reveal", 404, json={"password": "pass123"})
    with SessionLocal() as db:
        assert db.get(BlogApiToken, token_id) is None


@pytest.mark.parametrize("reset", [False, True])
def test_password_version_invalidates_without_using_slots(client, actors, reset):
    me, _, admin = actors
    slug = post(client, me)["slug"]
    old, _ = issue(client, me)
    if reset:
        url = "/api/admin/users/2026010001/reset-password"
        body = {"new_password": "reset123"}
        request(client, issue(client, admin)[0], "POST", url, 403, json=body)
        request(client, admin, "POST", url, json=body)
        response = request(client, {}, "POST", "/api/auth/login",
                           json={"username": "2026010001", "password": "reset123"})
    else:
        url = "/api/auth/change-password"
        body = {"old_password": "pass123", "new_password": "changed123"}
        request(client, old, "POST", url, 403, json=body)
        response = request(client, me, "POST", url, json=body)
    assert_invalid(client, old, slug)
    fresh = bearer(response.json()["access_token"])
    # Password-invalidated tokens are purged automatically on refresh.
    assert request(client, fresh, "GET", TOKENS).json()["items"] == []
    for _ in range(10):
        new, _ = issue(client, fresh)
    request(client, new, "GET", ROOT + "/me")


def last_used(token_id):
    with SessionLocal() as db:
        return db.get(BlogApiToken, token_id).last_used_at


def test_usage_throttle_and_business_rollback(client, actors, monkeypatch):
    me = actors[0]
    token, tid = issue(client, me)
    article = post(client, me, slug="unique")
    url = f"{ROOT}/{article['id']}"
    request(client, token, "GET", ROOT + "/me")
    first = last_used(tid)
    assert first is not None
    with monkeypatch.context() as patch:
        patch.setattr(deps, "_touch_pat_last_used", lambda *args: pytest.fail("scheduled hot-path touch"))
        request(client, token, "GET", ROOT + "/me")
    assert last_used(tid) == first
    with SessionLocal() as db:
        db.get(BlogApiToken, tid).last_used_at = first - timedelta(minutes=6)
        db.commit()
    request(client, token, "GET", ROOT + "/images/mine")
    assert last_used(tid) > first
    failing, _ = issue(client, me)
    request(client, failing, "PATCH", url, 422, json={"title": "new", "category": "missing"})
    request(client, failing, "PATCH", url, 409,
            json={"title": "new", "expected_updated_at": "2001-01-01T00:00:00Z"})
    request(client, failing, "POST", ROOT, 409, json={"title": "duplicate", "slug": "unique"})
    with SessionLocal() as db:
        assert db.get(BlogPost, article["id"]).title == "post"
        assert db.scalar(select(func.count()).select_from(BlogPost)) == 1


def test_single_connection_pool(client, actors, migrated_pg):
    token, tid = issue(client, actors[0])
    engine = create_engine(migrated_pg, poolclass=QueuePool, pool_size=1, max_overflow=0, pool_timeout=0.5)
    old = SessionLocal.kw["bind"]
    try:
        SessionLocal.configure(bind=engine)
        request(client, token, "GET", ROOT + "/me")
        assert engine.pool.checkedout() == 0
        assert last_used(tid) is not None
    finally:
        SessionLocal.configure(bind=old)
        engine.dispose()


def test_touch_lock_contention(client, actors):
    token, tid = issue(client, actors[0])
    with ThreadPoolExecutor(max_workers=1) as pool, SessionLocal() as db:
        db.get(BlogApiToken, tid, with_for_update=True)
        future = pool.submit(client.get, ROOT + "/me", headers=token)
        assert future.result(timeout=2).status_code == 200
        assert last_used(tid) is None
    request(client, token, "GET", ROOT + "/me")
    assert last_used(tid) is not None


def test_deduplication_quota_and_metadata_only(client, actors):
    me, other, _ = actors
    token, _ = issue(client, me)
    url = ROOT + "/images"
    first = request(client, token, "POST", url, 201, files=FILES).json()
    assert not first["deduplicated"]
    foreign = request(client, other, "POST", url, 201, files=FILES).json()
    assert foreign["id"] != first["id"] and not foreign["deduplicated"]
    quota = 100 * 1024 * 1024
    with SessionLocal() as db:
        row = db.get(BlogImage, first["id"])
        assert row.sha256 == sha256(PNG).hexdigest()
        db.add(BlogImage(id="filler", uploader_id=row.uploader_id, content_type="image/png", filename="large",
                         size_bytes=quota - len(PNG), data=b"x", sha256=sha256(b"x").hexdigest()))
        db.commit()
        engine = db.get_bind()

    statements = []

    def capture(conn, cursor, statement, *args):
        if statement.startswith("SELECT"):
            statements.append(statement)

    event.listen(engine, "before_cursor_execute", capture)
    try:
        again = request(client, me, "POST", url, 201, files={"file": ("renamed.png", PNG)}).json()
        assert again == {**first, "deduplicated": True}
        mine = request(client, token, "GET", url + "/mine").json()
        info = request(client, token, "GET", ROOT + "/me").json()
        assert mine["total"] == 2
        assert mine["total_bytes"] == info["total_bytes"] == info["quota_bytes"] == quota
        assert statements and not any("blog_images.data" in statement for statement in statements)
    finally:
        event.remove(engine, "before_cursor_execute", capture)
    request(client, token, "POST", url, 413, files={"file": ("new.png", WHITE)})


def test_concurrent_uploads(client, actors):
    token, _ = issue(client, actors[0])
    barrier = Barrier(5)

    def upload(_):
        barrier.wait(timeout=5)
        return request(client, token, "POST", ROOT + "/images", 201, files=FILES).json()

    with ThreadPoolExecutor(max_workers=5) as pool:
        results = list(pool.map(upload, range(5)))
    assert len({item["id"] for item in results}) == 1
    assert sum(not item["deduplicated"] for item in results) == 1
    with SessionLocal() as db:
        assert db.get_bind().dialect.name == "postgresql"
        assert db.scalar(select(func.count()).select_from(BlogImage)) == 1


def test_0022_migration_roundtrip(client, actors, migrated_pg):
    backend = Path(__file__).resolve().parents[1]
    cfg = Config(str(backend / "alembic.ini"))
    cfg.set_main_option("script_location", str(backend / "alembic"))
    cfg.set_main_option("sqlalchemy.url", migrated_pg)
    previous = "0021_blog_space_permissions"
    with SessionLocal() as db:
        engine = db.get_bind()
        uid = db.scalar(select(User.id).where(User.username == "2026010001"))
    images = [{"id": f"legacy-{i:02}", "uid": uid, "bytes": WHITE if i == 22 else PNG}
              for i in range(45)]
    try:
        command.downgrade(cfg, previous)
        with engine.begin() as conn:
            assert not inspect(conn).has_table("blog_api_tokens")
            assert "sha256" not in {col["name"] for col in inspect(conn).get_columns("blog_images")}
            conn.execute(text(
                "INSERT INTO blog_images (id, uploader_id, content_type, filename, size_bytes, data) "
                "VALUES (:id, :uid, 'image/png', 'legacy.png', :size, :bytes)"
            ), [dict(row, size=len(row["bytes"])) for row in images])
            conn.execute(text("UPDATE blog_images SET created_at = created_at + interval '1 hour' "
                              "WHERE id = 'legacy-00'"))
        command.upgrade(cfg, "head")
        with engine.connect() as conn:
            inspector = inspect(conn)
            assert inspector.has_table("blog_api_tokens")
            token_cols = {col["name"]: col for col in inspector.get_columns("blog_api_tokens")}
            assert "token_encrypted" in token_cols and token_cols["token_encrypted"]["nullable"]
            columns = {col["name"]: col for col in inspector.get_columns("blog_images")}
            assert not columns["sha256"]["nullable"]
            indexes = {idx["name"]: idx for idx in inspector.get_indexes("blog_images")}
            idx = indexes["ix_blog_images_uploader_sha256"]
            assert not idx["unique"] and idx["column_names"] == ["uploader_id", "sha256"]
            actual = dict(conn.execute(text("SELECT id, sha256 FROM blog_images")).all())
            assert actual == {row["id"]: sha256(row["bytes"]).hexdigest() for row in images}
        token, _ = issue(client, actors[0])
        result = request(client, token, "POST", ROOT + "/images", 201, files=FILES).json()
        assert result["id"] == "legacy-01" and result["deduplicated"]
        command.downgrade(cfg, previous)
        with engine.connect() as conn:
            assert not inspect(conn).has_table("blog_api_tokens")
            assert conn.scalar(text("SELECT count(*) FROM blog_images")) == len(images)
    finally:
        command.upgrade(cfg, "head")

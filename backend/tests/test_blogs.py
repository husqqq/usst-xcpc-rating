"""Blog Garden integration tests against the migrated local PostgreSQL fixture."""
from base64 import b64decode
from hashlib import sha256
from datetime import datetime, time, timedelta, timezone
import pytest
from sqlalchemy import select, text

from app.database import SessionLocal
from app.models import BlogImage, BlogPost, User, utcnow
from app.security import create_access_token

ROOT = "/api/blogs"
BLACK_PNG = b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGNgAAAAAgABSK+kcQAAAABJRU5ErkJggg==")
WHITE_PNG = b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGP4DwABAQEAsTj2FAAAAABJRU5ErkJggg==")


@pytest.fixture(autouse=True)
def clean_blog_platform_tables(migrated_pg):
    with SessionLocal() as db:
        db.execute(text("TRUNCATE TABLE blog_site_settings, blog_categories, blog_daily_analytics RESTART IDENTITY CASCADE"))
        db.commit()
    yield


@pytest.fixture
def actors(client):
    with SessionLocal() as db:
        admin = db.scalar(select(User).where(User.role == "admin"))
        members = [User(username=s, student_id=s, display_name="同学" + s, password_hash="unused")
                   for s in ("1001", "1002")]
        db.add_all(members)
        db.commit()
        return [{"Authorization": "Bearer " + create_access_token(u.id, u.username, u.role)}
                for u in [*members, admin]]


def create(client, headers, visibility="public", **extra):
    response = client.post(ROOT, headers=headers, json={
        "title": "动态规划", "content_md": "DP 教程", "visibility": visibility, **extra,
    })
    assert response.status_code == 201, response.text
    return response.json()


def test_visibility(client, actors):
    me, other, admin = actors
    posts = [create(client, me, v, slug="test-" + v, series_name="专题", tags=[v])
             for v in ("public", "team", "private", "draft")]
    for headers, expected in (({}, 1), (other, 2), (admin, 2), (me, 4)):
        assert client.get(ROOT + "?include_private=true", headers=headers).json()["total"] == expected
        for index, post in enumerate(posts):
            path = f"{ROOT}/{post['id']}"
            status = 200 if index < expected else 404
            assert client.get(path, headers=headers).status_code == status
            assert client.get(path + "/comments", headers=headers).status_code == status
            if status == 404 and headers:
                for action in ("/like", "/bookmark"):
                    assert client.post(path + action, headers=headers).status_code == 404
                assert client.delete(path, headers=headers).status_code == 404
                assert client.patch(path, headers=headers, json={"title": "changed"}).status_code == 404
        overview = client.get(ROOT + "/overview", headers=headers).json()
        assert overview["total_posts"] == overview["total_tags"] == min(expected, 2)
        assert overview["series"][0]["post_count"] == min(expected, 2)
        author = client.get(ROOT + "/authors/1001", headers=headers).json()
        assert author["own_counts"] == (dict(public=1, team=1, private=1, draft=1, total=4)
                                        if headers == me else None)
        detail = client.get(ROOT + "/test-public", headers=headers).json()
        assert len(detail["series_posts"]) == min(expected, 2)
        assert len(detail["related_posts"]) == min(expected, 2) - 1
    assert client.get(ROOT + "?mine=true", headers=me).json()["total"] == 4
    assert client.get(ROOT + "?mine=true").status_code == 401


def test_posts(client, actors):
    me, other, admin = actors
    post = create(client, me, slug="dp", tags=["背包", "背包"], category="算法笔记", series_name="入门")
    assert post["tags"] == ["背包"] and post["word_count"] > 0 and post["published_at"]
    path = f"{ROOT}/{post['id']}"
    assert client.get(ROOT + "/dp?track_view=false").json()["view_count"] == 0
    assert client.get(path).json()["view_count"] == 1
    assert client.post(ROOT, headers=me, json={"slug": "dp", "title": "duplicate"}).status_code == 409
    create(client, other, content_md="另一个")
    for sort in ("latest", "likes", "updated", "hot"):
        data = client.get(ROOT, params=dict(sort=sort, q="dp", tag="背包", series="入门",
                                            category="算法笔记", author="1001")).json()
        assert data["total"] == 1 and "content_md" not in data["items"][0]
    assert client.get(ROOT + "?page_size=1&page=2").json()["total_pages"] == 2
    for actor in (other, admin):
        assert client.patch(path, headers=actor, json={"title": "no"}).status_code == 403
    assert client.delete(path, headers=other).status_code == 403
    flags = dict(is_pinned=True, is_featured=True)
    assert client.patch(path + "/moderate", headers=other, json=flags).status_code == 403
    assert client.patch(path + "/moderate", headers=admin, json=flags).json()["can_moderate"]
    assert client.get(ROOT + "?featured=true").json()["items"][0]["is_pinned"]
    for liked in (True, False):
        assert client.post(path + "/like", headers=other).json() == dict(liked=liked, like_count=int(liked))
        assert client.post(path + "/bookmark", headers=other).json() == dict(
            bookmarked=liked, bookmark_count=int(liked))
        assert client.get(ROOT + "?bookmarked=true", headers=other).json()["total"] == int(liked)
        detail = client.get(path, headers=other).json()
        assert detail["viewer_has_liked"] == detail["viewer_has_bookmarked"] == liked
    draft = client.patch(path, headers=me, json={"visibility": "draft", "title": "新标题"}).json()
    assert not draft["is_featured"] and not draft["is_pinned"] and not draft["published_at"]
    assert client.patch(path + "/moderate", headers=admin, json=flags).status_code == 404
    assert client.patch(path, headers=me, json={"visibility": "team"}).json()["published_at"]
    assert client.delete(path, headers=admin).json()["deleted"]
    assert client.get(path, headers=me).status_code == 404


def test_comments(client, actors):
    me, other, admin = actors
    post = create(client, me)
    path = f"{ROOT}/{post['id']}/comments"
    parent = client.post(path, headers=other, json={"content": "Hi"}).json()
    reply = {"content": "Thanks", "parent_id": parent["id"]}
    different = create(client, me)
    assert client.post(f"{ROOT}/{different['id']}/comments", headers=me, json=reply).status_code == 422
    child = client.post(path, headers=me, json=reply).json()
    assert child["parent_id"] == parent["id"]
    assert client.get(path).json()["total"] == 2
    assert client.delete(f"{ROOT}/comments/{child['id']}", headers=other).status_code == 403
    assert client.delete(f"{ROOT}/comments/{parent['id']}", headers=me).json()["comment_count"] == 0
    assert client.get(path).json()["items"] == []
    for actor in (other, admin):
        comment = client.post(path, headers=other, json={"content": "Hi"}).json()
        assert client.delete(f"{ROOT}/comments/{comment['id']}", headers=actor).json()["deleted"]


def test_images_and_validation(client, actors):
    me = actors[0]
    for slug in "overview random activity new mine u images authors comments moments profile archives categories tags about music bangumi settings studio login".split():
        assert client.post(ROOT, headers=me, json={"title": "T", "slug": slug}).status_code == 422
    for key in ("cover_url", "related_problem_url"):
        assert client.post(ROOT, headers=me, json={"title": "T", key: "javascript:alert(1)"}).status_code == 422
    for data in (b"\x89PNG\r\n\x1a\n", b"GIF89a", b"RIFF1234WEBP", b"\xff\xd8\xff"):
        data += b"x" * 12
        response = client.post(ROOT + "/images", headers=me, files={"file": ("image", data)})
        assert response.status_code == 201
        image = client.get(response.json()["url"])
        assert image.content == data and image.headers["x-content-type-options"] == "nosniff"
        assert "immutable" in image.headers["cache-control"]
    for data, status in ((b"<svg></svg>", 400), (b"x" * (10 * 1024**2 + 1), 413)):
        assert client.post(ROOT + "/images", headers=me, files={"file": ("x", data)}).status_code == status


def test_profile(client, actors):
    me = actors[0]
    path = ROOT + "/profile/me"
    assert client.get(path).status_code == 401
    assert client.get(path, headers=me).json()["nickname"] == "同学1001"
    patch = dict(nickname="林月", site_title="物语", site_subtitle="欢迎", bio="ACM", about_md="# Hi",
                 hero_cover_url="preset:sakura-spring",
                 social_links=dict(email="mailto:abc@example.com", website="https://example.com"),
                 theme_config=dict(bg_mode="wallpaper", bg_image_url="/api/blogs/images/abc",
                                   accent_color="#ff00aa", bg_blur=12, petals_enabled=False),
                 playlist=[dict(id="1", title="曲", audio_url="https://example.com/a.mp3")],
                 bangumi=[dict(id=2, title="番", status="watched", score=8, tags=["动画"])])
    assert client.patch(path, json=patch, headers=me).status_code == 200
    updated = client.patch(path, json={"bio": "ACM!"}, headers=me).json()
    assert updated["theme_config"]["bg_blur"] == 12 and updated["playlist"][0]["title"] == "曲"
    assert updated["bangumi"][0]["score"] == 8 and updated["about_md"] == "# Hi"
    assert updated["social_links"] == patch["social_links"] and updated["hero_cover_url"] == patch["hero_cover_url"]
    assert client.get(ROOT + "/authors/1001").json()["profile"] == updated
    author = create(client, me)["author"]
    assert author["nickname"] == "林月" and author["bio"] == "ACM!"
    invalid = "data:text/html,hi"
    for payload in [
        dict(hero_cover_url=invalid), dict(social_links={"email": "javascript:alert(1)"}),
        dict(social_links={"github": invalid}), dict(theme_config={"bg_image_url": invalid}),
        dict(theme_config={"bg_opacity": 2}), dict(theme_config={"bg_blur": 25}),
        dict(playlist=[dict(id=1, title="a", audio_url=invalid)]),
        dict(bangumi=[dict(id=1, title="a", cover_url=invalid)]),
        dict(playlist=patch["playlist"] * 51), dict(bangumi=patch["bangumi"] * 101),
    ]:
        assert client.patch(path, headers=me, json=payload).status_code == 422


def test_moments(client, actors):
    me, other, admin = actors
    path = ROOT + "/moments"
    paths = []
    for visibility in ("public", "team", "private"):
        data = dict(content="AC", images=["https://example.com/a.png"], tags=["比赛"],
                    mood="开心", visibility=visibility)
        response = client.post(path, json=data, headers=me)
        assert response.status_code == 201 and response.json()["can_delete"]
        paths.append(f"{path}/{response.json()['id']}")
    for headers, count in (({}, 1), (other, 2), (admin, 2), (me, 3)):
        assert client.get(path + "?author=1001&tag=比赛&include_private=true", headers=headers).json()["total"] == count
        assert client.get(ROOT + "/overview", headers=headers).json()["total_moments"] == min(count, 2)
    assert client.get(path + "?mine=true", headers=me).json()["total"] == 3
    for actor in (other, admin):
        assert client.post(paths[2] + "/like", headers=actor).status_code == 404
        assert client.delete(paths[2], headers=actor).status_code == 404
    for liked in (True, False):
        assert client.post(paths[1] + "/like", headers=other).json() == dict(liked=liked, like_count=int(liked))
        assert client.get(path + "?visibility=team", headers=other).json()["items"][0]["viewer_has_liked"] == liked
    assert client.delete(paths[0], headers=other).status_code == 403
    assert client.delete(paths[1], headers=admin).json()["deleted"]
    assert client.delete(paths[2], headers=me).json()["deleted"]
    for invalid in (dict(images=["javascript:x"]), dict(images=["https://a.com"] * 10),
                    dict(tags=["a"] * 7), dict(visibility="draft"), dict(content=" ")):
        assert client.post(path, headers=me, json={**data, **invalid}).status_code == 422


def test_profile_first_save_conflict(client, actors):
    path, me = ROOT + "/profile/me", actors[0]
    assert client.get(path, headers=me).json()["updated_at"] is None
    first = client.patch(path, headers=me, json={
        "expect_uninitialized": True, "playlist": [{"id": "a", "title": "A"}],
    })
    assert first.status_code == 200 and first.json()["updated_at"]
    second = client.patch(path, headers=me, json={
        "expect_uninitialized": True, "playlist": [{"id": "b", "title": "B"}],
    })
    assert second.status_code == 409
    assert second.json()["detail"] == "个人资料已在其他标签页或设备更新，请刷新并核对后再保存"
    saved = client.get(path, headers=me).json()
    assert saved == first.json()
    assert [track["id"] for track in saved["playlist"]] == ["a"]


def test_profile_version_conflict_and_retry(client, actors, monkeypatch):
    path, me = ROOT + "/profile/me", actors[0]
    now = utcnow()
    monkeypatch.setattr("app.routers.blogs.utcnow", lambda: now)
    initial = client.patch(path, headers=me, json={"bio": "hello"}).json()
    t1 = datetime.fromisoformat(initial["updated_at"])
    first = client.patch(path, headers=me, json={
        "expected_updated_at": t1.astimezone(timezone(timedelta(hours=8))).isoformat(),
        "playlist": [{"id": "a", "title": "A"}],
    })
    assert first.status_code == 200
    t2 = datetime.fromisoformat(first.json()["updated_at"])
    assert t2 > t1
    edit = {"bangumi": [{"id": "b", "title": "B"}], "expected_updated_at": initial["updated_at"]}
    assert client.patch(path, headers=me, json=edit).status_code == 409
    saved = client.get(path, headers=me).json()
    assert saved == first.json() and saved["bangumi"] == []
    edit["expected_updated_at"] = t2.astimezone(timezone.utc).replace(tzinfo=None).isoformat()
    retry = client.patch(path, headers=me, json=edit)
    assert retry.status_code == 200
    assert retry.json()["bangumi"][0]["id"] == "b"
    assert retry.json()["playlist"][0]["id"] == "a"
    legacy = client.patch(path, headers=me, json={"bio": "new"}).json()
    assert datetime.fromisoformat(legacy["updated_at"]) > datetime.fromisoformat(retry.json()["updated_at"])
    assert legacy["playlist"] == retry.json()["playlist"]


def test_profile_invalid_preconditions(client, actors):
    path, me = ROOT + "/profile/me", actors[0]
    patch = {"expected_updated_at": utcnow().isoformat(), "bio": "hello"}
    assert client.patch(path, headers=me, json={**patch, "expect_uninitialized": True}).status_code == 422
    assert client.patch(path, headers=me, json=patch).status_code == 409
    assert client.get(path, headers=me).json()["updated_at"] is None


def test_profile_versioned_theme_merge(client, actors):
    path, me = ROOT + "/profile/me", actors[0]
    initial = client.patch(path, headers=me, json={"theme_config": {
        "bg_blur": 12, "ambient_effect": "firefly", "visible_modules": {"music": False},
    }}).json()
    response = client.patch(path, headers=me, json={
        "expected_updated_at": initial["updated_at"],
        "theme_config": {"petals_enabled": False, "visible_modules": {"bangumi": False}},
    })
    assert response.status_code == 200
    theme = response.json()["theme_config"]
    assert theme["bg_blur"] == 12 and theme["ambient_effect"] == "off"
    assert theme["visible_modules"] == {**initial["theme_config"]["visible_modules"], "bangumi": False}
    assert client.get(path, headers=me).json()["theme_config"] == theme


def test_theme_personalization(client, actors):
    path = ROOT + "/profile/me"

    def patch(**theme):
        response = client.patch(path, headers=actors[0], json={"theme_config": theme})
        assert response.status_code == 200, response.text
        return response.json()["theme_config"]

    assert patch(petals_enabled=False)["ambient_effect"] == "off"
    settings = dict(font_family="custom", font_scale="xlarge", ambient_effect="firefly",
                    click_effect="hearts", announcement="欢迎来访")
    patch(**settings, custom_font="  Noto Serif 中文;{}<>  ", visible_modules={"music": False})
    updated = patch(visible_modules={"bangumi": False})
    assert settings.items() <= updated.items()
    assert updated["custom_font"] == "Noto Serif 中文"
    assert updated["visible_modules"] == dict(moments=True, music=False, bangumi=False,
                                              about=True, archives=True, social=True, stats=True)
    assert patch(announcement=None)["announcement"] is None
    assert patch(petals_enabled=True)["ambient_effect"] == "firefly"
    assert patch(petals_enabled=False)["ambient_effect"] == "off"
    assert patch(petals_enabled=True)["ambient_effect"] == "sakura"
    assert patch(petals_enabled=False, ambient_effect="snow")["ambient_effect"] == "snow"


def test_random_posts(client, actors):
    for visibility in ("public", "team", "private", "draft"):
        create(client, actors[0], visibility, slug="post-" + visibility)
    path = ROOT + "/random"
    for headers, expected in (({}, {"public"}), (actors[0], {"public", "team"})):
        items = client.get(path, headers=headers).json()["items"]
        assert {post["visibility"] for post in items} == expected
        assert all("content_md" not in post for post in items)
        items = client.get(path, headers=headers, params={"exclude_slug": "post-public"}).json()["items"]
        assert {post["visibility"] for post in items} == expected - {"public"}
    assert len(client.get(path + "?limit=1", headers=actors[0]).json()["items"]) == 1
    assert client.get(path + "?limit=11").status_code == 422


def test_activity(client, actors):
    me, other, _ = actors
    zone = timezone(timedelta(hours=8))
    today = utcnow().astimezone(zone).date()
    midnight = datetime.combine(today, time.min, zone)
    first = midnight - timedelta(days=364)
    posts = [create(client, me, visibility) for visibility in ("public", "team", "private", "draft")]
    fallback = create(client, other)
    expired = create(client, other)
    with SessionLocal() as db:
        for post in posts:
            db.get(BlogPost, post["id"]).published_at = first
        row = db.get(BlogPost, fallback["id"])
        row.published_at = None
        row.created_at = midnight - timedelta(seconds=1)
        db.get(BlogPost, expired["id"]).published_at = first - timedelta(seconds=1)
        db.commit()
    path = ROOT + "/activity"
    yesterday = {"date": (today - timedelta(days=1)).isoformat(), "count": 1}
    for headers, count in (({}, 1), (me, 2)):
        day = {"date": first.date().isoformat(), "count": count}
        assert client.get(path, headers=headers).json() == {"days": [day, yesterday], "total": count + 1}
        assert client.get(path + "?author=1001", headers=headers).json() == {"days": [day], "total": count}


def test_clear_profile_fields(client, actors):
    path = ROOT + "/profile/me"
    response = client.patch(path, headers=actors[0], json={
        "playlist": [dict(id="1", title="Song", artist="A", note=None),
                     dict(id="2", title="Other", artist=None, note="  text  ")],
        "bangumi": [dict(id=1, title="Series", comment=None, progress=None)],
        "social_links": {"github": None, "bilibili": "", "email": "  "},
    })
    assert response.status_code == 200, response.text
    profile = response.json()
    assert profile["playlist"][0]["note"] == ""
    assert profile["playlist"][1]["artist"] == ""
    assert profile["playlist"][1]["note"] == "text"
    assert profile["bangumi"][0]["comment"] == profile["bangumi"][0]["progress"] == ""
    assert profile["social_links"] == {}
    assert client.patch(path, headers=actors[0], json={
        "playlist": [dict(id=1, title="Song", note="x" * 201)]
    }).status_code == 422


def test_hidden_author_modules(client, actors):
    me, other, admin = actors
    modules = dict(music=False, bangumi=False, about=False, social=False, moments=False, archives=False, stats=False)
    response = client.patch(ROOT + "/profile/me", headers=me, json={
        "theme_config": {"visible_modules": modules},
        "playlist": [dict(id=1, title="Song")],
        "bangumi": [dict(id=2, title="Series")],
        "social_links": {"github": "https://github.com/example"},
        "about_md": "Hello",
    })
    assert response.status_code == 200, response.text
    moment = client.post(ROOT + "/moments", headers=me, json={"content": "Hi"})
    assert moment.status_code == 201
    moment_path = f"{ROOT}/moments/{moment.json()['id']}"
    create(client, other)
    post = create(client, me, tags=["DP"], series_name="Series")
    with SessionLocal() as db:
        row = db.get(BlogPost, post["id"])
        row.view_count = row.like_count = row.comment_count = 1
        db.commit()
    activity = ROOT + "/activity?author=1001"
    stats = ("post_count", "total_views", "total_likes", "total_comments", "moment_count")
    archives = ("categories", "tags", "series")
    author = ROOT + "/authors/1001"
    feed = ROOT + "/moments?author=1001&page_size=3"
    for headers in ({}, other, admin):
        data = client.get(author, headers=headers).json()
        assert all(data[key] == 0 for key in stats)
        assert all(data[key] == [] for key in archives)
        assert client.get(activity, headers=headers).json() == {"days": [], "total": 0}
        for key, empty in dict(playlist=[], bangumi=[], social_links={}, about_md="").items():
            assert data["profile"][key] == empty
        assert client.get(feed, headers=headers).json() == dict(
            items=[], total=0, page=1, page_size=3, total_pages=0)
    owner = client.get(author, headers=me).json()
    assert owner["profile"] == response.json()
    assert owner["profile"]["playlist"][0]["id"] == "1"
    assert owner["profile"]["bangumi"][0]["id"] == "2"
    assert all(owner[key] == 1 for key in stats)
    assert all(owner[key] for key in archives)
    assert client.get(activity, headers=me).json()["total"] == 1
    assert client.get(feed, headers=me).json()["items"][0]["content"] == "Hi"

    for headers in ({}, other, admin, me):
        own = headers == me
        overview = client.get(ROOT + "/overview", headers=headers).json()
        assert overview["total_moments"] == int(own)
        assert overview["total_posts"] == 2
        directory = client.get(ROOT + "/authors", headers=headers).json()["items"]
        for rows in (directory, overview["top_authors"]):
            assert [row["author_key"] for row in rows] == (["1001", "1002"] if own else ["1002", "1001"])
            target = rows[0 if own else 1]
            assert all(target[key] == int(own) for key in ("post_count", "total_views", "total_likes"))
        timeline = client.get(ROOT + "/moments", headers=headers).json()
        assert timeline["total"] == int(own)
        assert [item["id"] for item in timeline["items"]] == ([moment.json()["id"]] if own else [])
        like = client.post(moment_path + "/like", headers=headers)
        assert like.status_code == (200 if own else 404)
        if own:
            assert like.json() == dict(liked=True, like_count=1)
    assert client.delete(moment_path, headers=admin).status_code == 404

    # Stats alone must hide the moment count even when the feed is visible.
    for enabled in (False, True):
        switches = dict(moments=True, stats=enabled, archives=not enabled)
        assert client.patch(ROOT + "/profile/me", headers=me, json={
            "theme_config": {"visible_modules": switches},
        }).status_code == 200
        data = client.get(author).json()
        assert all(data[key] == int(enabled) for key in stats)
        assert all(bool(data[key]) != enabled for key in archives)
        assert client.get(activity).json()["total"] == int(enabled)
        assert client.get(feed).json()["total"] == 1
    assert client.post(moment_path + "/like").status_code == 401
    client.patch(ROOT + "/profile/me", headers=me, json={"theme_config": {"visible_modules": modules}})
    assert client.delete(moment_path, headers=me).json()["deleted"]


@pytest.mark.parametrize("fields", [{}, {"summary": None}])
def test_auto_summary(client, actors, fields):
    me = actors[0]
    post = create(client, me, content_md="# 标题\n\n**学习** [DP](https://example.org) 和 `code`",
                  tags=[" DP ", "DP"], **fields)
    assert post["summary"] == "标题 学习 DP 和 code"
    assert post["tags"] == ["DP"]
    path = f"{ROOT}/{post['id']}"
    edited = client.patch(path, headers=me, json={"content_md": "replacement body"})
    assert edited.json()["summary"] == "replacement body"
    resent = client.patch(path, headers=me, json={"summary": "replacement body", "content_md": "third body"})
    assert resent.json()["summary"] == "third body"
    # Resubmitting an unchanged auto-summary WITHOUT content_md must preserve auto provenance.
    touch_only = client.patch(path, headers=me, json={"title": "Renamed", "summary": "third body"})
    assert touch_only.status_code == 200 and touch_only.json()["summary"] == "third body"
    after_touch = client.patch(path, headers=me, json={"content_md": "regenerated after touch"})
    assert after_touch.json()["summary"] == "regenerated after touch"
    custom = client.patch(path, headers=me, json={"summary": "custom intro", "content_md": "fourth body"})
    assert custom.json()["summary"] == "custom intro"
    kept = client.patch(path, headers=me, json={"content_md": "fifth body"})
    assert kept.json()["summary"] == "custom intro"
    cleared = client.patch(path, headers=me, json={"summary": " ", "content_md": "文" * 200})
    assert cleared.json()["summary"] == "文" * 180
    re_auto = client.patch(path, headers=me, json={"content_md": "auto again"})
    assert re_auto.json()["summary"] == "auto again"
    # Authored summary identical to excerpt must preserve manual provenance across body edits.
    same = create(client, me, content_md="Introduction", summary="Introduction")
    same_path = f"{ROOT}/{same['id']}"
    assert client.patch(same_path, headers=me, json={"content_md": "Replacement"}).json()["summary"] == "Introduction"
    for invalid in ({"tags": ["t" * 33]}, {"tags": list("abcdefghijk")}, {"content_md": "x" * 200_001}):
        assert client.patch(path, headers=me, json=invalid).status_code == 422


def test_author_search_and_short_color(client, actors):
    me, other, _ = actors
    post = create(client, me)
    create(client, other)
    for query in ("同学1001", "1001", "小花园"):
        if query == "小花园":
            profile = client.patch(ROOT + "/profile/me", headers=me, json={
                "nickname": query, "theme_config": {"accent_color": "#f8a"},
            }).json()
            assert profile["theme_config"]["accent_color"] == "#ff88aa"
        result = client.get(ROOT, params={"q": query}).json()
        assert [item["id"] for item in result["items"]] == [post["id"]]


def test_record_view(client, actors):
    me, other, _ = actors
    for visibility in ("public", "team", "private", "draft"):
        post = create(client, me, visibility)
        path = f"{ROOT}/{post['id']}"
        if visibility != "public":
            assert client.post(path + "/view").status_code == 404
        if visibility in ("public", "team"):
            headers = {} if visibility == "public" else other
            assert client.post(path + "/view", headers=headers).json() == {"view_count": 1}
        else:
            assert client.post(path + "/view", headers=other).status_code == 404
        if visibility == "draft":
            assert client.post(path + "/view", headers=me).json() == {"view_count": 0}
            assert client.get(path, headers=me).json()["view_count"] == 0
        expected = int(visibility in ("public", "team"))
        assert client.get(path + "?track_view=false", headers=me).json()["view_count"] == expected


def test_legacy_post_edits(client, actors):
    me = actors[0]
    post = create(client, me)
    path = f"{ROOT}/{post['id']}"
    content = "x" * 200_001
    tags = ["t" * 64, *list("abcdefghij")]
    with SessionLocal() as db:
        row = db.get(BlogPost, post["id"])
        row.content_md = content
        row.tags_json = tags
        db.commit()
    full = dict(slug=post["slug"], summary=post["summary"], content_md=content, tags=tags,
                category=post["category"], visibility="public", cover_url=None, series_name=None,
                related_contest_slug=None, related_problem_url=None)
    for payload in (dict(title="Partial"), dict(full, title="Full")):
        response = client.patch(path, headers=me, json=payload)
        assert response.status_code == 200, response.text
        data = response.json()
        assert data["title"] == payload["title"]
        assert data["content_md"] == content and data["tags"] == tags
    for invalid in (dict(content_md=content + "y"), dict(tags=["t" * 33]), dict(tags=list("abcdefghijk"))):
        assert client.patch(path, headers=me, json=invalid).status_code == 422
        assert client.post(ROOT, headers=me, json=dict(title="New", **invalid)).status_code == 422


def test_author_directory(client, actors):
    me, other, admin = actors
    create(client, me)
    second = create(client, other)
    create(client, other, "team")
    create(client, admin, "private")
    create(client, admin, "draft")
    path = ROOT + "/authors"
    for headers, expected in (({}, [("1001", 1), ("1002", 1)]), (me, [("1002", 2), ("1001", 1)])):
        for page, (key, count) in enumerate(expected, 1):
            data = client.get(path, headers=headers, params=dict(page=page, page_size=1)).json()
            assert data["total"] == 2 and data["page"] == page and data["page_size"] == 1
            item, = data["items"]
            assert item["author_key"] == item["author"]["student_id"] == key
            assert item["post_count"] == count
            assert item["total_views"] == item["total_likes"] == 0
        assert client.get(path + "?page=3&page_size=1", headers=headers).json()["items"] == []
    assert client.post(f"{ROOT}/{second['id']}/view").status_code == 200
    first = client.get(path).json()["items"][0]
    assert first["author_key"] == "1002" and first["total_views"] == 1


def test_site_config_and_broadcast(client, actors):
    me, _, admin = actors
    for slug in ("site-config", "rss.xml", "sitemap.xml", "notifications", "analytics", "admin"):
        assert client.post(ROOT, headers=me, json={"title": "T", "slug": slug}).status_code == 422
    cfg = client.get(ROOT + "/site-config").json()
    assert cfg["broadcast_active"] is False and cfg["broadcast_version"] == 1
    assert cfg["comments_enabled"] is True and cfg["festival_mode"] == "none" and cfg["analytics_enabled"] is True
    assert client.patch(ROOT + "/admin/site-config", json={"site_title": "X"}).status_code == 401
    assert client.patch(ROOT + "/admin/site-config", headers=me, json={"site_title": "X"}).status_code == 403

    updated = client.patch(ROOT + "/admin/site-config", headers=admin, json={
        "broadcast_enabled": True, "broadcast_title": "训练通知", "broadcast_content": "今晚 19:00 模拟赛",
        "broadcast_level": "warning", "festival_mode": "sakura-fest",
    }).json()
    assert updated["broadcast_active"] is True and updated["broadcast_version"] == 2
    assert updated["broadcast_level"] == "warning" and updated["festival_mode"] == "sakura-fest"

    updated2 = client.patch(ROOT + "/admin/site-config", headers=admin, json={"broadcast_content": "改期至 19:30"}).json()
    assert updated2["broadcast_version"] == 3
    same_ver = client.patch(ROOT + "/admin/site-config", headers=admin, json={"site_title": "新博客园"}).json()
    assert same_ver["broadcast_version"] == 3 and same_ver["site_title"] == "新博客园"

    past = (utcnow() - timedelta(minutes=5)).isoformat()
    expired = client.patch(ROOT + "/admin/site-config", headers=admin, json={"broadcast_expires_at": past}).json()
    assert expired["broadcast_active"] is False
    future = (utcnow() + timedelta(hours=1)).isoformat()
    active_again = client.patch(ROOT + "/admin/site-config", headers=admin, json={"broadcast_expires_at": future}).json()
    assert active_again["broadcast_active"] is True

    for invalid in (
        {"broadcast_level": "critical"},
        {"festival_mode": "halloween"},
        {"hero_cover_url": "javascript:alert(1)"},
        {"site_title": ""},
    ):
        assert client.patch(ROOT + "/admin/site-config", headers=admin, json=invalid).status_code == 422


def test_category_patch_stale_tab_and_partial_retry(client, actors, monkeypatch):
    _, _, admin = actors
    listing = ROOT + "/categories?include_disabled=true"
    tab_a = client.get(listing, headers=admin).json()["items"][0]
    tab_b = client.get(listing, headers=admin).json()["items"][0]
    assert tab_a == tab_b and tab_a["is_enabled"] is True
    path = f"{ROOT}/admin/categories/{tab_a['id']}"
    t0 = datetime.fromisoformat(tab_b["updated_at"])
    monkeypatch.setattr("app.routers.blogs.utcnow", lambda: t0)
    disabled = client.patch(path, headers=admin, json={
        "is_enabled": False, "expected_updated_at": t0.astimezone(timezone(timedelta(hours=8))).isoformat(),
    })
    assert disabled.status_code == 200
    t1 = datetime.fromisoformat(disabled.json()["updated_at"])
    assert t1 > t0 and disabled.json()["is_enabled"] is False

    edit = {"description": "更新说明", "expected_updated_at": tab_a["updated_at"]}
    stale = client.patch(path, headers=admin, json=edit)
    assert stale.status_code == 409
    items = client.get(listing, headers=admin).json()["items"]
    saved = next(item for item in items if item["id"] == tab_a["id"])
    assert saved["is_enabled"] is False and saved["description"] == tab_a["description"]
    assert datetime.fromisoformat(saved["updated_at"]) == t1

    edit["expected_updated_at"] = t1.astimezone(timezone.utc).replace(tzinfo=None).isoformat()
    retry = client.patch(path, headers=admin, json=edit)
    assert retry.status_code == 200
    assert retry.json()["description"] == edit["description"]
    assert retry.json()["is_enabled"] is False
    assert datetime.fromisoformat(retry.json()["updated_at"]) > t1

    legacy = client.patch(path, headers=admin, json={"description": "兼容旧版"})
    assert legacy.status_code == 200 and legacy.json()["is_enabled"] is False


def test_categories_crud(client, actors):
    me, _, admin = actors
    seeded = client.get(ROOT + "/categories").json()
    assert len(seeded["items"]) == 6 and seeded["include_disabled"] is False
    assert [item["name"] for item in seeded["items"]] == [
        "题解", "算法笔记", "比赛游记", "模板整理", "学习随笔", "经验分享"
    ]
    assert client.post(ROOT + "/admin/categories", headers=me, json={"name": "杂谈", "slug": "misc"}).status_code == 403
    created = client.post(ROOT + "/admin/categories", headers=admin, json={
        "name": "数学专题", "slug": "math", "color": "#abc", "sort_order": 0,
    })
    assert created.status_code == 201 and created.json()["color"] == "#aabbcc"
    cid = created.json()["id"]
    assert client.post(ROOT + "/admin/categories", headers=admin, json={"name": "数学专题", "slug": "math2"}).status_code == 409
    assert client.post(ROOT + "/admin/categories", headers=admin, json={"name": "数论", "slug": "math"}).status_code == 409

    patched = client.patch(ROOT + f"/admin/categories/{cid}", headers=admin, json={
        "is_enabled": False, "color": "#0f8", "sort_order": -1,
    }).json()
    assert patched["is_enabled"] is False and patched["color"] == "#00ff88"
    assert all(item["id"] != cid for item in client.get(ROOT + "/categories?include_disabled=true", headers=me).json()["items"])
    admin_list = client.get(ROOT + "/categories?include_disabled=true", headers=admin).json()
    assert admin_list["include_disabled"] is True and admin_list["items"][0]["id"] == cid

    assert client.delete(ROOT + f"/admin/categories/{cid}", headers=me).status_code == 403
    assert client.delete(ROOT + f"/admin/categories/{cid}", headers=admin).json() == {"deleted": True, "id": cid}
    assert client.delete(ROOT + f"/admin/categories/{cid}", headers=admin).status_code == 404


def test_rss_and_sitemap(client, actors):
    me, other, _ = actors
    create(client, me, "public", slug="pub-1", title="A & B <DP>")
    create(client, me, "public", slug="pub-locked", title="Locked Secret", password="pw")
    create(client, me, "team", slug="team-1", title="Team Only")
    create(client, me, "private", slug="priv-1", title="Private Only")
    create(client, me, "draft", slug="draft-1", title="Draft Only")
    create(client, other, "private", slug="other-priv", title="Other Private")

    rss = client.get(ROOT + "/rss.xml")
    assert rss.status_code == 200 and "application/rss+xml" in rss.headers["content-type"]
    assert "A &amp; B &lt;DP&gt;" in rss.text and "/post/pub-1" in rss.text
    for secret in ("pub-locked", "team-1", "priv-1", "draft-1", "other-priv"):
        assert secret not in rss.text

    author_rss = client.get(ROOT + "/authors/1001/rss.xml")
    assert author_rss.status_code == 200 and "/post/pub-1" in author_rss.text
    assert "pub-locked" not in author_rss.text
    assert client.get(ROOT + "/authors/unknown-user/rss.xml").status_code == 404

    sm = client.get(ROOT + "/sitemap.xml")
    assert sm.status_code == 200 and "application/xml" in sm.headers["content-type"]
    for expected in ("/archives", "/categories", "/tags", "/bloggers", "/post/pub-1", "/u/1001"):
        assert expected in sm.text
    for excluded in ("/authors", "pub-locked", "team-1", "priv-1", "draft-1", "/u/1002"):
        assert excluded not in sm.text


def test_password_summary_provenance(client, actors):
    me, other, _ = actors
    post = create(client, me, password="pw", content_md="Original body")
    path = f"{ROOT}/{post['id']}"

    def check_detail(expected_summary, *, auto):
        author = client.get(path, headers=me).json()
        assert author["summary"] == expected_summary
        assert author["summary_is_auto"] is auto
        assert author["summary_confirmed"] is True
        for headers in ({}, other):
            locked = client.get(path, headers=headers).json()
            assert locked["is_unlocked"] is False
            assert locked["summary"] == ("" if auto else expected_summary)
            assert locked["summary_is_auto"] is None
            assert locked["summary_confirmed"] is None

    check_detail("Original body", auto=True)
    assert client.patch(path, headers=me, json={"content_md": "**Updated** body"}).status_code == 200
    check_detail("Updated body", auto=True)
    assert client.patch(path, headers=me, json={"summary": "Public teaser"}).status_code == 200
    check_detail("Public teaser", auto=False)
    assert client.patch(path, headers=me, json={"summary": ""}).status_code == 200
    check_detail("Updated body", auto=True)


def test_post_password_protection(client, actors):
    me, other, _ = actors
    post = create(client, me, "public", slug="locked-post", content_md="绝密题解", password="secret")
    assert "password_hash" not in post
    assert post["is_password_protected"] is True and post["is_unlocked"] is True and post["content_md"] == "绝密题解"

    listed = client.get(ROOT).json()["items"][0]
    assert listed["is_password_protected"] is True and listed["comments_enabled"] is True and "password_hash" not in listed

    path = f"{ROOT}/{post['id']}"
    for headers in ({}, other):
        locked_detail = client.get(path, headers=headers).json()
        assert locked_detail["is_password_protected"] is True and locked_detail["is_unlocked"] is False
        assert locked_detail["content_md"] == "" and "password_hash" not in locked_detail
        assert client.get(path + "/comments", headers=headers).json() == {"items": [], "total": 0, "locked": True}
    assert client.post(path + "/comments", headers=other, json={"content": "Hi"}).status_code == 403
    assert client.post(path + "/unlock", headers=other, json={"password": "wrong"}).status_code == 403

    unlock = client.post(path + "/unlock", headers=other, json={"password": "secret"})
    assert unlock.status_code == 200 and unlock.json()["unlocked"] is True
    token = unlock.json()["unlock_token"]
    unlock_headers = {**other, "X-Post-Unlock-Token": token}
    unlocked_detail = client.get(path, headers=unlock_headers).json()
    assert unlocked_detail["is_unlocked"] is True and unlocked_detail["content_md"] == "绝密题解"
    assert client.get(path + "/comments", headers=unlock_headers).json()["locked"] is False
    assert client.post(path + "/comments", headers=unlock_headers, json={"content": "Unlocked comment"}).status_code == 201

    # Partial edit without password fields preserves password protection; changing password invalidates old token.
    client.patch(path, headers=me, json={"title": "新标题"})
    assert client.get(path, headers=unlock_headers).json()["is_unlocked"] is True
    client.patch(path, headers=me, json={"password": "new-secret"})
    assert client.get(path, headers=unlock_headers).json()["is_unlocked"] is False
    assert client.get(path + "/comments", headers=unlock_headers).json()["locked"] is True
    assert client.post(path + "/comments", headers=unlock_headers, json={"content": "Stale"}).status_code == 403

    # Clear password removes protection completely.
    cleared = client.patch(path, headers=me, json={"clear_password": True}).json()
    assert cleared["is_password_protected"] is False
    assert client.get(path, headers=other).json()["content_md"] == "绝密题解"

    priv = create(client, me, "private", password="pw")
    assert client.post(f"{ROOT}/{priv['id']}/unlock", headers=other, json={"password": "pw"}).status_code == 404


def test_media_library_and_quota(client, actors):
    me, other, admin = actors
    png = BLACK_PNG
    img1 = client.post(ROOT + "/images", headers=me, files={"file": ("one.png", png)}).json()
    img2 = client.post(ROOT + "/images", headers=me, files={"file": ("two.png", WHITE_PNG)}).json()

    create(client, me, cover_url=img1["url"], content_md=f"![pic]({img1['url']})")
    client.post(ROOT + "/moments", headers=me, json={"content": "pic", "images": [img1["url"]]})
    client.patch(ROOT + "/profile/me", headers=me, json={"theme_config": {"bg_image_url": img1["url"]}})

    mine = client.get(ROOT + "/images/mine", headers=me).json()
    assert mine["total"] == 2 and mine["total_bytes"] == len(png) + len(WHITE_PNG)
    assert mine["quota_bytes"] == 100 * 1024 * 1024
    refs = {item["id"]: item["ref_count"] for item in mine["items"]}
    assert refs == {img1["id"]: 3, img2["id"]: 0}

    assert client.delete(img2["url"], headers=other).status_code == 403
    assert client.delete(img2["url"], headers=me).json() == {"deleted": True, "id": img2["id"]}
    assert client.delete(img1["url"], headers=admin).json() == {"deleted": True, "id": img1["id"]}
    assert client.delete(img1["url"], headers=me).status_code == 404

    with SessionLocal() as db:
        me_user = db.scalar(select(User).where(User.username == "1001"))
        db.add(BlogImage(
            id="quota-filler", uploader_id=me_user.id, content_type="image/png",
            filename="big.png", size_bytes=100 * 1024 * 1024 - 10, data=b"x", sha256=sha256(b"x").hexdigest(),
        ))
        db.commit()
    assert client.post(ROOT + "/images", headers=me, files={"file": ("over.png", png)}).status_code == 413


def test_comments_toggle_notifications_and_admin_moderation(client, actors):
    me, other, admin = actors
    post = create(client, me, "public", slug="discuss")
    priv = create(client, me, "private", slug="secret-discuss")
    path = f"{ROOT}/{post['id']}/comments"

    # Global & per-post comment toggles
    client.patch(ROOT + "/admin/site-config", headers=admin, json={"comments_enabled": False})
    assert client.post(path, headers=other, json={"content": "Blocked global"}).status_code == 403
    client.patch(ROOT + "/admin/site-config", headers=admin, json={"comments_enabled": True})
    client.patch(f"{ROOT}/{post['id']}", headers=me, json={"comments_enabled": False})
    assert client.post(path, headers=other, json={"content": "Blocked post"}).status_code == 403
    client.patch(f"{ROOT}/{post['id']}", headers=me, json={"comments_enabled": True})

    # Notifications creation & visibility filtering
    c1 = client.post(path, headers=other, json={"content": "First comment"}).json()
    c2 = client.post(path, headers=me, json={"content": "Author reply", "parent_id": c1["id"]}).json()
    c3 = client.post(path, headers=admin, json={"content": "Admin reply", "parent_id": c1["id"]}).json()
    client.post(f"{ROOT}/{priv['id']}/comments", headers=me, json={"content": "Private note"})

    me_notifs = client.get(ROOT + "/notifications", headers=me).json()
    assert me_notifs["unread_count"] == 2 and me_notifs["total"] == 2
    assert [n["kind"] for n in me_notifs["items"]] == ["comment", "comment"]

    other_notifs = client.get(ROOT + "/notifications", headers=other).json()
    assert other_notifs["unread_count"] == 2 and [n["kind"] for n in other_notifs["items"]] == ["reply", "reply"]

    nid = me_notifs["items"][0]["id"]
    assert client.post(f"{ROOT}/notifications/{nid}/read", headers=other).status_code == 403
    assert client.post(f"{ROOT}/notifications/{nid}/read", headers=me).json() == {"id": nid, "is_read": True}
    assert client.get(ROOT + "/notifications", headers=me).json()["unread_count"] == 1
    assert client.post(ROOT + "/notifications/read-all", headers=me).json() == {"ok": True}
    assert client.get(ROOT + "/notifications", headers=me).json()["unread_count"] == 0

    # Admin moderation excludes private/draft posts
    assert client.get(ROOT + "/admin/comments", headers=me).status_code == 403
    mod = client.get(ROOT + "/admin/comments", headers=admin).json()
    assert mod["total"] == 3 and {item["id"] for item in mod["items"]} == {c1["id"], c2["id"], c3["id"]}

    # Turning post private hides its notifications from non-authors
    client.patch(f"{ROOT}/{post['id']}", headers=me, json={"visibility": "private"})
    hidden_notifs = client.get(ROOT + "/notifications", headers=other).json()
    assert hidden_notifs["total"] == 0 and hidden_notifs["unread_count"] == 0


def test_analytics(client, actors):
    me, _, admin = actors
    assert client.post(ROOT + "/analytics/hit", json={"path": "/post/dp?tab=1#top"}).json() == {"ok": True}
    assert client.post(ROOT + "/analytics/hit", json={"path": "post/dp"}).json() == {"ok": True}
    assert client.post(ROOT + "/analytics/hit", json={"path": "/"}).json() == {"ok": True}
    assert client.get(ROOT + "/analytics/summary", headers=me).status_code == 403

    summary = client.get(ROOT + "/analytics/summary", headers=admin).json()
    assert summary["enabled"] is True and summary["today_hits"] == 3 and summary["total_hits_14d"] == 3
    assert len(summary["daily"]) == 14
    assert summary["top_paths"] == [{"path": "/post/:slug", "hits": 2}, {"path": "/", "hits": 1}]

    client.patch(ROOT + "/admin/site-config", headers=admin, json={"analytics_enabled": False})
    assert client.post(ROOT + "/analytics/hit", json={"path": "/ignored"}).json() == {"ok": True}
    summary2 = client.get(ROOT + "/analytics/summary", headers=admin).json()
    assert summary2["enabled"] is False and summary2["today_hits"] == 3


def test_author_directory_search_and_media_fields(client, actors):
    me, other, _ = actors
    create(client, me)
    create(client, other)
    patch = client.patch(ROOT + "/profile/me", headers=me, json={
        "nickname": "Sakura_100%",
        "bio": "Graph Theory & DP",
        "playlist": [{"id": "1", "title": "Song", "lyrics": "[00:00]La la la"}],
        "bangumi": [{"id": "2", "title": "Anime", "bangumi_url": "https://bgm.tv/subject/1"}],
    })
    assert patch.status_code == 200
    assert patch.json()["playlist"][0]["lyrics"] == "[00:00]La la la"
    assert patch.json()["bangumi"][0]["bangumi_url"] == "https://bgm.tv/subject/1"
    assert client.patch(ROOT + "/profile/me", headers=me, json={
        "playlist": [{"id": "1", "title": "Song", "lyrics": "x" * 15001}],
    }).status_code == 422
    assert client.patch(ROOT + "/profile/me", headers=me, json={
        "bangumi": [{"id": "2", "title": "Anime", "bangumi_url": "javascript:alert(1)"}],
    }).status_code == 422

    for query in ("100%", "graph theory", "1001", "同学1001"):
        res = client.get(ROOT + "/authors", params={"q": query}).json()
        assert res["total"] == 1 and res["items"][0]["author_key"] == "1001"
    assert client.get(ROOT + "/authors", params={"q": "%"}).json()["total"] == 1


def test_b1_b2_password_summary_and_search_protection(client, actors):
    me, other, _ = actors
    auto_post = create(
        client, me, "public",
        slug="locked-auto",
        title="VisibleTitleAuto",
        content_md="TopSecretAutoPhrase inside body only",
        password="pw1",
    )
    manual_post = create(
        client, me, "public",
        slug="locked-manual",
        title="VisibleTitleManual",
        summary="PublicManualTeaser",
        content_md="TopSecretManualBodyPhrase",
        password="pw2",
    )

    # B1: Auto summary redacted for anon/other in list, random, and locked detail; preserved for author/unlocked.
    for headers in ({}, other):
        listed = {item["slug"]: item for item in client.get(ROOT, headers=headers).json()["items"]}
        assert listed["locked-auto"]["summary"] == ""
        assert listed["locked-manual"]["summary"] == "PublicManualTeaser"
        rand_items = {item["slug"]: item for item in client.get(ROOT + "/random?limit=10", headers=headers).json()["items"]}
        assert rand_items["locked-auto"]["summary"] == ""
        assert rand_items["locked-manual"]["summary"] == "PublicManualTeaser"
        auto_detail = client.get(f"{ROOT}/{auto_post['id']}", headers=headers).json()
        assert auto_detail["summary"] == "" and auto_detail["content_md"] == ""
        manual_detail = client.get(f"{ROOT}/{manual_post['id']}", headers=headers).json()
        assert manual_detail["summary"] == "PublicManualTeaser" and manual_detail["content_md"] == ""

    # Unlocked non-author sees full auto-summary and content.
    token = client.post(f"{ROOT}/{auto_post['id']}/unlock", headers=other, json={"password": "pw1"}).json()["unlock_token"]
    unlocked = client.get(f"{ROOT}/{auto_post['id']}", headers={**other, "X-Post-Unlock-Token": token}).json()
    assert unlocked["summary"] == "TopSecretAutoPhrase inside body only"
    assert unlocked["summary_is_auto"] is None and unlocked["summary_confirmed"] is None
    assert unlocked["content_md"] == "TopSecretAutoPhrase inside body only"

    # Author sees own auto-summary in list, random, and detail.
    me_listed = {item["slug"]: item for item in client.get(ROOT, headers=me).json()["items"]}
    assert me_listed["locked-auto"]["summary"] == "TopSecretAutoPhrase inside body only"
    me_rand = {item["slug"]: item for item in client.get(ROOT + "/random?limit=10", headers=me).json()["items"]}
    assert me_rand["locked-auto"]["summary"] == "TopSecretAutoPhrase inside body only"
    assert client.get(f"{ROOT}/{auto_post['id']}", headers=me).json()["summary"] == "TopSecretAutoPhrase inside body only"

    # B2: Search cannot probe protected content_md or protected auto-summary.
    for headers in ({}, other):
        assert client.get(ROOT, headers=headers, params={"q": "TopSecretAutoPhrase"}).json()["total"] == 0
        assert client.get(ROOT, headers=headers, params={"q": "TopSecretManualBodyPhrase"}).json()["total"] == 0
        assert client.get(ROOT, headers=headers, params={"q": "VisibleTitleAuto"}).json()["total"] == 1
        assert client.get(ROOT, headers=headers, params={"q": "PublicManualTeaser"}).json()["total"] == 1

    # Author CAN search their own protected body & auto-summary.
    assert client.get(ROOT, headers=me, params={"q": "TopSecretAutoPhrase"}).json()["total"] == 1
    assert client.get(ROOT, headers=me, params={"q": "TopSecretManualBodyPhrase"}).json()["total"] == 1


def test_b3_password_comments_and_notifications_redaction(client, actors):
    me, other, admin = actors
    open_post = create(client, me, "public", slug="open-post")
    locked_post = create(client, me, "public", slug="locked-discuss", password="pw")
    admin_locked_post = create(client, admin, "public", slug="admin-locked", password="pw")

    # Unlock locked_post for `other` and `admin`, post comments and replies.
    tok_other = client.post(f"{ROOT}/{locked_post['id']}/unlock", headers=other, json={"password": "pw"}).json()["unlock_token"]
    tok_admin = client.post(f"{ROOT}/{locked_post['id']}/unlock", headers=admin, json={"password": "pw"}).json()["unlock_token"]
    c_open = client.post(f"{ROOT}/{open_post['id']}/comments", headers=other, json={"content": "Open comment"}).json()
    c_locked_other = client.post(
        f"{ROOT}/{locked_post['id']}/comments",
        headers={**other, "X-Post-Unlock-Token": tok_other},
        json={"content": "Secret locked comment"},
    ).json()
    c_locked_reply = client.post(
        f"{ROOT}/{locked_post['id']}/comments",
        headers=me,
        json={"content": "Secret author reply", "parent_id": c_locked_other["id"]},
    ).json()
    c_admin_own = client.post(
        f"{ROOT}/{admin_locked_post['id']}/comments",
        headers=admin,
        json={"content": "Admin own locked comment"},
    ).json()
    assert c_locked_reply["id"] and tok_admin

    # Admin moderation excludes non-author password-protected posts, keeps open & admin's own protected post.
    mod = client.get(ROOT + "/admin/comments", headers=admin).json()
    mod_ids = {item["id"] for item in mod["items"]}
    assert c_open["id"] in mod_ids
    assert c_admin_own["id"] in mod_ids
    assert c_locked_other["id"] not in mod_ids
    assert c_locked_reply["id"] not in mod_ids

    # Author of locked_post sees full excerpt; non-author recipient (`other`) gets excerpt == "".
    me_notifs = client.get(ROOT + "/notifications", headers=me).json()["items"]
    locked_me_notif = [n for n in me_notifs if n["post_id"] == locked_post["id"]][0]
    assert locked_me_notif["excerpt"] == "Secret locked comment"

    other_notifs = client.get(ROOT + "/notifications", headers=other).json()["items"]
    locked_other_notif = [n for n in other_notifs if n["post_id"] == locked_post["id"]][0]
    assert locked_other_notif["excerpt"] == ""


def test_m2_public_blog_base_rss_and_sitemap(client, actors, monkeypatch):
    from app.config import get_settings

    me, _, _ = actors
    create(client, me, "public", slug="base-post", title="Base Post")

    headers = {
        "Host": "localhost:8081",
        "X-Forwarded-Proto": "https",
        "X-Forwarded-Prefix": "/blog/",
    }
    rss = client.get(ROOT + "/rss.xml", headers=headers)
    assert rss.status_code == 200
    assert "<link>https://localhost:8081/blog/</link>" in rss.text
    assert "<link>https://localhost:8081/blog/post/base-post</link>" in rss.text

    author_rss = client.get(ROOT + "/authors/1001/rss.xml", headers=headers)
    assert author_rss.status_code == 200
    assert "<link>https://localhost:8081/blog/u/1001</link>" in author_rss.text
    assert "<link>https://localhost:8081/blog/post/base-post</link>" in author_rss.text

    sm = client.get(ROOT + "/sitemap.xml", headers=headers)
    assert sm.status_code == 200
    assert "<loc>https://localhost:8081/blog/bloggers</loc>" in sm.text
    assert "<loc>https://localhost:8081/blog/post/base-post</loc>" in sm.text
    assert "<loc>https://localhost:8081/blog/u/1001</loc>" in sm.text

    # Root prefix `/` and invalid prefix should be ignored.
    root_sm = client.get(ROOT + "/sitemap.xml", headers={"Host": "localhost:8081", "X-Forwarded-Prefix": "/"})
    assert "<loc>http://localhost:8081/bloggers</loc>" in root_sm.text
    bad_sm = client.get(ROOT + "/sitemap.xml", headers={"Host": "localhost:8081", "X-Forwarded-Prefix": "/bad?x=1"})
    assert "<loc>http://localhost:8081/bloggers</loc>" in bad_sm.text

    # BLOG_PUBLIC_URL overrides request headers.
    monkeypatch.setenv("BLOG_PUBLIC_URL", "https://garden.example.edu/sub/")
    get_settings.cache_clear()
    try:
        override_rss = client.get(ROOT + "/rss.xml", headers=headers)
        assert "<link>https://garden.example.edu/sub/</link>" in override_rss.text
        assert "<link>https://garden.example.edu/sub/post/base-post</link>" in override_rss.text
        override_sm = client.get(ROOT + "/sitemap.xml", headers=headers)
        assert "<loc>https://garden.example.edu/sub/bloggers</loc>" in override_sm.text
    finally:
        monkeypatch.delenv("BLOG_PUBLIC_URL", raising=False)
        get_settings.cache_clear()


def test_m8_site_hero_cover_media_ref_count(client, actors):
    me, _, admin = actors
    png = b"\x89PNG\r\n\x1a\n" + b"x" * 24
    img = client.post(ROOT + "/images", headers=me, files={"file": ("hero.png", png)}).json()
    assert client.patch(ROOT + "/admin/site-config", headers=admin, json={"hero_cover_url": img["url"]}).status_code == 200
    mine = client.get(ROOT + "/images/mine", headers=me).json()
    assert mine["items"][0]["ref_count"] == 1


def test_m10_analytics_path_normalization(client, actors):
    _, _, admin = actors
    for raw in ("/u/1001", "/u/1001/moments", "/u", "/post/secret-slug?x=1", "/edit/42", "/bloggers", "/weird/123"):
        assert client.post(ROOT + "/analytics/hit", json={"path": raw}).json() == {"ok": True}
    summary = client.get(ROOT + "/analytics/summary", headers=admin).json()
    counts = {item["path"]: item["hits"] for item in summary["top_paths"]}
    assert counts == {
        "/u/:author": 3,
        "/post/:slug": 1,
        "/edit/:id": 1,
        "/bloggers": 1,
        "/other": 1,
    }
    assert all("1001" not in p and "secret-slug" not in p and "42" not in p for p in counts)


def test_m11_broadcast_version_atomic_updates(client, actors):
    _, _, admin = actors
    v1 = client.get(ROOT + "/site-config").json()["broadcast_version"]
    assert v1 == 1
    # Enabling broadcast bumps version
    r2 = client.patch(ROOT + "/admin/site-config", headers=admin, json={"broadcast_enabled": True}).json()
    assert r2["broadcast_version"] == 2
    # Title change bumps version
    r3 = client.patch(ROOT + "/admin/site-config", headers=admin, json={"broadcast_title": "公告A"}).json()
    assert r3["broadcast_version"] == 3
    # Content change bumps version
    r4 = client.patch(ROOT + "/admin/site-config", headers=admin, json={"broadcast_content": "内容B"}).json()
    assert r4["broadcast_version"] == 4
    # Unrelated field does NOT bump version
    r5 = client.patch(ROOT + "/admin/site-config", headers=admin, json={"site_title": "新标题"}).json()
    assert r5["broadcast_version"] == 4
    # Disabling broadcast does NOT bump version; re-enabling DOES
    r6 = client.patch(ROOT + "/admin/site-config", headers=admin, json={"broadcast_enabled": False}).json()
    assert r6["broadcast_version"] == 4
    r7 = client.patch(ROOT + "/admin/site-config", headers=admin, json={"broadcast_enabled": True}).json()
    assert r7["broadcast_version"] == 5


def test_m9_category_enforcement(client, actors):
    me, _, admin = actors
    cats = client.get(ROOT + "/categories").json()["items"]
    assert len(cats) >= 2
    first = cats[0]
    post = create(client, me, category=first["name"])
    # Unknown category rejected on create
    assert client.post(ROOT, headers=me, json={"title": "Bad", "category": "不存在分类"}).status_code == 422
    # Disable the first category; creating with it fails, editing existing post's title succeeds, switching to it fails
    assert client.patch(f"{ROOT}/admin/categories/{first['id']}", headers=admin, json={"is_enabled": False}).status_code == 200
    assert client.post(ROOT, headers=me, json={"title": "Disabled", "category": first["name"]}).status_code == 422
    assert client.patch(f"{ROOT}/{post['id']}", headers=me, json={"title": "Still Editable"}).status_code == 200
    second_post = create(client, me, category=cats[1]["name"])
    assert client.patch(f"{ROOT}/{second_post['id']}", headers=me, json={"category": first["name"]}).status_code == 422
    # Disable all remaining categories -> public list is empty and creating any post fails with 422
    for cat in cats[1:]:
        assert client.patch(f"{ROOT}/admin/categories/{cat['id']}", headers=admin, json={"is_enabled": False}).status_code == 200
    assert client.get(ROOT + "/categories").json()["items"] == []
    assert client.post(ROOT, headers=me, json={"title": "NoCats", "category": cats[1]["name"]}).status_code == 422
    # M13: Deleting EVERY category must keep the table empty (never resurrect defaults) and reject creation.
    for cat in cats:
        assert client.delete(f"{ROOT}/admin/categories/{cat['id']}", headers=admin).status_code == 200
    assert client.get(ROOT + "/categories").json()["items"] == []
    assert client.get(ROOT + "/categories?include_disabled=true", headers=admin).json()["items"] == []
    assert client.post(ROOT, headers=me, json={"title": "AfterDeleteAll", "category": first["name"]}).status_code == 422
    # Existing post stays editable for title/content even after all categories are deleted.
    assert client.patch(f"{ROOT}/{post['id']}", headers=me, json={"title": "Editable After Delete"}).status_code == 200


def test_m13_upgrade_delete_before_read_does_not_reseed(client, actors):
    from app.models import BlogCategory, SystemSetting
    me, _, admin = actors
    with SessionLocal() as db:
        cat = BlogCategory(name="旧分类", slug="legacy-cat", description="", color="#e9546b", sort_order=0, is_enabled=True)
        db.add(cat)
        db.commit()
        cat_id = cat.id
        assert db.get(SystemSetting, "blog_categories_seeded") is None
    # Delete directly BEFORE any GET /categories call (upgraded-DB scenario)
    assert client.delete(f"{ROOT}/admin/categories/{cat_id}", headers=admin).status_code == 200
    assert client.get(ROOT + "/categories").json()["items"] == []
    assert client.get(ROOT + "/categories?include_disabled=true", headers=admin).json()["items"] == []
    assert client.post(ROOT, headers=me, json={"title": "Blocked", "category": "算法笔记"}).status_code == 422


def test_pass2_m4_moderate_preserves_unlock_and_m5_about_md_ref_count(client, actors):
    me, _, admin = actors
    post = create(client, me, "public", slug="mod-secret", content_md="Admin unlocked content", password="pw")
    token = client.post(f"{ROOT}/{post['id']}/unlock", headers=admin, json={"password": "pw"}).json()["unlock_token"]
    mod = client.patch(
        f"{ROOT}/{post['id']}/moderate",
        headers={**admin, "X-Post-Unlock-Token": token},
        json={"is_pinned": True, "is_featured": True},
    )
    assert mod.status_code == 200
    data = mod.json()
    assert data["is_pinned"] is True and data["is_featured"] is True
    assert data["is_unlocked"] is True and data["content_md"] == "Admin unlocked content"

    # Without unlock token, non-author admin moderation still keeps content locked
    mod_locked = client.patch(f"{ROOT}/{post['id']}/moderate", headers=admin, json={"is_pinned": False}).json()
    assert mod_locked["is_unlocked"] is False and mod_locked["content_md"] == ""

    # M5: Image referenced exclusively in profile.about_md counts as ref_count == 1
    png = b"\x89PNG\r\n\x1a\n" + b"\x00" * 32
    up = client.post(ROOT + "/images", headers=me, files={"file": ("about.png", png, "image/png")}).json()
    assert client.patch(ROOT + "/profile/me", headers=me, json={"about_md": f"![me]({up['url']})"}).status_code == 200
    media = client.get(ROOT + "/images/mine", headers=me).json()["items"]
    matched = [m for m in media if m["id"] == up["id"]]
    assert len(matched) == 1 and matched[0]["ref_count"] == 1


def test_post_optimistic_concurrency(client, actors, monkeypatch):
    me = actors[0]
    post = create(client, me, expected_updated_at="2000-01-01T00:00:00Z")
    path = f"{ROOT}/{post['id']}"
    original = datetime.fromisoformat(post["updated_at"])
    monkeypatch.setattr("app.blog_service.utcnow", lambda: original)

    def edit(body, stamp):
        return client.patch(path, headers=me, json={"content_md": body, "expected_updated_at": stamp})

    first = edit("edit A", original.replace(tzinfo=None).isoformat())
    assert first.status_code == 200
    fresh = datetime.fromisoformat(first.json()["updated_at"])
    assert fresh == original + timedelta(microseconds=1)
    stale = edit("edit B", post["updated_at"])
    assert stale.status_code == 409
    assert stale.json()["detail"] == "文章已被其他标签页或设备更新，请刷新并合并后再保存"
    assert client.get(path, headers=me).json()["content_md"] == "edit A"
    retry = edit("edit B", fresh.astimezone(timezone(timedelta(hours=8))).isoformat())
    assert retry.status_code == 200 and retry.json()["content_md"] == "edit B"
    assert datetime.fromisoformat(retry.json()["updated_at"]) > fresh
    legacy = client.patch(path, headers=me, json={"content_md": "legacy"})
    assert legacy.status_code == 200 and legacy.json()["content_md"] == "legacy"


@pytest.mark.parametrize("naive", [False, True])
def test_delete_post_optimistic_concurrency(client, actors, naive):
    me, other, _ = actors
    draft = create(client, me, "draft")
    path = f"{ROOT}/{draft['id']}"
    published = client.patch(path, headers=me, json={"visibility": "public", "content_md": "新版"})
    assert published.status_code == 200
    current = datetime.fromisoformat(published.json()["updated_at"])
    assert current > datetime.fromisoformat(draft["updated_at"])

    stale = {"expected_updated_at": draft["updated_at"]}
    assert client.delete(path, headers=other, params=stale).status_code == 403
    conflict = client.delete(path, headers=me, params=stale)
    assert conflict.status_code == 409
    assert conflict.json()["detail"] == "文章已在其他标签页或设备更新，请刷新并核对最新内容后再删除"
    remaining = client.get(path)
    assert remaining.status_code == 200 and remaining.json()["content_md"] == "新版"

    stamp = current.replace(tzinfo=None) if naive else current.astimezone(timezone(timedelta(hours=8)))
    assert client.delete(path, headers=me, params={"expected_updated_at": stamp.isoformat()}).status_code == 200
    assert client.get(path, headers=me).status_code == 404


def test_delete_post_without_version(client, actors):
    me = actors[0]
    post = create(client, me, "draft")
    assert client.delete(f"{ROOT}/{post['id']}", headers=me).status_code == 200


def test_legacy_summary_migration():
    from pathlib import Path
    from alembic.config import Config
    from alembic.migration import MigrationContext
    from alembic.operations import Operations
    from alembic.script import ScriptDirectory
    from sqlalchemy import create_engine, inspect

    config = Config()
    config.set_main_option("script_location", str(Path(__file__).resolve().parents[1] / "alembic"))
    scripts = ScriptDirectory.from_config(config)
    migration = scripts.get_revision("0020_blog_legacy_summary_provenance").module
    with create_engine("sqlite://").begin() as conn, Operations.context(MigrationContext.configure(conn)):
        conn.exec_driver_sql("CREATE TABLE blog_posts (id INTEGER PRIMARY KEY, summary TEXT, content_md TEXT)")
        conn.exec_driver_sql("INSERT INTO blog_posts VALUES (?, ?, ?)", [
            (1, "Title link", "# Title\n[link](url)"),
            (2, "Uncertain", "New body"),
            (3, "# Title **bold**", "# Title\n **bold**"),
            (4, "  ", "Body"),
            (5, "Old excerpt", "Changed"),
            (6, "linkurl", "[link](url)"),
        ])
        scripts.get_revision("0018_blog_summary_is_auto").module.upgrade()
        conn.exec_driver_sql("ALTER TABLE blog_posts ADD COLUMN password_hash VARCHAR(255)")
        conn.exec_driver_sql("UPDATE blog_posts SET summary_is_auto = true WHERE id = 5")
        conn.exec_driver_sql("UPDATE blog_posts SET password_hash = 'locked' WHERE id = 2")
        for attempt in range(2):
            migration.upgrade()
            assert conn.exec_driver_sql(
                "SELECT summary_is_auto, summary_confirmed FROM blog_posts ORDER BY id"
            ).all() == [(1, 1), (0, 0), (1, 1), (1, 1), (1, 1), (1, 1)]
            migration.downgrade()
            assert "summary_confirmed" not in {c["name"] for c in inspect(conn).get_columns("blog_posts")}


@pytest.mark.parametrize("auto", [True, False])
def test_legacy_summary_password_protection(client, actors, auto):
    me, other, _ = actors
    teaser = "LegacyExcerpt" if auto else "UncertainTeaser"
    post = create(client, me, content_md=teaser if auto else "Changed body", summary=teaser)
    path = f"{ROOT}/{post['id']}"
    with SessionLocal() as db:
        row = db.get(BlogPost, post["id"])
        row.summary_is_auto = auto
        row.summary_confirmed = auto
        db.commit()

    protected = client.patch(path, headers=me, json={"password": "pw"}).json()
    assert protected["summary"] == teaser
    assert protected["summary_is_auto"] is auto and protected["summary_confirmed"] is auto
    assert client.get(ROOT).json()["items"][0]["summary"] == ""
    assert client.get(path).json()["summary"] == ""
    assert client.get(ROOT, params={"q": teaser}).json()["total"] == 0
    assert client.get(ROOT, headers=me, params={"q": teaser}).json()["items"][0]["summary"] == teaser
    token = client.post(path + "/unlock", headers=other, json={"password": "pw"}).json()["unlock_token"]
    assert client.get(path, headers={**other, "X-Post-Unlock-Token": token}).json()["summary"] == teaser

    assert client.patch(path, headers=me, json={"summary": teaser}).status_code == 200
    with SessionLocal() as db:
        row = db.get(BlogPost, post["id"])
        assert row.summary_confirmed and row.summary_is_auto == auto
    expected = "" if auto else teaser
    assert client.get(ROOT).json()["items"][0]["summary"] == expected
    assert client.get(path).json()["summary"] == expected
    assert client.get(ROOT, params={"q": teaser}).json()["total"] == (0 if auto else 1)


def probe_post_lock_at_commit(monkeypatch, post_id):
    from sqlalchemy.exc import OperationalError

    commits = []
    commit = SessionLocal.class_.commit

    def checked_commit(db):
        with SessionLocal() as probe, pytest.raises(OperationalError) as blocked:
            probe.scalar(select(BlogPost.id).where(BlogPost.id == post_id).with_for_update(nowait=True))
        assert blocked.value.orig.sqlstate == "55P03"  # lock_not_available
        commits.append(db.get_transaction())
        return commit(db)

    monkeypatch.setattr(SessionLocal.class_, "commit", checked_commit)
    return commits


def test_category_initialization_keeps_post_locked(client, actors, monkeypatch):
    me = actors[0]
    post = create(client, me, category="题解")
    with SessionLocal() as db:
        db.execute(text("DELETE FROM system_settings WHERE key = 'blog_categories_seeded'"))
        db.commit()

    commits = probe_post_lock_at_commit(monkeypatch, post["id"])
    path = f"{ROOT}/{post['id']}"
    payload = {"category": "算法笔记", "expected_updated_at": post["updated_at"]}
    response = client.patch(path, headers=me, json=payload)
    assert response.status_code == 200 and response.json()["category"] == "算法笔记"
    assert client.patch(path, headers=me, json={**payload, "category": "题解"}).status_code == 409
    assert len(commits) == 1


def test_site_settings_initialization_keeps_post_locked(client, actors, monkeypatch):
    from app.models import BlogSiteSettings

    post = create(client, actors[0])
    with SessionLocal() as db:
        assert db.get(BlogSiteSettings, 1) is None

    commits = probe_post_lock_at_commit(monkeypatch, post["id"])
    response = client.post(f"{ROOT}/{post['id']}/comments", headers=actors[1], json={"content": "Hello"})
    assert response.status_code == 201
    assert len(commits) == 1
    with SessionLocal() as db:
        assert db.get(BlogSiteSettings, 1) is not None
        assert db.get(BlogPost, post["id"], with_for_update={"nowait": True}).comment_count == 1


def test_list_comments_holds_shared_post_lock(client, actors, monkeypatch):
    from sqlalchemy.exc import OperationalError
    import app.blog_service as blog_service

    me, other, _ = actors
    post = create(client, me)
    assert client.post(f"{ROOT}/{post['id']}/comments", headers=other, json={"content": "Public note"}).status_code == 201

    lock_checked = []
    real_authors = blog_service.authors

    def checked_authors(db, user_ids):
        # While list_comments is retrieving comments and authors, a concurrent exclusive lock
        # (such as changing the post to private) MUST be blocked by the shared row lock,
        # while a concurrent shared read lock MUST still succeed.
        with SessionLocal() as probe:
            with pytest.raises(OperationalError) as blocked:
                probe.scalar(select(BlogPost.id).where(BlogPost.id == post["id"]).with_for_update(nowait=True))
            assert blocked.value.orig.sqlstate == "55P03"
            probe.rollback()
            assert probe.scalar(
                select(BlogPost.id).where(BlogPost.id == post["id"]).with_for_update(read=True, nowait=True)
            ) == post["id"]
        lock_checked.append(True)
        return real_authors(db, user_ids)

    monkeypatch.setattr(blog_service, "authors", checked_authors)
    res = client.get(f"{ROOT}/{post['id']}/comments")
    assert res.status_code == 200 and res.json()["total"] == 1
    assert lock_checked == [True]
    monkeypatch.undo()

    assert client.patch(f"{ROOT}/{post['id']}", headers=me, json={"visibility": "private"}).status_code == 200
    assert client.get(f"{ROOT}/{post['id']}/comments").status_code == 404


def test_delete_category_optimistic_concurrency(client, actors):
    _, _, admin = actors
    created = client.post(
        f"{ROOT}/admin/categories",
        headers=admin,
        json={"name": "临时分类", "slug": "temp-cat", "description": "v0"},
    )
    assert created.status_code == 201
    cat = created.json()
    cat_id = cat["id"]
    renamed = client.patch(
        f"{ROOT}/admin/categories/{cat_id}",
        headers=admin,
        json={"name": "已改名分类", "expected_updated_at": cat["updated_at"]},
    )
    assert renamed.status_code == 200
    fresh_updated = renamed.json()["updated_at"]
    assert fresh_updated != cat["updated_at"]

    stale_del = client.delete(
        f"{ROOT}/admin/categories/{cat_id}",
        headers=admin,
        params={"expected_updated_at": cat["updated_at"]},
    )
    assert stale_del.status_code == 409
    names = [c["name"] for c in client.get(f"{ROOT}/categories", headers=admin, params={"include_disabled": True}).json()["items"]]
    assert "已改名分类" in names

    ok_del = client.delete(
        f"{ROOT}/admin/categories/{cat_id}",
        headers=admin,
        params={"expected_updated_at": fresh_updated},
    )
    assert ok_del.status_code == 200

    legacy = client.post(
        f"{ROOT}/admin/categories",
        headers=admin,
        json={"name": "旧接口删除", "slug": "legacy-del-cat"},
    )
    assert legacy.status_code == 201
    assert client.delete(f"{ROOT}/admin/categories/{legacy.json()['id']}", headers=admin).status_code == 200


def test_site_config_optimistic_concurrency(client, actors, monkeypatch):
    _, _, admin = actors
    initial = client.get(f"{ROOT}/site-config")
    assert initial.status_code == 200
    base_stamp = datetime.fromisoformat(initial.json()["updated_at"])
    monkeypatch.setattr("app.routers.blogs.utcnow", lambda: base_stamp)

    first = client.patch(
        f"{ROOT}/admin/site-config",
        headers=admin,
        json={"site_title": "站点标题 B", "expected_updated_at": initial.json()["updated_at"]},
    )
    assert first.status_code == 200
    fresh = datetime.fromisoformat(first.json()["updated_at"])
    assert fresh == base_stamp + timedelta(microseconds=1)

    stale = client.patch(
        f"{ROOT}/admin/site-config",
        headers=admin,
        json={"site_title": "站点标题 A", "expected_updated_at": initial.json()["updated_at"]},
    )
    assert stale.status_code == 409
    assert client.get(f"{ROOT}/site-config").json()["site_title"] == "站点标题 B"

    retry = client.patch(
        f"{ROOT}/admin/site-config",
        headers=admin,
        json={"site_title": "站点标题 A", "expected_updated_at": fresh.isoformat()},
    )
    assert retry.status_code == 200 and retry.json()["site_title"] == "站点标题 A"
    assert datetime.fromisoformat(retry.json()["updated_at"]) > fresh

    legacy = client.patch(f"{ROOT}/admin/site-config", headers=admin, json={"site_subtitle": "无版本兼容"})
    assert legacy.status_code == 200 and legacy.json()["site_subtitle"] == "无版本兼容"


def test_0021_migration_roundtrip_and_downgrade_cleanup(client, actors, migrated_pg):
    from pathlib import Path
    from alembic import command
    from alembic.config import Config
    from pydantic import BaseModel, ConfigDict
    from sqlalchemy import create_engine, inspect

    me = actors[0]
    backend_dir = Path(__file__).resolve().parents[1]
    alembic_cfg = Config(str(backend_dir / "alembic.ini"))
    alembic_cfg.set_main_option("script_location", str(backend_dir / "alembic"))
    alembic_cfg.set_main_option("sqlalchemy.url", migrated_pg)

    class LegacyVisibleModules(BaseModel):
        model_config = ConfigDict(extra="forbid")
        moments: bool = True
        music: bool = True
        bangumi: bool = True
        about: bool = True
        archives: bool = True
        social: bool = True
        stats: bool = True

    class LegacyTheme(BaseModel):
        model_config = ConfigDict(extra="forbid")
        bg_mode: str = "default"
        bg_image_url: str | None = None
        bg_blur: int = 0
        bg_opacity: float = 1
        accent_color: str = "#ff91af"
        default_mode: str = "light"
        click_effect: str = "sakura"
        petals_enabled: bool = True
        wave_enabled: bool = True
        ambient_effect: str = "sakura"
        font_family: str = "rounded"
        custom_font: str | None = None
        font_scale: str = "standard"
        announcement: str | None = None
        visible_modules: LegacyVisibleModules = LegacyVisibleModules()

    engine = create_engine(migrated_pg)
    try:
        # 1. Start at 0020 and insert a legacy post row before upgrading to 0021.
        command.downgrade(alembic_cfg, "0020_blog_legacy_summary_provenance")
        with SessionLocal() as db:
            me_id = db.scalar(select(User.id).where(User.username == "1001"))
            db.execute(
                text(
                    "INSERT INTO blog_posts (slug, author_id, title, visibility) "
                    "VALUES ('legacy-pre-0021', :uid, 'Legacy Pre 0021', 'public')"
                ),
                {"uid": me_id},
            )
            db.commit()

        # 2. Upgrade to 0021 and verify legacy row gets defaults + new indexes exist.
        command.upgrade(alembic_cfg, "0021_blog_space_permissions")
        insp = inspect(engine)
        cols = {c["name"]: c for c in insp.get_columns("blog_posts")}
        for col_name in ("author_pinned", "show_in_plaza", "plaza_hidden"):
            assert col_name in cols and cols[col_name]["nullable"] is False
        idxs = {i["name"] for i in insp.get_indexes("blog_posts")}
        assert {
            "ix_blog_posts_feed",
            "ix_blog_posts_author_visibility",
            "ix_blog_posts_plaza_feed",
            "ix_blog_posts_author_pinned",
        } <= idxs

        with SessionLocal() as db:
            row = db.execute(
                text(
                    "SELECT author_pinned, show_in_plaza, plaza_hidden "
                    "FROM blog_posts WHERE slug = 'legacy-pre-0021'"
                )
            ).one()
            assert tuple(row) == (False, True, False)

        # 3. In 0021, write non-default plaza_style + other theme fields.
        saved = client.patch(
            f"{ROOT}/profile/me",
            headers=me,
            json={
                "theme_config": {
                    "bg_blur": 15,
                    "accent_color": "#123456",
                    "visible_modules": {"music": False},
                    "plaza_style": {
                        "enabled": True,
                        "hero_cover_url": "preset:sakura-night",
                        "bg_mode": "dots",
                        "bg_blur": 10,
                        "bg_opacity": 0.4,
                        "accent_color": "#abcdef",
                    },
                }
            },
        )
        assert saved.status_code == 200 and saved.json()["theme_config"]["plaza_style"]["enabled"] is True

        # 4. Downgrade to 0020: verify 3 cols & 2 new indexes dropped, old indexes kept, and plaza_style cleaned.
        command.downgrade(alembic_cfg, "0020_blog_legacy_summary_provenance")
        insp = inspect(engine)
        col_names = {c["name"] for c in insp.get_columns("blog_posts")}
        assert not ({"author_pinned", "show_in_plaza", "plaza_hidden"} & col_names)
        idxs = {i["name"] for i in insp.get_indexes("blog_posts")}
        assert {"ix_blog_posts_feed", "ix_blog_posts_author_visibility"} <= idxs
        assert not ({"ix_blog_posts_plaza_feed", "ix_blog_posts_author_pinned"} & idxs)

        with SessionLocal() as db:
            theme_json = db.execute(
                text("SELECT theme_config_json FROM blog_profiles WHERE user_id = :uid"),
                {"uid": me_id},
            ).scalar_one()
            assert "plaza_style" not in theme_json
            validated = LegacyTheme(**theme_json)
            assert validated.bg_blur == 15
            assert validated.accent_color == "#123456"
            assert validated.visible_modules.music is False
    finally:
        command.upgrade(alembic_cfg, "head")
        engine.dispose()


def test_author_pinned_and_archive_sort(client, actors):
    me, _, admin = actors
    t0 = utcnow() - timedelta(days=3)
    p1 = create(client, me, slug="space-pinned", title="Pinned Older", author_pinned=True)
    p2 = create(client, me, slug="plaza-pinned", title="Plaza Pinned Newer", author_pinned=False)
    p3 = create(client, me, slug="newest-normal", title="Newest Normal", author_pinned=False)

    with SessionLocal() as db:
        for post, offset in ((p1, 0), (p2, 1), (p3, 2)):
            row = db.get(BlogPost, post["id"])
            row.published_at = t0 + timedelta(hours=offset)
            row.created_at = t0 + timedelta(hours=offset)
        db.commit()

    # Author cannot set admin moderation or plaza_hidden fields.
    for forbidden in ({"is_pinned": True}, {"is_featured": True}, {"plaza_hidden": True}):
        assert client.post(ROOT, headers=me, json={"title": "X", **forbidden}).status_code == 422
        assert client.patch(f"{ROOT}/{p1['id']}", headers=me, json=forbidden).status_code == 422

    # Admin pins p2 in plaza.
    assert client.patch(f"{ROOT}/{p2['id']}/moderate", headers=admin, json={"is_pinned": True}).status_code == 200

    # Plaza feed sorts by is_pinned first, ignoring author_pinned.
    plaza_slugs = [item["slug"] for item in client.get(ROOT).json()["items"]]
    assert plaza_slugs == ["plaza-pinned", "newest-normal", "space-pinned"]

    # Author space feed sorts by author_pinned first, ignoring is_pinned.
    space_slugs = [item["slug"] for item in client.get(ROOT, params={"author": "1001"}).json()["items"]]
    assert space_slugs == ["space-pinned", "newest-normal", "plaza-pinned"]

    # sort=archive ignores both is_pinned and author_pinned BEFORE offset/limit pagination.
    for params in ({}, {"author": "1001"}):
        archive_pages = [
            client.get(ROOT, params={**params, "sort": "archive", "page": page, "page_size": 1}).json()["items"][0]["slug"]
            for page in (1, 2, 3)
        ]
        assert archive_pages == ["newest-normal", "plaza-pinned", "space-pinned"]

    # Converting pinned post to draft clears author_pinned; creating a draft with author_pinned=True also clears it.
    drafted = client.patch(f"{ROOT}/{p1['id']}", headers=me, json={"visibility": "draft"}).json()
    assert drafted["author_pinned"] is False
    draft_created = create(client, me, "draft", slug="draft-pin", author_pinned=True)
    assert draft_created["author_pinned"] is False


def test_show_in_plaza_and_plaza_hidden_isolation(client, actors):
    me, other, admin = actors
    pub_plaza = create(client, me, "public", slug="pub-plaza", show_in_plaza=True)
    pub_space = create(client, me, "public", slug="pub-space-only", show_in_plaza=False)
    pub_hidden = create(client, me, "public", slug="pub-hidden", show_in_plaza=True)
    priv_own = create(client, me, "private", slug="priv-own")
    draft_own = create(client, me, "draft", slug="draft-own")
    other_pub = create(client, other, "public", slug="other-pub")

    # Admin pins & features pub_hidden first, then hides it from plaza -> auto-clears pin/feature.
    assert client.patch(
        f"{ROOT}/{pub_hidden['id']}/moderate",
        headers=admin,
        json={"is_pinned": True, "is_featured": True},
    ).status_code == 200
    hidden_res = client.patch(
        f"{ROOT}/{pub_hidden['id']}/moderate",
        headers=admin,
        json={"plaza_hidden": True},
    ).json()
    assert hidden_res["plaza_hidden"] is True
    assert hidden_res["is_pinned"] is False and hidden_res["is_featured"] is False

    # Other bookmarks pub_space, pub_hidden, and other_pub.
    for pid in (pub_space["id"], pub_hidden["id"], other_pub["id"]):
        assert client.post(f"{ROOT}/{pid}/bookmark", headers=other).status_code == 200

    # Anon cannot bypass plaza isolation with include_private=true.
    for qs in ("", "?include_private=true", "?author=", "?author=%20%20"):
        slugs = {item["slug"] for item in client.get(ROOT + qs).json()["items"]}
        assert slugs == {"pub-plaza", "other-pub"}

    # Logged-in include_private=true in plaza adds only own private/draft, NEVER show_in_plaza=False or plaza_hidden=True.
    me_plaza_priv = {
        item["slug"] for item in client.get(ROOT, headers=me, params={"include_private": "true"}).json()["items"]
    }
    assert me_plaza_priv == {"pub-plaza", "other-pub", "priv-own", "draft-own"}

    # Author space includes show_in_plaza=False and plaza_hidden=True.
    assert {item["slug"] for item in client.get(ROOT, params={"author": "1001"}).json()["items"]} == {
        "pub-plaza", "pub-space-only", "pub-hidden",
    }
    assert {
        item["slug"]
        for item in client.get(ROOT, headers=me, params={"author": "1001", "include_private": "true"}).json()["items"]
    } == {"pub-plaza", "pub-space-only", "pub-hidden", "priv-own", "draft-own"}

    # Mutually exclusive precedence: mine > bookmarked > author > plaza.
    mine_res = {
        item["slug"]
        for item in client.get(ROOT, headers=me, params={"mine": "true", "bookmarked": "true", "author": "1002"}).json()["items"]
    }
    assert mine_res == {"pub-plaza", "pub-space-only", "pub-hidden", "priv-own", "draft-own"}

    bookmarked_res = {
        item["slug"]
        for item in client.get(ROOT, headers=other, params={"bookmarked": "true", "author": "1001"}).json()["items"]
    }
    assert bookmarked_res == {"pub-space-only", "pub-hidden", "other-pub"}

    # Author toggling plaza_hidden post to draft and back to public does NOT launder plaza_hidden.
    assert client.patch(f"{ROOT}/{pub_hidden['id']}", headers=me, json={"visibility": "draft"}).json()["plaza_hidden"] is True
    laundered = client.patch(f"{ROOT}/{pub_hidden['id']}", headers=me, json={"visibility": "public"}).json()
    assert laundered["plaza_hidden"] is True

    # Author toggling pinned/featured post to show_in_plaza=False clears is_pinned & is_featured.
    assert client.patch(
        f"{ROOT}/{pub_plaza['id']}/moderate",
        headers=admin,
        json={"is_pinned": True, "is_featured": True},
    ).status_code == 200
    unlisted = client.patch(f"{ROOT}/{pub_plaza['id']}", headers=me, json={"show_in_plaza": False}).json()
    assert unlisted["show_in_plaza"] is False
    assert unlisted["is_pinned"] is False and unlisted["is_featured"] is False


def test_moderate_invariants_and_concurrency(client, actors, monkeypatch):
    me, _, admin = actors
    space_only = create(client, me, "public", slug="mod-space-only", show_in_plaza=False)
    normal = create(client, me, "public", slug="mod-normal", show_in_plaza=True, password="pw", content_md="Locked secret")

    # Reject explicit null in Moderate booleans.
    for key in ("is_pinned", "is_featured", "plaza_hidden"):
        assert client.patch(f"{ROOT}/{normal['id']}/moderate", headers=admin, json={key: None}).status_code == 422

    # Cannot pin/feature show_in_plaza=False post.
    for flags in ({"is_pinned": True}, {"is_featured": True}):
        assert client.patch(f"{ROOT}/{space_only['id']}/moderate", headers=admin, json=flags).status_code == 400
    assert client.patch(f"{ROOT}/{space_only['id']}/moderate", headers=admin, json={"plaza_hidden": True}).status_code == 200

    # Optimistic concurrency & monotonic updated_at bump + unlock_token preservation.
    t0 = datetime.fromisoformat(normal["updated_at"])
    monkeypatch.setattr("app.routers.blogs.utcnow", lambda: t0)
    token = client.post(f"{ROOT}/{normal['id']}/unlock", headers=admin, json={"password": "pw"}).json()["unlock_token"]

    res1 = client.patch(
        f"{ROOT}/{normal['id']}/moderate",
        headers={**admin, "X-Post-Unlock-Token": token},
        json={"is_pinned": True, "expected_updated_at": t0.astimezone(timezone(timedelta(hours=8))).isoformat()},
    )
    assert res1.status_code == 200
    t1 = datetime.fromisoformat(res1.json()["updated_at"])
    assert t1 == t0 + timedelta(microseconds=1)
    assert res1.json()["is_unlocked"] is True and res1.json()["content_md"] == "Locked secret"

    # Stale timestamp -> 409.
    assert client.patch(
        f"{ROOT}/{normal['id']}/moderate",
        headers=admin,
        json={"is_featured": True, "expected_updated_at": normal["updated_at"]},
    ).status_code == 409

    # Idempotent no-op does not bump updated_at.
    noop = client.patch(
        f"{ROOT}/{normal['id']}/moderate",
        headers=admin,
        json={"is_pinned": True, "expected_updated_at": t1.isoformat()},
    )
    assert noop.status_code == 200 and datetime.fromisoformat(noop.json()["updated_at"]) == t1

    # Cannot hide and pin/feature simultaneously; cannot pin while plaza_hidden=True unless un-hiding.
    assert client.patch(
        f"{ROOT}/{normal['id']}/moderate",
        headers=admin,
        json={"plaza_hidden": True, "is_pinned": True},
    ).status_code == 400
    hidden = client.patch(f"{ROOT}/{normal['id']}/moderate", headers=admin, json={"plaza_hidden": True}).json()
    assert hidden["plaza_hidden"] is True and hidden["is_pinned"] is False
    assert client.patch(f"{ROOT}/{normal['id']}/moderate", headers=admin, json={"is_featured": True}).status_code == 400

    restored = client.patch(
        f"{ROOT}/{normal['id']}/moderate",
        headers=admin,
        json={"plaza_hidden": False, "is_pinned": True, "expected_updated_at": hidden["updated_at"]},
    )
    assert restored.status_code == 200 and restored.json()["plaza_hidden"] is False and restored.json()["is_pinned"] is True


def test_scope_matrix_overview_activity_random_rss_related(client, actors):
    me, other, admin = actors
    me_space = create(client, me, "public", slug="me-space", title="Me Space Only", category="题解", tags=["DP"], show_in_plaza=False)
    other_plaza_1 = create(client, other, "public", slug="other-p1", title="Other Plaza 1", category="题解", tags=["DP"], series_name="S")
    other_plaza_2 = create(client, other, "public", slug="other-p2", title="Other Plaza 2", category="题解", tags=["DP"], series_name="S")
    other_hidden = create(client, other, "public", slug="other-hidden", title="Other Hidden", category="题解", tags=["DP"], series_name="S")
    assert client.patch(f"{ROOT}/{other_hidden['id']}/moderate", headers=admin, json={"plaza_hidden": True}).status_code == 200

    # Overview aggregates plaza_visible only, while directory_authors reflects visible authors.
    ov = client.get(ROOT + "/overview").json()
    assert ov["total_posts"] == 2
    assert ov["total_authors"] == 1
    assert ov["directory_authors"] == 2
    assert [a["author_key"] for a in ov["top_authors"]] == ["1002"]

    # Directory & author overview include me_space and other_hidden.
    assert {item["author_key"] for item in client.get(ROOT + "/authors").json()["items"]} == {"1001", "1002"}
    assert client.get(ROOT + "/authors/1001").json()["post_count"] == 1
    assert client.get(ROOT + "/authors/1002").json()["post_count"] == 3

    # Activity: global uses plaza_visible; author uses visible.
    assert client.get(ROOT + "/activity").json()["total"] == 2
    assert client.get(ROOT + "/activity?author=1001").json()["total"] == 1
    assert client.get(ROOT + "/activity?author=1002").json()["total"] == 3

    # Random keeps {"items": ...} and only returns plaza_visible posts.
    rand = client.get(ROOT + "/random?limit=10").json()
    assert {item["slug"] for item in rand["items"]} == {"other-p1", "other-p2"}

    # Detail: related_posts excludes me_space & other_hidden and carries author_name & author_key (no author_id).
    d1 = client.get(f"{ROOT}/{other_plaza_1['slug']}").json()
    assert [r["slug"] for r in d1["related_posts"]] == ["other-p2"]
    assert d1["related_posts"][0]["author_name"] == "同学1002"
    assert d1["related_posts"][0]["author_key"] == "1002"
    assert "author_id" not in d1["related_posts"][0]
    assert {r["slug"] for r in d1["series_posts"]} == {"other-p1", "other-p2", "other-hidden"}
    assert d1["next_post"]["author_key"] == "1002" and "author_id" not in d1["next_post"]

    # RSS & sitemap scope matrix.
    global_rss = client.get(ROOT + "/rss.xml").text
    assert "/post/other-p1" in global_rss and "/post/other-p2" in global_rss
    assert "/post/me-space" not in global_rss and "/post/other-hidden" not in global_rss

    author_rss = client.get(ROOT + "/authors/1001/rss.xml").text
    assert "/post/me-space" in author_rss

    sm = client.get(ROOT + "/sitemap.xml").text
    assert "/post/me-space" in sm and "/post/other-hidden" in sm and "/u/1001" in sm
    assert me_space["id"]


def test_plaza_style_validation_redaction_refs_and_concurrent_jsonb_merge(client, actors):
    from concurrent.futures import ThreadPoolExecutor
    import threading
    from app.blog_schemas import PlazaStyle
    from app.models import BlogProfile

    me, other, _ = actors
    path = ROOT + "/profile/me"

    # Explicit null plaza_style -> 422.
    assert client.patch(path, headers=me, json={"theme_config": {"plaza_style": None}}).status_code == 422

    # Upload images for plaza_style ref_count check.
    png = BLACK_PNG
    img_hero = client.post(ROOT + "/images", headers=me, files={"file": ("plaza-hero.png", png)}).json()
    img_bg = client.post(ROOT + "/images", headers=me, files={"file": ("plaza-bg.png", WHITE_PNG)}).json()

    saved = client.patch(
        path,
        headers=me,
        json={
            "theme_config": {
                "plaza_style": {
                    "enabled": True,
                    "hero_cover_url": img_hero["url"],
                    "bg_mode": "wallpaper",
                    "bg_image_url": img_bg["url"],
                    "bg_blur": 12,
                    "bg_opacity": 0.35,
                    "accent_color": "#abc",
                }
            }
        },
    )
    assert saved.status_code == 200
    ps = saved.json()["theme_config"]["plaza_style"]
    assert ps["enabled"] is True and ps["accent_color"] == "#aabbcc"
    assert ps["hero_cover_url"] == img_hero["url"] and ps["bg_image_url"] == img_bg["url"]

    # image_ref_counts counts images referenced in plaza_style.
    refs = {item["id"]: item["ref_count"] for item in client.get(ROOT + "/images/mine", headers=me).json()["items"]}
    assert refs[img_hero["id"]] == 1 and refs[img_bg["id"]] == 1

    # Nullable subfields clear with null while preserving sibling plaza_style fields.
    cleared = client.patch(
        path,
        headers=me,
        json={"theme_config": {"plaza_style": {"hero_cover_url": None, "accent_color": None}}},
    )
    assert cleared.status_code == 200
    ps_cleared = cleared.json()["theme_config"]["plaza_style"]
    assert ps_cleared["hero_cover_url"] is None and ps_cleared["accent_color"] is None
    assert ps_cleared["enabled"] is True and ps_cleared["bg_image_url"] == img_bg["url"] and ps_cleared["bg_blur"] == 12

    # Non-owner gets redacted default plaza_style; owner gets real plaza_style.
    default_plaza = PlazaStyle().model_dump()
    for headers in ({}, other):
        assert client.get(f"{ROOT}/authors/1001", headers=headers).json()["profile"]["theme_config"]["plaza_style"] == default_plaza
    assert client.get(f"{ROOT}/authors/1001", headers=me).json()["profile"]["theme_config"]["plaza_style"] == ps_cleared

    # Real two-session concurrent JSONB merge against PostgreSQL.
    barrier = threading.Barrier(2)

    def worker(payload):
        barrier.wait(timeout=5)
        return client.patch(path, headers=me, json={"theme_config": payload})

    with ThreadPoolExecutor(max_workers=2) as pool:
        f1 = pool.submit(worker, {"plaza_style": {"bg_blur": 18, "accent_color": "#112233"}})
        f2 = pool.submit(worker, {"bg_blur": 9, "visible_modules": {"music": False}})
        r1, r2 = f1.result(), f2.result()
    assert r1.status_code == 200 and r2.status_code == 200

    final_theme = client.get(path, headers=me).json()["theme_config"]
    assert final_theme["bg_blur"] == 9
    assert final_theme["visible_modules"]["music"] is False
    assert final_theme["plaza_style"]["enabled"] is True
    assert final_theme["plaza_style"]["bg_blur"] == 18
    assert final_theme["plaza_style"]["accent_color"] == "#112233"

    # Defensive normalization when DB contains non-dict theme_config / nested objects.
    with SessionLocal() as db:
        me_id = db.scalar(select(User.id).where(User.username == "1001"))
        row = db.get(BlogProfile, me_id)
        row.theme_config_json = {"bg_blur": 7, "plaza_style": "corrupted", "visible_modules": None}
        db.commit()
    recovered = client.get(path, headers=me)
    assert recovered.status_code == 200
    assert recovered.json()["theme_config"]["bg_blur"] == 7
    assert recovered.json()["theme_config"]["plaza_style"] == default_plaza

    with SessionLocal() as db:
        row = db.get(BlogProfile, me_id)
        row.theme_config_json = ["not", "an", "object"]
        db.commit()
    assert client.get(path, headers=me).status_code == 200


def test_cover_non_destructive_crop_fragment_and_ref_counts(client, actors):
    me, _, _ = actors
    png_bytes = b"\x89PNG\r\n\x1a\n" + b"\x00" * 32
    up = client.post(f"{ROOT}/images", headers=me, files={"file": ("banner.png", png_bytes, "image/png")})
    assert up.status_code == 201
    img = up.json()

    cropped_url = f"{img['url']}#crop=0.1,0.2,0.75,0.5"
    # Valid #crop fragment accepted on post cover, profile hero cover, and plaza_style hero cover
    post = create(client, me, "public", slug="cropped-cover-post", cover_url=cropped_url)
    assert post["cover_url"] == cropped_url

    prof = client.patch(
        f"{ROOT}/profile/me",
        headers=me,
        json={
            "hero_cover_url": "preset:sakura-spring#crop=0.05,0.1,0.9,0.6",
            "theme_config": {"plaza_style": {"enabled": True, "hero_cover_url": cropped_url}},
        },
    )
    assert prof.status_code == 200
    assert prof.json()["hero_cover_url"] == "preset:sakura-spring#crop=0.05,0.1,0.9,0.6"
    assert prof.json()["theme_config"]["plaza_style"]["hero_cover_url"] == cropped_url

    # Image reference counting still tracks `/api/blogs/images/{id}#crop=...`
    media = client.get(f"{ROOT}/images/mine", headers=me).json()
    matched = [item for item in media["items"] if item["id"] == img["id"]][0]
    assert matched["ref_count"] == 2

    # Invalid / out-of-bounds crop fragments are rejected with 422
    for bad in (
        f"{img['url']}#crop=0.8,0.8,0.5,0.5",
        f"{img['url']}#crop=0,0,0.01,0.5",
        f"{img['url']}#crop=abc,0,1,1",
        f"{img['url']}#other=1",
    ):
        resp = client.patch(f"{ROOT}/profile/me", headers=me, json={"hero_cover_url": bad})
        assert resp.status_code == 422, f"expected 422 for {bad}, got {resp.status_code}"



"""Blog Garden integration tests against the migrated local PostgreSQL fixture."""
from datetime import datetime, time, timedelta, timezone
import pytest
from sqlalchemy import select

from app.database import SessionLocal
from app.models import BlogPost, User, utcnow
from app.security import create_access_token

ROOT = "/api/blogs"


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
    post = create(client, me, slug="dp", tags=["背包", "背包"], category="算法", series_name="入门")
    assert post["tags"] == ["背包"] and post["word_count"] > 0 and post["published_at"]
    path = f"{ROOT}/{post['id']}"
    assert client.get(ROOT + "/dp?track_view=false").json()["view_count"] == 0
    assert client.get(path).json()["view_count"] == 1
    assert client.post(ROOT, headers=me, json={"slug": "dp", "title": "duplicate"}).status_code == 409
    create(client, other, content_md="另一个")
    for sort in ("latest", "likes", "updated", "hot"):
        data = client.get(ROOT, params=dict(sort=sort, q="dp", tag="背包", series="入门",
                                            category="算法", author="1001")).json()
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
    for data, status in ((b"<svg></svg>", 400), (b"x" * (5 * 1024**2 + 1), 413)):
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
    modules = dict(music=False, bangumi=False, about=False, social=False, moments=False)
    response = client.patch(ROOT + "/profile/me", headers=me, json={
        "theme_config": {"visible_modules": modules},
        "playlist": [dict(id=1, title="Song")],
        "bangumi": [dict(id=2, title="Series")],
        "social_links": {"github": "https://github.com/example"},
        "about_md": "Hello",
    })
    assert response.status_code == 200, response.text
    assert client.post(ROOT + "/moments", headers=me, json={"content": "Hi"}).status_code == 201
    author = ROOT + "/authors/1001"
    feed = ROOT + "/moments?author=1001&page_size=3"
    for headers in ({}, other, admin):
        data = client.get(author, headers=headers).json()
        assert data["moment_count"] == 0
        for key, empty in dict(playlist=[], bangumi=[], social_links={}, about_md="").items():
            assert data["profile"][key] == empty
        assert client.get(feed, headers=headers).json() == dict(
            items=[], total=0, page=1, page_size=3, total_pages=0)
    owner = client.get(author, headers=me).json()
    assert owner["profile"] == response.json()
    assert owner["moment_count"] == 1
    assert client.get(feed, headers=me).json()["items"][0]["content"] == "Hi"

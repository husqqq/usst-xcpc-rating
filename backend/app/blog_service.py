"""Shared blog permissions, presentation, discovery and transactional writes."""
from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone
from email.utils import format_datetime
import hashlib
import hmac
from math import ceil
import re
from uuid import uuid4
from xml.sax.saxutils import escape

from fastapi import HTTPException
import jwt
from markdown_it import MarkdownIt
from sqlalchemy import ARRAY, Text, and_, case, cast, func, or_, select, tuple_
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.exc import IntegrityError

from app.blog_schemas import PlazaStyle, Theme
from app.config import get_settings
from app.models import (
    BlogCategory, BlogImage, BlogMoment, BlogMomentLike, BlogPost, BlogPostBookmark, BlogPostLike,
    BlogProfile, BlogSiteSettings, SystemSetting, User, utcnow,
)
from app.security import hash_password

COMMUNITY = ("public", "team")


def module_hidden(module, author_id, viewer):
    disabled = BlogProfile.theme_config_json["visible_modules"][module].as_boolean().is_(False)
    return and_(author_id != viewer.id, disabled) if viewer else disabled


def moment_hidden(viewer):
    return select(BlogProfile.user_id).where(
        BlogProfile.user_id == BlogMoment.author_id,
        module_hidden("moments", BlogMoment.author_id, viewer),
    ).exists()


def visible(model, viewer, include_private=False):
    allowed = model.visibility == "public"
    if viewer:
        allowed = model.visibility.in_(COMMUNITY)
        if include_private:
            allowed = or_(allowed, model.author_id == viewer.id)
    return and_(allowed, ~moment_hidden(viewer)) if model is BlogMoment else allowed


def plaza_visible(viewer):
    return and_(
        visible(BlogPost, viewer, include_private=False),
        BlogPost.show_in_plaza.is_(True),
        BlogPost.plaza_hidden.is_(False),
    )


def lookup(db, model, key, viewer, lock=True):
    if isinstance(key, str) and not key.isdecimal():
        condition = model.slug == key
    else:
        if len(str(key)) > 19 or not 0 < int(key) < 2**63:
            raise HTTPException(404)
        condition = model.id == int(key)
    stmt = select(model).where(condition, visible(model, viewer, True))
    if lock == "share":
        stmt = stmt.with_for_update(read=True)
    elif lock:
        stmt = stmt.with_for_update()
    item = db.scalar(stmt)
    if not item:
        raise HTTPException(404)
    return item


def can_delete(item, viewer, *, can_admin):
    return bool(viewer and (viewer.id == item.author_id or
                            (can_admin and item.visibility in COMMUNITY)))


def author_by_key(db, key):
    user = db.scalar(select(User).where(or_(User.student_id == key, User.username == key)))
    if not user:
        raise HTTPException(404)
    return user


def fields(row, names):
    return {key: getattr(row, key) for key in names.split()}


def authors(db, ids):
    if not ids:
        return {}
    stmt = select(User, BlogProfile.nickname, BlogProfile.bio).outerjoin(
        BlogProfile, BlogProfile.user_id == User.id
    ).where(User.id.in_(ids))
    return {
        user.id: dict(
            fields(user, "id username student_id display_name grade role is_active avatar_url"),
            nickname=nickname or user.display_name, bio=bio or "",
        )
        for user, nickname, bio in db.execute(stmt)
    }


def _normalize_theme_dict(raw) -> dict:
    if not isinstance(raw, dict):
        return {}
    cleaned = dict(raw)
    for nested_key in ("visible_modules", "plaza_style"):
        if nested_key in cleaned and not isinstance(cleaned[nested_key], dict):
            cleaned[nested_key] = {}
    return cleaned


def profile(db, user):
    row = db.get(BlogProfile, user.id)
    return dict(
        user_id=user.id, author_key=user.student_id or user.username,
        nickname=(row and row.nickname) or user.display_name,
        site_title=(row and row.site_title) or f"{user.display_name} 的博客",
        site_subtitle=(row and row.site_subtitle) or "",
        bio=row.bio if row else "", about_md=row.about_md if row else "",
        hero_cover_url=row.hero_cover_url if row else None,
        social_links=row.social_links_json if row and isinstance(row.social_links_json, dict) else {},
        theme_config=Theme(**(_normalize_theme_dict(row.theme_config_json) if row else {})).model_dump(),
        playlist=[dict(item, id=str(item["id"])) for item in row.playlist_json] if row and isinstance(row.playlist_json, list) else [],
        bangumi=[dict(item, id=str(item["id"])) for item in row.bangumi_json] if row and isinstance(row.bangumi_json, list) else [],
        updated_at=row.updated_at if row else user.updated_at,
    )


def feed(db, model, viewer, author, tag, visibility, mine, include_private):
    if mine and not viewer:
        raise HTTPException(401)
    stmt = select(model).where(visible(model, viewer, mine or include_private or visibility in ("private", "draft")))
    if mine:
        stmt = stmt.where(model.author_id == viewer.id)
    if author:
        user = author_by_key(db, author)
        stmt = stmt.where(model.author_id == user.id)
    if tag:
        stmt = stmt.where(model.tags_json.contains([tag]))
    if visibility:
        stmt = stmt.where(model.visibility == visibility)
    return stmt


def paginate(db, stmt, page, page_size, render):
    total = db.scalar(select(func.count()).select_from(stmt.order_by(None).subquery()))
    rows = db.scalars(stmt.offset((page - 1) * page_size).limit(page_size)).all()
    people = authors(db, {row.author_id for row in rows})
    return dict(items=render(rows, people), total=total, page=page,
                page_size=page_size, total_pages=ceil(total / page_size))


def moments(db, rows, people, viewer, *, can_admin):
    liked = set()
    if viewer and rows:
        liked = set(db.scalars(select(BlogMomentLike.moment_id).where(
            BlogMomentLike.user_id == viewer.id, BlogMomentLike.moment_id.in_([r.id for r in rows])
        )))
    return [
        dict(fields(row, "id content mood visibility like_count created_at updated_at"),
             images=row.images_json, tags=row.tags_json, author=people[row.author_id],
             viewer_has_liked=row.id in liked, can_delete=can_delete(row, viewer, can_admin=can_admin))
        for row in rows
    ]


def summary(post, people, viewer=None):
    data = dict(fields(post, "id slug title summary cover_url category series_name visibility is_pinned "
                       "is_featured author_pinned show_in_plaza plaza_hidden related_contest_slug "
                       "related_problem_url word_count reading_minutes view_count like_count "
                       "comment_count bookmark_count comments_enabled published_at created_at updated_at"),
                tags=post.tags_json, author=people[post.author_id],
                is_password_protected=bool(post.password_hash))
    is_author = bool(viewer and viewer.id == post.author_id)
    if post.password_hash and not is_author and (post.summary_is_auto or not post.summary_confirmed):
        data["summary"] = ""
    return data


def _password_fingerprint(password_hash: str) -> str:
    return hashlib.sha256(password_hash.encode("utf-8")).hexdigest()[:16]


def create_post_unlock_token(post_id: int, password_hash: str) -> str:
    settings = get_settings()
    now = utcnow()
    payload = {
        "typ": "blog_post_unlock",
        "post_id": post_id,
        "ph": _password_fingerprint(password_hash),
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(days=7)).timestamp()),
    }
    return jwt.encode(payload, settings.jwt_secret_key, algorithm=settings.jwt_algorithm)


def verify_post_unlock_token(token: str | None, post: BlogPost) -> bool:
    if not post.password_hash:
        return True
    if not token:
        return False
    settings = get_settings()
    try:
        payload = jwt.decode(token, settings.jwt_secret_key, algorithms=[settings.jwt_algorithm])
        if payload.get("typ") != "blog_post_unlock" or payload.get("post_id") != post.id:
            return False
        return hmac.compare_digest(str(payload.get("ph", "")), _password_fingerprint(post.password_hash))
    except (jwt.PyJWTError, KeyError, TypeError, ValueError):
        return False


def is_post_unlocked(post: BlogPost, viewer: User | None, unlock_token: str | None = None) -> bool:
    return (not post.password_hash) or bool(viewer and viewer.id == post.author_id) or verify_post_unlock_token(
        unlock_token, post
    )


def detail(db, post, viewer, unlock_token=None, *, can_admin):
    own = bool(viewer and viewer.id == post.author_id)
    moderate = bool(viewer and can_admin and post.visibility in COMMUNITY)
    unlocked = is_post_unlocked(post, viewer, unlock_token)
    result = summary(post, authors(db, [post.author_id]), viewer=viewer)
    result.update(
        summary=post.summary if unlocked else result["summary"],
        summary_is_auto=bool(post.summary_is_auto) if own else None,
        summary_confirmed=bool(post.summary_confirmed) if own else None,
        content_md=post.content_md if unlocked else "",
        is_unlocked=unlocked,
        can_edit=own, can_delete=can_delete(post, viewer, can_admin=can_admin),
        can_moderate=moderate,
        viewer_has_liked=bool(viewer and db.get(BlogPostLike, (post.id, viewer.id))),
        viewer_has_bookmarked=bool(viewer and db.get(BlogPostBookmark, (post.id, viewer.id))),
    )
    p = BlogPost
    refs = select(p.id, p.slug, p.title, p.cover_url, p.published_at, p.category, p.author_id)
    by_author = refs.where(visible(p, viewer), p.author_id == post.author_id)
    order = (p.published_at, p.id)
    prev_row = next_row = None
    series_rows = []
    if post.published_at:
        position = tuple_(post.published_at, post.id)
        prev_row = db.execute(
            by_author.where(tuple_(*order) < position).order_by(p.published_at.desc(), p.id.desc()).limit(1)
        ).mappings().first()
        next_row = db.execute(
            by_author.where(tuple_(*order) > position).order_by(*order).limit(1)
        ).mappings().first()
    if post.series_name:
        series_rows = db.execute(
            by_author.where(p.series_name == post.series_name).order_by(*order)
        ).mappings().all()
    related_rows = db.execute(
        refs.where(
            plaza_visible(viewer),
            p.id != post.id,
            or_(p.category == post.category, p.tags_json.op("?|")(cast(post.tags_json, ARRAY(Text)))),
        ).order_by(p.published_at.desc(), p.id.desc()).limit(5)
    ).mappings().all()

    ref_author_ids = {
        row["author_id"]
        for row in (prev_row, next_row, *series_rows, *related_rows)
        if row is not None
    }
    ref_people = authors(db, ref_author_ids)

    def _format_ref(row) -> dict:
        person = ref_people.get(row["author_id"], {})
        return {
            "id": row["id"],
            "slug": row["slug"],
            "title": row["title"],
            "cover_url": row["cover_url"],
            "published_at": row["published_at"],
            "category": row["category"],
            "author_name": person.get("nickname") or person.get("display_name") or "",
            "author_key": person.get("student_id") or person.get("username") or "",
        }

    result.update(
        prev_post=_format_ref(prev_row) if prev_row else None,
        next_post=_format_ref(next_row) if next_row else None,
        series_posts=[_format_ref(r) for r in series_rows],
        related_posts=[_format_ref(r) for r in related_rows],
    )
    return result


_markdown = MarkdownIt().enable(["strikethrough", "table"])


def excerpt(content: str) -> str:
    blocks = []
    for token in _markdown.parse(content):
        if token.type == "inline":
            blocks.append("".join(
                " " if part.type in ("softbreak", "hardbreak") else part.content
                for part in token.children
                if part.type in ("text", "code_inline", "softbreak", "hardbreak")
            ))
        elif token.type in ("fence", "code_block"):
            blocks.append(token.content)
    return " ".join(" ".join(blocks).split())[:180].rstrip()


def save_post(db, post, payload, viewer, *, can_admin):
    is_new = post.id is None
    old_summary = (post.summary or "").strip()
    values = payload.model_dump(exclude_unset=True)
    expected = values.pop("expected_updated_at", None)
    current = None if is_new else post.updated_at
    if current is not None:
        current = current.replace(tzinfo=timezone.utc) if current.tzinfo is None else current.astimezone(timezone.utc)
    if not is_new and expected is not None and current != expected:
        raise HTTPException(409, "文章已被其他标签页或设备更新，请刷新并合并后再保存")
    clear_password = bool(values.pop("clear_password", False))
    raw_password = values.pop("password", None)
    if "tags" in values:
        post.tags_json = values.pop("tags")
    has_summary = "summary" in values
    incoming_summary = (values.get("summary") or "").strip() if has_summary else ""
    for key, value in values.items():
        setattr(post, key, value)
    if clear_password:
        post.password_hash = None
    elif raw_password is not None:
        post.password_hash = hash_password(raw_password)
    post.slug = post.slug or f"post-{uuid4().hex}"
    now = utcnow()
    if current is not None and now <= current:
        now = current + timedelta(microseconds=1)
    post.updated_at = now
    if post.visibility == "draft":
        post.author_pinned = False
    if post.visibility not in COMMUNITY:
        post.is_pinned = post.is_featured = False
        post.published_at = None
    elif not post.published_at:
        post.published_at = post.updated_at
    if not post.show_in_plaza:
        post.is_pinned = post.is_featured = False
    if is_new or has_summary:
        post.summary_confirmed = True
    if is_new:
        if has_summary and incoming_summary:
            post.summary = incoming_summary
            post.summary_is_auto = False
        else:
            post.summary = excerpt(post.content_md or "")
            post.summary_is_auto = True
    elif has_summary:
        if not incoming_summary:
            post.summary = excerpt(post.content_md or "")
            post.summary_is_auto = True
        elif post.summary_is_auto and incoming_summary == old_summary:
            if "content_md" in values:
                post.summary = excerpt(post.content_md or "")
        else:
            post.summary = incoming_summary
            post.summary_is_auto = False
    elif post.summary_is_auto and "content_md" in values:
        post.summary = excerpt(post.content_md or "")
    post.word_count = len(re.findall(r"[\u3400-\u9fff]|[a-zA-Z0-9_]+", post.content_md or ""))
    post.reading_minutes = max(1, ceil(post.word_count / 400))
    db.add(post)
    try:
        db.flush()
    except IntegrityError as exc:
        db.rollback()
        if getattr(exc.orig, "sqlstate", None) == "23505":
            raise HTTPException(409, "Slug already in use") from exc
        raise
    result = detail(db, post, viewer, can_admin=can_admin)
    db.commit()
    return result


def toggle(db, item, viewer, relation):
    # Callers lock the parent before checking membership to serialize toggles.
    old = db.get(relation, (item.id, viewer.id))
    key = "moment_id" if relation is BlogMomentLike else "post_id"
    if old:
        db.delete(old)
    else:
        db.add(relation(**{key: item.id}, user_id=viewer.id))
    db.flush()
    count = db.scalar(select(func.count()).select_from(relation).where(getattr(relation, key) == item.id))
    if relation is BlogPostBookmark:
        item.bookmark_count = count
        result = dict(bookmarked=not old, bookmark_count=count)
    else:
        item.like_count = count
        result = dict(liked=not old, like_count=count)
    db.commit()
    return result


def author_directory(db, viewer, page, page_size, q=None):
    p = BlogPost
    counts = select(
        p.author_id, func.count().label("post_count"),
        func.sum(p.view_count).label("total_views"), func.sum(p.like_count).label("total_likes"),
    ).where(visible(p, viewer)).group_by(p.author_id).subquery()
    stats_hidden = module_hidden("stats", counts.c.author_id, viewer)
    ranked = select(
        counts.c.author_id,
        case((stats_hidden, 0), else_=counts.c.post_count).label("post_count"),
        case((stats_hidden, 0), else_=counts.c.total_views).label("total_views"),
        case((stats_hidden, 0), else_=counts.c.total_likes).label("total_likes"),
    ).join(User, User.id == counts.c.author_id).outerjoin(BlogProfile, BlogProfile.user_id == counts.c.author_id)
    if q and q.strip():
        term = q.strip()
        ranked = ranked.where(
            or_(*(
                col.icontains(term, autoescape=True)
                for col in (User.display_name, User.username, User.student_id, BlogProfile.nickname, BlogProfile.bio)
            ))
        )
    total = db.scalar(select(func.count()).select_from(ranked.subquery()))
    rows = db.execute(ranked.order_by(
        ranked.selected_columns.post_count.desc(),
        ranked.selected_columns.total_views.desc(), counts.c.author_id,
    ).offset((page - 1) * page_size).limit(page_size)).all()
    people = authors(db, [row.author_id for row in rows])
    items = []
    for row in rows:
        person = people[row.author_id]
        items.append(dict(author=person, author_key=person["student_id"] or person["username"],
                          **fields(row, "post_count total_views total_likes")))
    return dict(items=items, total=total, page=page, page_size=page_size)


def overview(db, viewer, user=None):
    p = BlogPost
    post_scope = visible(p, viewer) if user else plaza_visible(viewer)
    posts = select(p.id, p.slug, p.title, p.cover_url, p.published_at, p.author_id,
                   p.category, p.series_name, p.tags_json, p.view_count, p.like_count,
                   p.comment_count).where(post_scope)
    moment_count = select(func.count(BlogMoment.id)).where(visible(BlogMoment, viewer))
    if user:
        posts = posts.where(p.author_id == user.id)
        moment_count = moment_count.where(BlogMoment.author_id == user.id)
    categories, tags, series, counts, views, likes = (Counter() for _ in range(6))
    recent = defaultdict(list)
    comments = 0
    for row in db.execute(posts.order_by(p.published_at.desc(), p.id.desc())):
        categories[row.category] += 1
        if len(recent[row.category]) < 3:
            recent[row.category].append(fields(row, "id slug title cover_url published_at category"))
        tags.update(row.tags_json)
        if row.series_name:
            series[row.author_id, row.series_name] += 1
        counts[row.author_id] += 1
        views[row.author_id] += row.view_count
        likes[row.author_id] += row.like_count
        comments += row.comment_count
    people = authors(db, [user.id] if user else list(counts))
    result = dict(
        categories=[dict(name=k, post_count=v, recent_posts=recent[k]) for k, v in categories.most_common()],
        tags=[dict(name=k, post_count=v) for k, v in tags.most_common()],
        series=[dict(name=k, author_key=people[i]["student_id"] or people[i]["username"],
                     author_name=people[i]["nickname"], post_count=v)
                for (i, k), v in series.most_common()],
        total_views=sum(views.values()),
    )
    if user:
        author_profile = profile(db, user)
        result.update(post_count=counts[user.id], total_likes=likes[user.id], total_comments=comments)
        show_moments = True
        own = None
        if viewer and viewer.id == user.id:
            own = dict(public=0, team=0, private=0, draft=0)
            own.update(db.execute(select(p.visibility, func.count()).where(
                p.author_id == user.id).group_by(p.visibility)).all())
            own["total"] = sum(own.values())
        else:
            author_profile["theme_config"]["plaza_style"] = PlazaStyle().model_dump()
            modules = author_profile["theme_config"]["visible_modules"]
            if not modules["music"]:
                author_profile["playlist"] = []
            if not modules["bangumi"]:
                author_profile["bangumi"] = []
            if not modules["about"]:
                author_profile["about_md"] = ""
            if not modules["social"]:
                author_profile["social_links"] = {}
            if not modules["archives"]:
                result.update(categories=[], tags=[], series=[])
            if not modules["stats"]:
                result.update(post_count=0, total_views=0, total_likes=0, total_comments=0)
            show_moments = modules["moments"] and modules["stats"]
        return dict(result, author=people[user.id], author_key=user.student_id or user.username,
                    profile=author_profile,
                    moment_count=db.scalar(moment_count) if show_moments else 0,
                    own_counts=own)
    total_posts = sum(counts.values())
    directory_authors = int(db.scalar(select(func.count(func.distinct(p.author_id))).where(visible(p, viewer))) or 0)
    hidden = select(BlogProfile.user_id).where(
        BlogProfile.user_id.in_(counts.keys()), module_hidden("stats", BlogProfile.user_id, viewer),
    )
    for author_id in db.scalars(hidden):
        counts[author_id] = views[author_id] = likes[author_id] = 0
    ranked = sorted(counts, key=lambda i: (-counts[i], -views[i], i))
    return dict(result, total_posts=total_posts, total_authors=len(counts), directory_authors=directory_authors,
                total_categories=len(categories), total_tags=len(tags), total_moments=db.scalar(moment_count),
                top_authors=[dict(author=people[i], author_key=people[i]["student_id"] or people[i]["username"],
                                  post_count=counts[i], total_views=views[i], total_likes=likes[i])
                             for i in ranked[:10]])


DEFAULT_CATEGORIES = (
    ("题解", "solutions", "AC 题目思路与代码解析", "#e9546b", 1),
    ("算法笔记", "algorithms", "数据结构、图论、DP 等专题梳理", "#f59e0b", 2),
    ("比赛游记", "contests", "ICPC / CCPC / 校赛现场与复盘", "#10b981", 3),
    ("模板整理", "templates", "常用板子与调试技巧沉淀", "#3b82f6", 4),
    ("学习随笔", "notes", "日常训练心得与阶段性总结", "#8b5cf6", 5),
    ("经验分享", "experience", "学习路线、工具配置与参赛指南", "#ec4899", 6),
)

_IMAGE_REF_RE = re.compile(r"/api/blogs/images/([a-zA-Z0-9_-]{1,36})")
_XML_CTRL_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f]")


def get_or_create_site_settings(db, *, commit: bool = False) -> BlogSiteSettings:
    row = db.get(BlogSiteSettings, 1)
    if not row:
        db.execute(insert(BlogSiteSettings).values(id=1).on_conflict_do_nothing(index_elements=[BlogSiteSettings.id]))
        db.flush()
        row = db.get(BlogSiteSettings, 1)
        if commit:
            db.commit()
    return row


def site_config_out(row: BlogSiteSettings) -> dict:
    now = utcnow()
    broadcast_active = bool(
        row.broadcast_enabled
        and (row.broadcast_content or "").strip()
        and (row.broadcast_expires_at is None or row.broadcast_expires_at > now)
    )
    data = fields(
        row,
        "id site_title site_subtitle hero_cover_url footer_copyright footer_note "
        "broadcast_enabled broadcast_title broadcast_content broadcast_level broadcast_version "
        "broadcast_expires_at comments_enabled festival_mode analytics_enabled updated_at",
    )
    data["broadcast_active"] = broadcast_active
    return data


def mark_categories_seeded(db) -> None:
    db.execute(
        insert(SystemSetting)
        .values(key="blog_categories_seeded", value_json={"seeded": True})
        .on_conflict_do_nothing(index_elements=[SystemSetting.key])
    )


def seed_default_categories(db, *, commit: bool = False) -> None:
    # Claim a persistent one-time initialization marker atomically so deleting all
    # categories never resurrects defaults on subsequent reads or writes.
    claimed = db.scalar(
        insert(SystemSetting)
        .values(key="blog_categories_seeded", value_json={"seeded": True})
        .on_conflict_do_nothing(index_elements=[SystemSetting.key])
        .returning(SystemSetting.key)
    )
    if not claimed:
        return
    if db.scalar(select(func.count(BlogCategory.id))) == 0:
        rows = [
            dict(name=name, slug=slug, description=desc, color=color, sort_order=order, is_enabled=True)
            for name, slug, desc, color, order in DEFAULT_CATEGORIES
        ]
        db.execute(insert(BlogCategory).values(rows).on_conflict_do_nothing())
    if commit:
        db.commit()
    else:
        db.flush()


def category_out(row: BlogCategory) -> dict:
    return fields(row, "id name slug description color sort_order is_enabled created_at updated_at")


def image_ref_counts(db, image_ids: list[str]) -> dict[str, int]:
    counts: dict[str, int] = {img_id: 0 for img_id in image_ids}
    if not image_ids:
        return counts
    targets = set(image_ids)
    prefix = "/api/blogs/images/"

    def tally(text_value: str | None) -> None:
        if not text_value:
            return
        for matched_id in set(_IMAGE_REF_RE.findall(text_value)):
            if matched_id in targets:
                counts[matched_id] += 1

    post_rows = db.execute(
        select(BlogPost.cover_url, BlogPost.content_md).where(
            or_(BlogPost.cover_url.contains(prefix), BlogPost.content_md.contains(prefix))
        )
    ).all()
    for cover_url, content_md in post_rows:
        tally(f"{cover_url or ''}\n{content_md or ''}")

    moment_rows = db.scalars(
        select(cast(BlogMoment.images_json, Text)).where(cast(BlogMoment.images_json, Text).contains(prefix))
    ).all()
    for raw_images in moment_rows:
        tally(raw_images)

    profile_rows = db.execute(
        select(
            BlogProfile.hero_cover_url,
            BlogProfile.about_md,
            cast(BlogProfile.theme_config_json, Text),
            cast(BlogProfile.playlist_json, Text),
            cast(BlogProfile.bangumi_json, Text),
        ).where(
            or_(
                BlogProfile.hero_cover_url.contains(prefix),
                BlogProfile.about_md.contains(prefix),
                cast(BlogProfile.theme_config_json, Text).contains(prefix),
                cast(BlogProfile.playlist_json, Text).contains(prefix),
                cast(BlogProfile.bangumi_json, Text).contains(prefix),
            )
        )
    ).all()
    for hero, about_md, theme_txt, playlist_txt, bangumi_txt in profile_rows:
        tally(f"{hero or ''}\n{about_md or ''}\n{theme_txt or ''}\n{playlist_txt or ''}\n{bangumi_txt or ''}")

    site_hero_urls = db.scalars(
        select(BlogSiteSettings.hero_cover_url).where(BlogSiteSettings.hero_cover_url.contains(prefix))
    ).all()
    for hero_url in site_hero_urls:
        tally(hero_url)

    return counts


def _xml_text(value: str | None) -> str:
    return escape(_XML_CTRL_RE.sub("", value or ""))


def build_rss_xml(title: str, link: str, description: str, posts: list[BlogPost], people: dict, base_url: str) -> str:
    root = base_url.rstrip("/")
    items_xml = []
    for post in posts:
        author = people.get(post.author_id, {})
        author_name = author.get("nickname") or author.get("display_name") or ""
        pub_dt = post.published_at or post.created_at
        post_url = f"{root}/post/{_xml_text(post.slug)}"
        items_xml.append(
            "    <item>\n"
            f"      <title>{_xml_text(post.title)}</title>\n"
            f"      <link>{post_url}</link>\n"
            f"      <guid isPermaLink=\"false\">blog-post-{post.id}</guid>\n"
            f"      <pubDate>{_xml_text(format_datetime(pub_dt))}</pubDate>\n"
            f"      <category>{_xml_text(post.category)}</category>\n"
            f"      <author>{_xml_text(author_name)}</author>\n"
            f"      <description>{_xml_text(post.summary)}</description>\n"
            "    </item>"
        )
    return (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        '<rss version="2.0">\n'
        "  <channel>\n"
        f"    <title>{_xml_text(title)}</title>\n"
        f"    <link>{_xml_text(link)}</link>\n"
        f"    <description>{_xml_text(description)}</description>\n"
        "    <language>zh-CN</language>\n"
        + ("\n".join(items_xml) + "\n" if items_xml else "")
        + "  </channel>\n"
        "</rss>\n"
    )


def build_sitemap_xml(
    base_url: str,
    post_rows: list[tuple[str, datetime | None]],
    author_keys: list[str],
) -> str:
    root = base_url.rstrip("/")
    urls = []
    for path in ("/", "/archives", "/categories", "/tags", "/bloggers"):
        urls.append(f"  <url><loc>{_xml_text(root + path)}</loc></url>")
    for slug, updated_at in post_rows:
        lastmod = f"<lastmod>{updated_at.date().isoformat()}</lastmod>" if updated_at else ""
        urls.append(f"  <url><loc>{_xml_text(root + '/post/' + slug)}</loc>{lastmod}</url>")
    for key in author_keys:
        urls.append(f"  <url><loc>{_xml_text(root + '/u/' + key)}</loc></url>")
    return (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
        + "\n".join(urls)
        + "\n</urlset>\n"
    )

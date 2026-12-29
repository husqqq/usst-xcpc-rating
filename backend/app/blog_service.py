"""Shared blog permissions, presentation, discovery and transactional writes."""
from collections import Counter, defaultdict
from math import ceil
import re
from uuid import uuid4

from fastapi import HTTPException
from sqlalchemy import ARRAY, Text, cast, func, or_, select, tuple_
from sqlalchemy.exc import IntegrityError

from app.blog_schemas import Theme
from app.models import (
    BlogMoment, BlogMomentLike, BlogPost, BlogPostBookmark, BlogPostLike, BlogProfile, User, utcnow,
)

COMMUNITY = ("public", "team")


def visible(model, viewer, include_private=False):
    if not viewer:
        return model.visibility == "public"
    community = model.visibility.in_(COMMUNITY)
    if include_private:
        return or_(community, model.author_id == viewer.id)
    return community


def lookup(db, model, key, viewer, lock=True):
    if isinstance(key, str) and not key.isdecimal():
        condition = model.slug == key
    else:
        if len(str(key)) > 19 or not 0 < int(key) < 2**63:
            raise HTTPException(404)
        condition = model.id == int(key)
    stmt = select(model).where(condition, visible(model, viewer, True))
    item = db.scalar(stmt.with_for_update() if lock else stmt)
    if not item:
        raise HTTPException(404)
    return item


def can_delete(item, viewer):
    return bool(viewer and (viewer.id == item.author_id or
                            (viewer.role == "admin" and item.visibility in COMMUNITY)))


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


def profile(db, user):
    row = db.get(BlogProfile, user.id)
    return dict(
        user_id=user.id, author_key=user.student_id or user.username,
        nickname=(row and row.nickname) or user.display_name,
        site_title=(row and row.site_title) or f"{user.display_name} 的博客",
        site_subtitle=(row and row.site_subtitle) or "",
        bio=row.bio if row else "", about_md=row.about_md if row else "",
        hero_cover_url=row.hero_cover_url if row else None,
        social_links=row.social_links_json if row else {},
        theme_config=Theme(**(row.theme_config_json if row else {})).model_dump(),
        playlist=row.playlist_json if row else [], bangumi=row.bangumi_json if row else [],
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
        if model is BlogMoment and (not viewer or viewer.id != user.id):
            hidden = select(BlogProfile.user_id).where(
                BlogProfile.user_id == user.id,
                BlogProfile.theme_config_json["visible_modules"]["moments"].as_boolean().is_(False),
            ).exists()
            stmt = stmt.where(~hidden)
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


def moments(db, rows, people, viewer):
    liked = set()
    if viewer and rows:
        liked = set(db.scalars(select(BlogMomentLike.moment_id).where(
            BlogMomentLike.user_id == viewer.id, BlogMomentLike.moment_id.in_([r.id for r in rows])
        )))
    return [
        dict(fields(row, "id content mood visibility like_count created_at updated_at"),
             images=row.images_json, tags=row.tags_json, author=people[row.author_id],
             viewer_has_liked=row.id in liked, can_delete=can_delete(row, viewer))
        for row in rows
    ]


def summary(post, people):
    return dict(fields(post, "id slug title summary cover_url category series_name visibility is_pinned "
                       "is_featured related_contest_slug related_problem_url word_count reading_minutes "
                       "view_count like_count comment_count bookmark_count published_at created_at updated_at"),
                tags=post.tags_json, author=people[post.author_id])


def detail(db, post, viewer):
    own = bool(viewer and viewer.id == post.author_id)
    moderate = bool(viewer and viewer.role == "admin" and post.visibility in COMMUNITY)
    result = summary(post, authors(db, [post.author_id]))
    result.update(
        content_md=post.content_md, can_edit=own, can_delete=can_delete(post, viewer),
        can_moderate=moderate,
        viewer_has_liked=bool(viewer and db.get(BlogPostLike, (post.id, viewer.id))),
        viewer_has_bookmarked=bool(viewer and db.get(BlogPostBookmark, (post.id, viewer.id))),
    )
    p = BlogPost
    refs = select(p.id, p.slug, p.title, p.cover_url, p.published_at, p.category).where(visible(p, viewer))
    by_author = refs.where(p.author_id == post.author_id)
    order = (p.published_at, p.id)
    result.update(prev_post=None, next_post=None, series_posts=[])
    if post.published_at:
        position = tuple_(post.published_at, post.id)
        for name, condition, ordering in (
            ("prev_post", tuple_(*order) < position, (p.published_at.desc(), p.id.desc())),
            ("next_post", tuple_(*order) > position, order),
        ):
            result[name] = db.execute(by_author.where(condition).order_by(*ordering).limit(1)).mappings().first()
    if post.series_name:
        result["series_posts"] = db.execute(by_author.where(
            p.series_name == post.series_name).order_by(*order)).mappings().all()
    result["related_posts"] = db.execute(refs.where(
        p.id != post.id, or_(p.category == post.category, p.tags_json.op("?|")(
            cast(post.tags_json, ARRAY(Text))))
    ).order_by(p.published_at.desc(), p.id.desc()).limit(5)).mappings().all()
    return result


def save_post(db, post, payload, viewer):
    values = payload.model_dump(exclude_unset=True)
    if "tags" in values:
        post.tags_json = values.pop("tags")
    for key, value in values.items():
        setattr(post, key, value)
    post.slug = post.slug or f"post-{uuid4().hex}"
    post.updated_at = utcnow()
    if post.visibility not in COMMUNITY:
        post.is_pinned = post.is_featured = False
        post.published_at = None
    elif not post.published_at:
        post.published_at = post.updated_at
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
    result = detail(db, post, viewer)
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


def overview(db, viewer, user=None):
    p = BlogPost
    posts = select(p.id, p.slug, p.title, p.cover_url, p.published_at, p.author_id,
                   p.category, p.series_name, p.tags_json, p.view_count, p.like_count,
                   p.comment_count).where(visible(p, viewer))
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
        show_moments = True
        own = None
        if viewer and viewer.id == user.id:
            own = dict(public=0, team=0, private=0, draft=0)
            own.update(db.execute(select(p.visibility, func.count()).where(
                p.author_id == user.id).group_by(p.visibility)).all())
            own["total"] = sum(own.values())
        else:
            modules = author_profile["theme_config"]["visible_modules"]
            if not modules["music"]:
                author_profile["playlist"] = []
            if not modules["bangumi"]:
                author_profile["bangumi"] = []
            if not modules["about"]:
                author_profile["about_md"] = ""
            if not modules["social"]:
                author_profile["social_links"] = {}
            show_moments = modules["moments"]
        return dict(result, author=people[user.id], author_key=user.student_id or user.username,
                    profile=author_profile, post_count=counts[user.id],
                    moment_count=db.scalar(moment_count) if show_moments else 0,
                    total_likes=likes[user.id], total_comments=comments, own_counts=own)
    return dict(result, total_posts=sum(counts.values()), total_authors=len(counts),
                total_categories=len(categories), total_tags=len(tags), total_moments=db.scalar(moment_count),
                top_authors=[dict(author=people[i], author_key=people[i]["student_id"] or people[i]["username"],
                                  post_count=n, total_views=views[i], total_likes=likes[i])
                             for i, n in counts.most_common(10)])

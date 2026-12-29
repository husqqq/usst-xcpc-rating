"""Blog Garden HTTP endpoints."""
from datetime import datetime, time, timedelta, timezone
from typing import Annotated, Literal
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, Query, Response, UploadFile
from sqlalchemy import Date, Text, case, cast, func, or_, select
from sqlalchemy.dialects.postgresql import JSONB, array, insert
from sqlalchemy.orm import Session, defer

from app import blog_schemas as schema, blog_service as service
from app.avatar_service import detect_image_content_type
from app.database import get_db
from app.deps import get_current_user, get_optional_current_user, require_admin
from app.models import (
    BlogComment, BlogImage, BlogMoment, BlogMomentLike, BlogPost, BlogPostBookmark,
    BlogPostLike, BlogProfile, User, utcnow,
)

router = APIRouter(prefix="/api/blogs", tags=["blogs"])
DB = Annotated[Session, Depends(get_db)]
Member = Annotated[User, Depends(get_current_user)]
Viewer = Annotated[User | None, Depends(get_optional_current_user)]
Admin = Annotated[User, Depends(require_admin)]
Page = Annotated[int, Query(ge=1, le=2**31 - 1)]
PageSize = Annotated[int, Query(ge=1, le=100)]


@router.get("/overview")
def overview(db: DB, viewer: Viewer):
    return service.overview(db, viewer)


@router.get("/profile/me")
def my_profile(db: DB, user: Member):
    return service.profile(db, user)


@router.patch("/profile/me")
def update_profile(payload: schema.ProfilePatch, db: DB, user: Member):
    values = {}
    data = payload.model_dump()
    for name in payload.model_fields_set:
        key = name + "_json" if name in ("social_links", "theme_config", "playlist", "bangumi") else name
        values[key] = data[name]
    values["updated_at"] = utcnow()
    if "theme_config" in payload.model_fields_set:
        values["theme_config_json"] = payload.theme_config.model_dump(exclude_unset=True)
    stmt = insert(BlogProfile).values(user_id=user.id, **values)
    updates = values.copy()
    if "theme_config_json" in values:
        # Merge both levels atomically so concurrent partial edits survive the upsert.
        current = BlogProfile.theme_config_json
        merged = current.concat(stmt.excluded.theme_config_json)
        theme = values["theme_config_json"]
        if "petals_enabled" in theme and "ambient_effect" not in theme:
            if theme["petals_enabled"]:
                merged = case(
                    (current["ambient_effect"].astext == "off", merged.concat({"ambient_effect": "sakura"})),
                    else_=merged,
                )
            else:
                merged = merged.concat({"ambient_effect": "off"})
        if "visible_modules" in theme:
            modules = func.coalesce(current["visible_modules"], cast({}, JSONB))
            modules = modules.concat(stmt.excluded.theme_config_json["visible_modules"])
            merged = func.jsonb_set(merged, array(["visible_modules"]), modules)
        updates["theme_config_json"] = merged
    db.execute(stmt.on_conflict_do_update(index_elements=[BlogProfile.user_id], set_=updates))
    db.commit()
    return service.profile(db, user)


@router.get("/authors/{author_key}")
def author_page(author_key: str, db: DB, viewer: Viewer):
    return service.overview(db, viewer, service.author_by_key(db, author_key))


@router.get("/moments")
def list_moments(db: DB, viewer: Viewer, author: str | None = None, tag: str | None = None,
                 visibility: schema.MomentVisibility | None = None, mine: bool = False,
                 include_private: bool = False, page: Page = 1, page_size: PageSize = 20):
    stmt = service.feed(db, BlogMoment, viewer, author, tag, visibility, mine, include_private)
    return service.paginate(db, stmt.order_by(BlogMoment.id.desc()), page, page_size,
                            lambda rows, people: service.moments(db, rows, people, viewer))


@router.post("/moments", status_code=201)
def create_moment(payload: schema.MomentCreate, db: DB, user: Member):
    row = BlogMoment(author_id=user.id, images_json=payload.images, tags_json=payload.tags,
                     content=payload.content, mood=payload.mood, visibility=payload.visibility)
    db.add(row)
    db.commit()
    return service.moments(db, [row], service.authors(db, [user.id]), user)[0]


@router.post("/moments/{moment_id}/like")
def like_moment(moment_id: int, db: DB, user: Member):
    return service.toggle(db, service.lookup(db, BlogMoment, moment_id, user), user, BlogMomentLike)


def delete_item(db, item, user):
    if not service.can_delete(item, user):
        raise HTTPException(403)
    db.delete(item)
    db.commit()
    return dict(deleted=True, id=item.id)


@router.delete("/moments/{moment_id}")
def delete_moment(moment_id: int, db: DB, user: Member):
    return delete_item(db, service.lookup(db, BlogMoment, moment_id, user), user)


@router.post("/images", status_code=201)
def upload_image(file: UploadFile, db: DB, user: Member):
    limit = 5 * 1024 * 1024
    data = file.file.read(limit + 1)
    if len(data) > limit:
        raise HTTPException(413, "图片不能超过 5 MiB")
    content_type = detect_image_content_type(data)
    if not content_type:
        raise HTTPException(400, "仅支持 JPG、PNG、WebP 或 GIF")
    image = BlogImage(id=str(uuid4()), uploader_id=user.id, content_type=content_type,
                      filename=(file.filename or "image")[:255], size_bytes=len(data), data=data)
    db.add(image)
    db.commit()
    return dict(id=image.id, url=f"/api/blogs/images/{image.id}", content_type=content_type, size_bytes=len(data))


@router.get("/images/{image_id}")
def get_image(image_id: str, db: DB):
    image = db.get(BlogImage, image_id)
    if not image:
        raise HTTPException(404)
    return Response(image.data, media_type=image.content_type, headers={
        "X-Content-Type-Options": "nosniff", "Cache-Control": "public, max-age=31536000, immutable",
    })


def comment_out(row, people, post, viewer):
    return dict(service.fields(row, "id post_id parent_id content created_at updated_at"),
                author=people[row.author_id],
                can_delete=service.can_delete(post, viewer) or bool(viewer and row.author_id == viewer.id))


def recount_comments(db, post):
    db.flush()
    post.comment_count = db.scalar(select(func.count(BlogComment.id)).where(BlogComment.post_id == post.id))
    db.commit()


@router.delete("/comments/{comment_id}")
def delete_comment(comment_id: int, db: DB, user: Member):
    post_id = db.scalar(select(BlogComment.post_id).where(BlogComment.id == comment_id))
    if not post_id:
        raise HTTPException(404)
    post = service.lookup(db, BlogPost, post_id, user)
    row = db.get(BlogComment, comment_id)
    if not row:
        raise HTTPException(404)
    if row.author_id != user.id and not service.can_delete(post, user):
        raise HTTPException(403)
    db.delete(row)
    recount_comments(db, post)
    return dict(deleted=True, comment_count=post.comment_count)


@router.get("")
def list_posts(db: DB, viewer: Viewer, q: str | None = None, category: str | None = None,
               tag: str | None = None, series: str | None = None, author: str | None = None,
               visibility: schema.Visibility | None = None, mine: bool = False, bookmarked: bool = False,
               featured: bool | None = None, include_private: bool = False,
               sort: Literal["latest", "hot", "likes", "updated"] = "latest",
               page: Page = 1, page_size: PageSize = 20):
    p = BlogPost
    stmt = service.feed(db, p, viewer, author, tag, visibility, mine, include_private).options(defer(p.content_md))
    if q:
        stmt = stmt.where(or_(*(column.icontains(q.strip(), autoescape=True) for column in
                                (p.title, p.summary, p.content_md, p.category, p.series_name, cast(p.tags_json, Text)))))
    if category:
        stmt = stmt.where(p.category == category)
    if series:
        stmt = stmt.where(p.series_name == series)
    if featured is not None:
        stmt = stmt.where(p.is_featured == featured)
    if bookmarked:
        if not viewer:
            raise HTTPException(401)
        stmt = stmt.join(BlogPostBookmark).where(BlogPostBookmark.user_id == viewer.id)
    ranking = {
        "latest": func.coalesce(p.published_at, p.created_at),
        "hot": p.view_count + 5 * p.like_count + 3 * p.comment_count + 4 * p.bookmark_count,
        "likes": p.like_count, "updated": p.updated_at,
    }
    stmt = stmt.order_by(p.is_pinned.desc(), ranking[sort].desc(), p.id.desc())
    return service.paginate(db, stmt, page, page_size,
                            lambda rows, people: [service.summary(row, people) for row in rows])


@router.post("", status_code=201)
def create_post(payload: schema.PostCreate, db: DB, user: Member):
    post = BlogPost(author_id=user.id, visibility=payload.visibility)
    return service.save_post(db, post, payload, user)


@router.get("/random")
def random_posts(db: DB, viewer: Viewer, exclude_slug: str | None = None,
                 limit: int = Query(3, ge=1, le=10)):
    stmt = select(BlogPost).options(defer(BlogPost.content_md)).where(service.visible(BlogPost, viewer))
    if exclude_slug is not None:
        stmt = stmt.where(BlogPost.slug != exclude_slug)
    posts = db.scalars(stmt.order_by(func.random()).limit(limit)).all()
    people = service.authors(db, {post.author_id for post in posts})
    return {"items": [service.summary(post, people) for post in posts]}


@router.get("/activity")
def activity(db: DB, viewer: Viewer, author: str | None = None):
    zone = timezone(timedelta(hours=8))
    today = utcnow().astimezone(zone).date()
    end = datetime.combine(today + timedelta(days=1), time.min, zone)
    timestamp = func.coalesce(BlogPost.published_at, BlogPost.created_at)
    day = cast(func.timezone("Asia/Shanghai", timestamp), Date)
    stmt = select(day, func.count()).where(
        service.visible(BlogPost, viewer), timestamp >= end - timedelta(days=365), timestamp < end,
    )
    if author is not None:
        stmt = stmt.where(BlogPost.author_id == service.author_by_key(db, author).id)
    days = [{"date": date.isoformat(), "count": count}
            for date, count in db.execute(stmt.group_by(day).order_by(day))]
    return {"days": days, "total": sum(item["count"] for item in days)}


@router.get("/{slug_or_id}")
def get_post(slug_or_id: str, db: DB, viewer: Viewer, track_view: bool = True):
    post = service.lookup(db, BlogPost, slug_or_id, viewer, lock=track_view)
    if track_view:
        post.view_count += 1
        db.commit()
    return service.detail(db, post, viewer)


@router.patch("/{post_id}")
def update_post(post_id: int, payload: schema.PostPatch, db: DB, user: Member):
    post = service.lookup(db, BlogPost, post_id, user)
    if post.author_id != user.id:
        raise HTTPException(403)
    return service.save_post(db, post, payload, user)


@router.delete("/{post_id}")
def delete_post(post_id: int, db: DB, user: Member):
    return delete_item(db, service.lookup(db, BlogPost, post_id, user), user)


@router.patch("/{post_id}/moderate")
def moderate(post_id: int, payload: schema.Moderate, db: DB, user: Admin):
    post = service.lookup(db, BlogPost, post_id, user)
    if post.visibility not in service.COMMUNITY:
        raise HTTPException(403)
    for key, value in payload.model_dump(exclude_unset=True).items():
        setattr(post, key, value)
    db.commit()
    return service.detail(db, post, user)


@router.post("/{post_id}/like")
def like(post_id: int, db: DB, user: Member):
    return service.toggle(db, service.lookup(db, BlogPost, post_id, user), user, BlogPostLike)


@router.post("/{post_id}/bookmark")
def bookmark(post_id: int, db: DB, user: Member):
    return service.toggle(db, service.lookup(db, BlogPost, post_id, user), user, BlogPostBookmark)


@router.get("/{post_id}/comments")
def list_comments(post_id: int, db: DB, viewer: Viewer):
    post = service.lookup(db, BlogPost, post_id, viewer, lock=False)
    rows = db.scalars(select(BlogComment).where(BlogComment.post_id == post.id).order_by(BlogComment.id)).all()
    people = service.authors(db, {row.author_id for row in rows})
    return dict(items=[comment_out(row, people, post, viewer) for row in rows], total=len(rows))


@router.post("/{post_id}/comments", status_code=201)
def create_comment(post_id: int, payload: schema.CommentCreate, db: DB, user: Member):
    post = service.lookup(db, BlogPost, post_id, user)
    if payload.parent_id:
        parent = db.get(BlogComment, payload.parent_id)
        if not parent or parent.post_id != post.id:
            raise HTTPException(422, "Invalid parent comment")
    row = BlogComment(post_id=post.id, author_id=user.id, **payload.model_dump())
    db.add(row)
    recount_comments(db, post)
    return comment_out(row, service.authors(db, [user.id]), post, user)

"""Blog Garden HTTP endpoints."""
from datetime import datetime, time, timedelta, timezone
import hashlib
import re
from typing import Annotated, Literal
from uuid import uuid4

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request, Response, UploadFile
from sqlalchemy import Date, Text, and_, case, cast, delete, func, or_, select, text, update
from sqlalchemy.dialects.postgresql import JSONB, array, insert
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, defer

from app import blog_schemas as schema, blog_service as service
from app.avatar_service import detect_image_content_type
from app.config import get_settings
from app.database import get_db
from app.deps import (
    AuthPrincipal, BlogDbSession, get_current_user, get_optional_current_user, has_admin_privileges,
    optional_blog_actor, reject_pat, require_admin, require_blog_actor,
)
from app.models import (
    BlogApiToken, BlogCategory, BlogComment, BlogDailyAnalytics, BlogImage, BlogMoment, BlogMomentLike,
    BlogNotification, BlogPost, BlogPostBookmark, BlogPostLike, BlogProfile, BlogSiteSettings,
    User, utcnow,
)
from app.security import (
    BLOG_PAT_SCOPES, decrypt_pat_for_reveal, encrypt_pat_for_reveal,
    generate_pat, hash_pat, verify_password, verify_pat_hash,
)

IMAGE_QUOTA_BYTES = 100 * 1024 * 1024
_FORWARDED_PREFIX_RE = re.compile(r"^/[a-zA-Z0-9_/-]*$")
_STATIC_ANALYTICS_PATHS = frozenset({
    "/", "/archives", "/categories", "/tags", "/bloggers", "/moments",
    "/studio", "/settings", "/media", "/admin", "/login", "/about",
    "/music", "/bangumi", "/write",
})


def public_blog_base(request: Request) -> str:
    configured = get_settings().blog_public_url.strip()
    if configured and configured.lower().startswith(("http://", "https://")):
        return configured.rstrip("/")
    proto_hdr = (request.headers.get("x-forwarded-proto") or "").split(",", 1)[0].strip().lower()
    scheme = proto_hdr if proto_hdr in ("http", "https") else request.url.scheme
    host_hdr = (request.headers.get("host") or "").split(",", 1)[0].strip()
    netloc = host_hdr or request.url.netloc
    prefix_hdr = (request.headers.get("x-forwarded-prefix") or "").split(",", 1)[0].strip()
    prefix = ""
    if prefix_hdr and _FORWARDED_PREFIX_RE.fullmatch(prefix_hdr):
        stripped = prefix_hdr.strip("/")
        if stripped:
            prefix = "/" + stripped
    return f"{scheme}://{netloc}{prefix}"


def _normalize_analytics_path(raw_path: str) -> str:
    path = raw_path.strip().split("?", 1)[0].split("#", 1)[0]
    if not path.startswith("/"):
        path = "/" + path
    path = re.sub(r"/+", "/", path)
    if len(path) > 1:
        path = path.rstrip("/") or "/"
    if path in _STATIC_ANALYTICS_PATHS:
        return path
    if path == "/u" or path.startswith("/u/"):
        return "/u/:author"
    if path.startswith("/post/"):
        return "/post/:slug"
    if path.startswith("/write/"):
        return "/write/:id"
    if path.startswith("/edit/"):
        return "/edit/:id"
    return "/other"

router = APIRouter(prefix="/api/blogs", tags=["blogs"])
DB = BlogDbSession
Reader = Annotated[AuthPrincipal, Depends(require_blog_actor("blog:read"))]
OptionalReader = Annotated[AuthPrincipal | None, Depends(optional_blog_actor("blog:read"))]
Writer = Annotated[AuthPrincipal, Depends(require_blog_actor("blog:write"))]
Uploader = Annotated[AuthPrincipal, Depends(require_blog_actor("media:write"))]

# Web-only handlers share the request-scoped session of Member, Viewer and Admin.
WebDB = Annotated[Session, Depends(get_db)]
Member = Annotated[User, Depends(get_current_user)]
Viewer = Annotated[User | None, Depends(get_optional_current_user)]
Admin = Annotated[User, Depends(require_admin)]
Page = Annotated[int, Query(ge=1, le=2**31 - 1)]
PageSize = Annotated[int, Query(ge=1, le=100)]


def _token_item(row: BlogApiToken, user: User, now: datetime, *, can_reveal: bool) -> schema.ApiTokenItem:
    if row.revoked_at is not None:
        status = "revoked"
    elif row.token_version != user.token_version:
        status = "invalidated"
    elif row.expires_at is not None and row.expires_at <= now:
        status = "expired"
    else:
        status = "active"
    return schema.ApiTokenItem(
        id=row.id, name=row.name, token_prefix=row.token_prefix, scopes=row.scopes_json,
        created_at=row.created_at, expires_at=row.expires_at, revoked_at=row.revoked_at,
        last_used_at=row.last_used_at, status=status, can_reveal=can_reveal,
    )


def _purge_inactive_api_tokens(db: Session, user_id: int, token_version: int, now: datetime) -> int:
    result = db.execute(
        delete(BlogApiToken).where(
            BlogApiToken.user_id == user_id,
            or_(
                BlogApiToken.revoked_at.is_not(None),
                BlogApiToken.token_version != token_version,
                and_(BlogApiToken.expires_at.is_not(None), BlogApiToken.expires_at <= now),
            ),
        )
    )
    return int(result.rowcount or 0)


@router.get("/api-tokens")
def list_api_tokens(db: WebDB, user: Member) -> schema.ApiTokenList:
    now = utcnow()
    if _purge_inactive_api_tokens(db, user.id, user.token_version, now):
        db.commit()
    rows = db.execute(
        select(BlogApiToken, BlogApiToken.token_encrypted.is_not(None))
        .options(defer(BlogApiToken.token_hash), defer(BlogApiToken.token_encrypted))
        .where(
            BlogApiToken.user_id == user.id,
            BlogApiToken.revoked_at.is_(None),
            BlogApiToken.token_version == user.token_version,
            or_(BlogApiToken.expires_at.is_(None), BlogApiToken.expires_at > now),
        )
        .order_by(BlogApiToken.id.desc())
    ).all()
    return schema.ApiTokenList(
        items=[_token_item(row, user, now, can_reveal=bool(has_secret)) for row, has_secret in rows]
    )


@router.post("/api-tokens", status_code=201)
def create_api_token(payload: schema.ApiTokenCreate, response: Response, db: WebDB, user: Member) -> schema.ApiTokenCreated:
    # A password change may have committed while this request waited for the lock.
    version = db.scalar(select(User.token_version).where(User.id == user.id).with_for_update())
    if version != user.token_version:
        raise HTTPException(401, "Invalid or expired token")
    now = utcnow()
    _purge_inactive_api_tokens(db, user.id, version, now)
    active = db.scalar(select(func.count()).select_from(BlogApiToken).where(
        BlogApiToken.user_id == user.id, BlogApiToken.revoked_at.is_(None),
        BlogApiToken.token_version == version,
        or_(BlogApiToken.expires_at.is_(None), BlogApiToken.expires_at > now),
    ))
    if active >= 10:
        raise HTTPException(409, "最多同时持有 10 个有效 API 密钥")
    raw = generate_pat()
    row = BlogApiToken(
        user_id=user.id, name=payload.name, token_prefix=raw[:20], token_hash=hash_pat(raw),
        token_encrypted=encrypt_pat_for_reveal(raw, user.id),
        token_version=version, scopes_json=payload.scopes, expires_at=payload.expires_at, created_at=now,
    )
    db.add(row)
    db.commit()
    response.headers["Cache-Control"] = "no-store"
    return schema.ApiTokenCreated(token=raw, item=_token_item(row, user, now, can_reveal=True))


@router.post("/api-tokens/{token_id}/reveal")
def reveal_api_token(
    token_id: int,
    payload: schema.ApiTokenRevealInput,
    response: Response,
    db: WebDB,
    user: Member,
) -> schema.ApiTokenRevealed:
    fresh_user = db.scalar(select(User).where(User.id == user.id))
    if fresh_user is None or fresh_user.token_version != user.token_version:
        raise HTTPException(401, "Invalid or expired token")
    if not verify_password(payload.password, fresh_user.password_hash):
        raise HTTPException(401, "登录密码错误，无法查看密钥")
    row = db.scalar(select(BlogApiToken).where(
        BlogApiToken.id == token_id, BlogApiToken.user_id == user.id
    ))
    if row is None:
        raise HTTPException(404, "密钥不存在或已失效")
    now = utcnow()
    if (
        row.revoked_at is not None
        or row.token_version != fresh_user.token_version
        or (row.expires_at is not None and row.expires_at <= now)
    ):
        db.delete(row)
        db.commit()
        raise HTTPException(404, "该密钥已失效并已自动删除")
    if not row.token_encrypted:
        raise HTTPException(409, "该旧密钥创建时未加密保存，请删除后重新创建")
    plaintext = decrypt_pat_for_reveal(row.token_encrypted, user.id)
    if not plaintext or not verify_pat_hash(plaintext, row.token_hash):
        raise HTTPException(409, "密钥解密校验失败，请删除后重新创建")
    response.headers["Cache-Control"] = "no-store"
    return schema.ApiTokenRevealed(id=row.id, token=plaintext)


@router.delete("/api-tokens/{token_id}")
def revoke_api_token(token_id: int, db: WebDB, user: Member):
    row = db.scalar(select(BlogApiToken).where(
        BlogApiToken.id == token_id, BlogApiToken.user_id == user.id
    ).with_for_update())
    if row is None:
        raise HTTPException(404)
    db.delete(row)
    db.commit()
    return {"revoked": True, "deleted": True, "id": token_id}


@router.post("/api-tokens/revoke-all")
def revoke_all_api_tokens(db: WebDB, user: Member):
    result = db.execute(delete(BlogApiToken).where(BlogApiToken.user_id == user.id))
    db.commit()
    count = int(result.rowcount or 0)
    return {"revoked": count, "deleted": count}


@router.get("/me")
def blog_me(db: DB, actor: Reader):
    user = actor.user
    _, total_bytes = _image_usage(db, user.id)
    return dict(id=user.id, username=user.username, student_id=user.student_id, display_name=user.display_name,
                auth_type=actor.auth_type, scopes=sorted(actor.scopes) if actor.auth_type == "pat" else BLOG_PAT_SCOPES,
                total_bytes=total_bytes, quota_bytes=IMAGE_QUOTA_BYTES)


@router.get("/site-config")
def get_site_config(db: WebDB):
    return service.site_config_out(service.get_or_create_site_settings(db, commit=True))


@router.patch("/admin/site-config")
def update_site_config(payload: schema.SiteSettingsPatch, db: WebDB, user: Admin):
    db.execute(
        insert(BlogSiteSettings).values(id=1).on_conflict_do_nothing(index_elements=[BlogSiteSettings.id])
    )
    row = db.scalar(select(BlogSiteSettings).where(BlogSiteSettings.id == 1).with_for_update())
    values = payload.model_dump(exclude_unset=True)
    expected_updated_at = values.pop("expected_updated_at", None)
    current = schema.normalize_utc(row.updated_at) if row.updated_at is not None else None
    if expected_updated_at is not None and current != expected_updated_at:
        raise HTTPException(409, "站点全局配置已在其他标签页或设备被更新，请刷新核对后再保存")

    old_title = row.broadcast_title
    old_content = row.broadcast_content
    old_enabled = row.broadcast_enabled
    broadcast_changed = False
    if "broadcast_version" not in payload.model_fields_set:
        new_title = values.get("broadcast_title", old_title)
        new_content = values.get("broadcast_content", old_content)
        new_enabled = values.get("broadcast_enabled", old_enabled)
        broadcast_changed = (
            new_title != old_title
            or new_content != old_content
            or (not old_enabled and new_enabled)
        )
    for key, value in values.items():
        setattr(row, key, value)
    if broadcast_changed:
        row.broadcast_version = BlogSiteSettings.broadcast_version + 1
    now = utcnow()
    if current is not None and now <= current:
        now = current + timedelta(microseconds=1)
    row.updated_at = now
    db.commit()
    db.refresh(row)
    return service.site_config_out(row)


@router.get("/categories")
def list_categories(db: DB, actor: OptionalReader, include_disabled: bool = False):
    service.seed_default_categories(db, commit=True)
    show_disabled = include_disabled and has_admin_privileges(actor)
    stmt = select(BlogCategory)
    if not show_disabled:
        stmt = stmt.where(BlogCategory.is_enabled.is_(True))
    rows = db.scalars(stmt.order_by(BlogCategory.sort_order.asc(), BlogCategory.id.asc())).all()
    return {"items": [service.category_out(row) for row in rows], "include_disabled": show_disabled}


@router.post("/admin/categories", status_code=201)
def create_category(payload: schema.CategoryCreate, db: WebDB, user: Admin):
    service.seed_default_categories(db)
    row = BlogCategory(**payload.model_dump())
    db.add(row)
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        if getattr(exc.orig, "sqlstate", None) == "23505":
            raise HTTPException(409, "分类名称或别名已存在") from exc
        raise
    db.refresh(row)
    return service.category_out(row)


@router.patch("/admin/categories/{category_id}")
def update_category(category_id: int, payload: schema.CategoryPatch, db: WebDB, user: Admin):
    cat = db.scalar(select(BlogCategory).where(BlogCategory.id == category_id).with_for_update())
    if not cat:
        raise HTTPException(404, "分类不存在")
    data = payload.model_dump(exclude_unset=True)
    expected_updated_at = data.pop("expected_updated_at", None)
    current = schema.normalize_utc(cat.updated_at) if cat.updated_at is not None else None
    if expected_updated_at is not None and current != expected_updated_at:
        raise HTTPException(409, "分类已在其他标签页或设备被更新，请刷新核对后再保存")

    for key, value in data.items():
        setattr(cat, key, value)
    now = utcnow()
    if current is not None and now <= current:
        now = current + timedelta(microseconds=1)
    cat.updated_at = now
    try:
        service.mark_categories_seeded(db)
        db.flush()
        result = service.category_out(cat)
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        if getattr(exc.orig, "sqlstate", None) == "23505":
            raise HTTPException(409, "分类名称或别名已存在") from exc
        raise
    return result


@router.delete("/admin/categories/{category_id}")
def delete_category(category_id: int, db: WebDB, user: Admin, expected_updated_at: datetime | None = None):
    row = db.scalar(select(BlogCategory).where(BlogCategory.id == category_id).with_for_update())
    if not row:
        raise HTTPException(404, "分类不存在")
    if expected_updated_at is not None:
        expected = schema.normalize_utc(expected_updated_at)
        current = schema.normalize_utc(row.updated_at) if row.updated_at is not None else None
        if current != expected:
            raise HTTPException(409, "分类已在其他标签页或设备被更新，请刷新核对后再删除")
    service.mark_categories_seeded(db)
    db.delete(row)
    db.commit()
    return {"deleted": True, "id": category_id}


@router.get("/rss.xml")
def global_rss(request: Request, db: WebDB):
    settings = service.get_or_create_site_settings(db, commit=True)
    posts = db.scalars(
        select(BlogPost)
        .options(defer(BlogPost.content_md))
        .where(
            BlogPost.visibility == "public",
            BlogPost.password_hash.is_(None),
            BlogPost.show_in_plaza.is_(True),
            BlogPost.plaza_hidden.is_(False),
        )
        .order_by(func.coalesce(BlogPost.published_at, BlogPost.created_at).desc(), BlogPost.id.desc())
        .limit(50)
    ).all()
    people = service.authors(db, {post.author_id for post in posts})
    base_url = public_blog_base(request)
    xml = service.build_rss_xml(
        settings.site_title, base_url + "/", settings.site_subtitle, posts, people, base_url
    )
    return Response(content=xml, media_type="application/rss+xml; charset=utf-8")


@router.get("/sitemap.xml")
def sitemap(request: Request, db: WebDB):
    post_rows = db.execute(
        select(BlogPost.slug, func.coalesce(BlogPost.updated_at, BlogPost.published_at, BlogPost.created_at))
        .where(BlogPost.visibility == "public", BlogPost.password_hash.is_(None))
        .order_by(BlogPost.id.desc())
    ).all()
    author_rows = db.execute(
        select(User.student_id, User.username).where(
            User.is_active.is_(True),
            User.id.in_(
                select(BlogPost.author_id).where(BlogPost.visibility == "public", BlogPost.password_hash.is_(None))
            ),
        ).order_by(User.id.asc())
    ).all()
    author_keys = [student_id or username for student_id, username in author_rows]
    xml = service.build_sitemap_xml(public_blog_base(request), post_rows, author_keys)
    return Response(content=xml, media_type="application/xml; charset=utf-8")


@router.get("/overview")
def overview(db: WebDB, viewer: Viewer):
    return service.overview(db, viewer)


@router.get("/profile/me")
def my_profile(db: WebDB, user: Member):
    # The public profile falls back to the account timestamp, which is not a profile version.
    row = db.get(BlogProfile, user.id)
    result = service.profile(db, user)
    if row is None:
        result["updated_at"] = None
    return result


def _nested_jsonb_object(root_expr, key: str):
    extracted = func.jsonb_extract_path(root_expr, key, type_=JSONB)
    return case(
        (func.jsonb_typeof(extracted) == "object", extracted),
        else_=cast({}, JSONB),
    )


@router.patch("/profile/me")
def update_profile(payload: schema.ProfilePatch, db: WebDB, user: Member):
    values = {}
    data = payload.model_dump()
    for name in payload.model_fields_set - {"expected_updated_at", "expect_uninitialized"}:
        key = name + "_json" if name in ("social_links", "theme_config", "playlist", "bangumi") else name
        values[key] = data[name]
    conflict = "个人资料已在其他标签页或设备更新，请刷新并核对后再保存"
    if payload.expect_uninitialized or payload.expected_updated_at is not None:
        # Lock only the version so the session cannot cache stale profile data after the upsert.
        version = db.execute(
            select(BlogProfile.updated_at).where(BlogProfile.user_id == user.id).with_for_update()
        ).one_or_none()
        if payload.expect_uninitialized:
            if version is not None:
                raise HTTPException(409, conflict)
        elif (version is None or version.updated_at is None
              or schema.normalize_utc(version.updated_at) != payload.expected_updated_at):
            raise HTTPException(409, conflict)

    values["updated_at"] = utcnow()
    if "theme_config" in payload.model_fields_set:
        values["theme_config_json"] = payload.theme_config.model_dump(exclude_unset=True)
    stmt = insert(BlogProfile).values(user_id=user.id, **values)
    if payload.expect_uninitialized:
        # A missing row cannot be locked. Only the winner of a concurrent insert may save.
        created = db.scalar(stmt.on_conflict_do_nothing(
            index_elements=[BlogProfile.user_id]
        ).returning(BlogProfile.user_id))
        if created is None:
            raise HTTPException(409, conflict)
        db.commit()
        return service.profile(db, user)

    updates = values.copy()
    updates["updated_at"] = func.greatest(
        BlogProfile.updated_at + text("interval '1 microsecond'"), values["updated_at"]
    )
    if "theme_config_json" in values:
        # Merge nested theme objects atomically so concurrent partial edits survive the upsert.
        current = case(
            (func.jsonb_typeof(BlogProfile.theme_config_json) == "object", BlogProfile.theme_config_json),
            else_=cast({}, JSONB),
        )
        merged = current.concat(stmt.excluded.theme_config_json)
        theme = values["theme_config_json"]
        if "petals_enabled" in theme and "ambient_effect" not in theme:
            if theme["petals_enabled"]:
                merged = case(
                    (func.jsonb_extract_path_text(current, "ambient_effect") == "off", merged.concat({"ambient_effect": "sakura"})),
                    else_=merged,
                )
            else:
                merged = merged.concat({"ambient_effect": "off"})
        if "visible_modules" in theme:
            modules = _nested_jsonb_object(current, "visible_modules").concat(
                stmt.excluded.theme_config_json["visible_modules"]
            )
            merged = func.jsonb_set(merged, array(["visible_modules"]), modules, True)
        if "plaza_style" in theme:
            plaza_merged = _nested_jsonb_object(current, "plaza_style").concat(
                stmt.excluded.theme_config_json["plaza_style"]
            )
            merged = func.jsonb_set(merged, array(["plaza_style"]), plaza_merged, True)
        updates["theme_config_json"] = merged
    db.execute(stmt.on_conflict_do_update(index_elements=[BlogProfile.user_id], set_=updates))
    db.commit()
    return service.profile(db, user)


@router.get("/authors")
def author_directory(db: WebDB, viewer: Viewer, q: str | None = None, page: Page = 1, page_size: PageSize = 24):
    return service.author_directory(db, viewer, page, page_size, q=q)


@router.get("/authors/{author_key}/rss.xml")
def author_rss(author_key: str, request: Request, db: WebDB):
    user = service.author_by_key(db, author_key)
    author_profile = service.profile(db, user)
    posts = db.scalars(
        select(BlogPost)
        .options(defer(BlogPost.content_md))
        .where(BlogPost.author_id == user.id, BlogPost.visibility == "public", BlogPost.password_hash.is_(None))
        .order_by(func.coalesce(BlogPost.published_at, BlogPost.created_at).desc(), BlogPost.id.desc())
        .limit(50)
    ).all()
    people = service.authors(db, [user.id])
    base_url = public_blog_base(request)
    xml = service.build_rss_xml(
        author_profile["site_title"],
        f"{base_url}/u/{author_profile['author_key']}",
        author_profile["site_subtitle"] or author_profile["bio"] or f"{author_profile['nickname']} 的博客",
        posts,
        people,
        base_url,
    )
    return Response(content=xml, media_type="application/rss+xml; charset=utf-8")


@router.get("/authors/{author_key}")
def author_page(author_key: str, db: WebDB, viewer: Viewer):
    return service.overview(db, viewer, service.author_by_key(db, author_key))


@router.get("/moments")
def list_moments(db: DB, actor: OptionalReader, author: str | None = None, tag: str | None = None,
                 visibility: schema.MomentVisibility | None = None, mine: bool = False,
                 include_private: bool = False, page: Page = 1, page_size: PageSize = 20):
    viewer = actor.user if actor else None
    stmt = service.feed(db, BlogMoment, viewer, author, tag, visibility, mine, include_private)
    return service.paginate(db, stmt.order_by(BlogMoment.id.desc()), page, page_size,
                            lambda rows, people: service.moments(
                                db, rows, people, viewer, can_admin=has_admin_privileges(actor)))


@router.post("/moments", status_code=201)
def create_moment(payload: schema.MomentCreate, db: DB, actor: Writer):
    user = actor.user
    row = BlogMoment(author_id=user.id, images_json=payload.images, tags_json=payload.tags,
                     content=payload.content, mood=payload.mood, visibility=payload.visibility)
    db.add(row)
    db.commit()
    return service.moments(db, [row], service.authors(db, [user.id]), user,
                           can_admin=has_admin_privileges(actor))[0]


@router.post("/moments/{moment_id}/like", dependencies=[Depends(reject_pat)])
def like_moment(moment_id: int, db: WebDB, user: Viewer):
    moment = service.lookup(db, BlogMoment, moment_id, user, lock=user is not None)
    if user is None:
        raise HTTPException(401, "Authentication required")
    return service.toggle(db, moment, user, BlogMomentLike)


def delete_item(db, item, user):
    if not service.can_delete(item, user, can_admin=user.role == "admin"):
        raise HTTPException(403)
    db.delete(item)
    db.commit()
    return dict(deleted=True, id=item.id)


@router.delete("/moments/{moment_id}")
def delete_moment(moment_id: int, db: WebDB, user: Member):
    return delete_item(db, service.lookup(db, BlogMoment, moment_id, user), user)


def _image_usage(db: Session, user_id: int) -> tuple[int, int]:
    count, total_bytes = db.execute(
        select(func.count(), func.coalesce(func.sum(BlogImage.size_bytes), 0))
        .where(BlogImage.uploader_id == user_id)
    ).one()
    return count, int(total_bytes)


def _uploaded_image(image: BlogImage, *, deduplicated: bool):
    return dict(id=image.id, url=f"/api/blogs/images/{image.id}", content_type=image.content_type,
                size_bytes=image.size_bytes, deduplicated=deduplicated)


@router.post("/images", status_code=201)
def upload_image(file: UploadFile, db: DB, actor: Uploader):
    user = actor.user
    limit = 10 * 1024 * 1024
    data = file.file.read(limit + 1)
    if len(data) > limit:
        raise HTTPException(413, "图片不能超过 10 MiB")
    content_type = detect_image_content_type(data)
    if not content_type:
        raise HTTPException(400, "仅支持 JPG、PNG、WebP 或 GIF")
    digest = hashlib.sha256(data).hexdigest()
    db.scalar(select(User.id).where(User.id == user.id).with_for_update())
    existing = db.scalar(
        select(BlogImage).options(defer(BlogImage.data))
        .where(BlogImage.uploader_id == user.id, BlogImage.sha256 == digest)
        .order_by(BlogImage.created_at.asc(), BlogImage.id.asc()).limit(1)
    )
    if existing is not None:
        return _uploaded_image(existing, deduplicated=True)
    _, used = _image_usage(db, user.id)
    if used + len(data) > IMAGE_QUOTA_BYTES:
        raise HTTPException(413, "个人图床配额已满（上限 100 MiB）")
    image = BlogImage(id=str(uuid4()), uploader_id=user.id, content_type=content_type,
                      filename=(file.filename or "image")[:255], size_bytes=len(data), data=data, sha256=digest)
    db.add(image)
    db.commit()
    return _uploaded_image(image, deduplicated=False)


@router.get("/images/mine")
def list_my_images(db: DB, actor: Reader, page: Page = 1, page_size: PageSize = 20):
    user = actor.user
    base = select(BlogImage).options(defer(BlogImage.data)).where(BlogImage.uploader_id == user.id)
    total, total_bytes = _image_usage(db, user.id)
    rows = db.scalars(
        base.order_by(BlogImage.created_at.desc(), BlogImage.id.desc())
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()
    refs = service.image_ref_counts(db, [row.id for row in rows])
    items = [
        {
            "id": row.id,
            "url": f"/api/blogs/images/{row.id}",
            "filename": row.filename,
            "content_type": row.content_type,
            "size_bytes": row.size_bytes,
            "created_at": row.created_at,
            "ref_count": refs.get(row.id, 0),
        }
        for row in rows
    ]
    return {
        "items": items,
        "total": total,
        "page": page,
        "page_size": page_size,
        "total_bytes": int(total_bytes or 0),
        "quota_bytes": IMAGE_QUOTA_BYTES,
    }


@router.get("/images/{image_id}")
def get_image(image_id: str, db: WebDB):
    image = db.get(BlogImage, image_id)
    if not image:
        raise HTTPException(404)
    return Response(image.data, media_type=image.content_type, headers={
        "X-Content-Type-Options": "nosniff", "Cache-Control": "public, max-age=31536000, immutable",
    })


@router.delete("/images/{image_id}")
def delete_image(image_id: str, db: WebDB, user: Member):
    image = db.get(BlogImage, image_id)
    if not image:
        raise HTTPException(404)
    if image.uploader_id != user.id and user.role != "admin":
        raise HTTPException(403)
    db.delete(image)
    db.commit()
    return {"deleted": True, "id": image_id}


@router.get("/notifications")
def list_notifications(db: WebDB, user: Member, page: Page = 1, page_size: PageSize = 20):
    base = (
        select(BlogNotification, BlogPost.slug, BlogPost.title, BlogPost.password_hash, BlogPost.author_id)
        .join(BlogPost, BlogPost.id == BlogNotification.post_id)
        .where(BlogNotification.recipient_id == user.id, service.visible(BlogPost, user, True))
    )
    total = db.scalar(select(func.count()).select_from(base.subquery()))
    unread_count = db.scalar(
        select(func.count()).select_from(base.where(BlogNotification.is_read.is_(False)).subquery())
    )
    rows = db.execute(
        base.order_by(BlogNotification.created_at.desc(), BlogNotification.id.desc())
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()
    people = service.authors(db, {n.actor_id for n, _, _, _, _ in rows})
    items = [
        {
            "id": n.id,
            "kind": n.kind,
            "post_id": n.post_id,
            "post_slug": slug,
            "post_title": title,
            "comment_id": n.comment_id,
            "excerpt": "" if (password_hash is not None and post_author_id != user.id) else n.excerpt,
            "is_read": n.is_read,
            "created_at": n.created_at,
            "actor": people[n.actor_id],
        }
        for n, slug, title, password_hash, post_author_id in rows
    ]
    return {
        "items": items,
        "unread_count": unread_count,
        "total": total,
        "page": page,
        "page_size": page_size,
    }


@router.post("/notifications/read-all")
def read_all_notifications(db: WebDB, user: Member):
    db.execute(
        update(BlogNotification)
        .where(BlogNotification.recipient_id == user.id, BlogNotification.is_read.is_(False))
        .values(is_read=True)
    )
    db.commit()
    return {"ok": True}


@router.post("/notifications/{notification_id}/read")
def read_notification(notification_id: int, db: WebDB, user: Member):
    row = db.get(BlogNotification, notification_id)
    if not row:
        raise HTTPException(404)
    if row.recipient_id != user.id:
        raise HTTPException(403)
    row.is_read = True
    db.commit()
    return {"id": row.id, "is_read": True}


@router.get("/admin/comments")
def admin_list_comments(db: WebDB, user: Admin, page: Page = 1, page_size: PageSize = 20):
    base = (
        select(BlogComment, BlogPost.slug, BlogPost.title, BlogPost.visibility)
        .join(BlogPost, BlogPost.id == BlogComment.post_id)
        .where(
            BlogPost.visibility.in_(service.COMMUNITY),
            or_(BlogPost.password_hash.is_(None), BlogPost.author_id == user.id),
        )
    )
    total = db.scalar(select(func.count()).select_from(base.subquery()))
    rows = db.execute(
        base.order_by(BlogComment.created_at.desc(), BlogComment.id.desc())
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()
    people = service.authors(db, {c.author_id for c, _, _, _ in rows})
    items = [
        {
            "id": c.id,
            "post_id": c.post_id,
            "post_slug": slug,
            "post_title": title,
            "post_visibility": visibility,
            "parent_id": c.parent_id,
            "content": c.content,
            "created_at": c.created_at,
            "updated_at": c.updated_at,
            "author": people[c.author_id],
        }
        for c, slug, title, visibility in rows
    ]
    return {"items": items, "total": total, "page": page, "page_size": page_size}


@router.post("/analytics/hit")
def record_analytics_hit(payload: schema.AnalyticsHitInput, db: WebDB):
    settings = service.get_or_create_site_settings(db)
    if not settings.analytics_enabled:
        return {"ok": True}
    path_key = _normalize_analytics_path(payload.path)
    today_utc8 = utcnow().astimezone(timezone(timedelta(hours=8))).date()
    stmt = insert(BlogDailyAnalytics).values(day=today_utc8, path_key=path_key, hits=1)
    stmt = stmt.on_conflict_do_update(
        index_elements=[BlogDailyAnalytics.day, BlogDailyAnalytics.path_key],
        set_={"hits": BlogDailyAnalytics.hits + 1},
    )
    db.execute(stmt)
    db.commit()
    return {"ok": True}


@router.get("/analytics/summary")
def analytics_summary(db: WebDB, user: Admin):
    settings = service.get_or_create_site_settings(db, commit=True)
    today_utc8 = utcnow().astimezone(timezone(timedelta(hours=8))).date()
    start_day = today_utc8 - timedelta(days=13)
    daily_rows = dict(
        db.execute(
            select(BlogDailyAnalytics.day, func.sum(BlogDailyAnalytics.hits))
            .where(BlogDailyAnalytics.day >= start_day, BlogDailyAnalytics.day <= today_utc8)
            .group_by(BlogDailyAnalytics.day)
        ).all()
    )
    daily = [
        {"date": (start_day + timedelta(days=i)).isoformat(), "hits": int(daily_rows.get(start_day + timedelta(days=i), 0))}
        for i in range(14)
    ]
    top_rows = db.execute(
        select(BlogDailyAnalytics.path_key, func.sum(BlogDailyAnalytics.hits).label("hits"))
        .where(BlogDailyAnalytics.day >= start_day, BlogDailyAnalytics.day <= today_utc8)
        .group_by(BlogDailyAnalytics.path_key)
        .order_by(func.sum(BlogDailyAnalytics.hits).desc(), BlogDailyAnalytics.path_key.asc())
        .limit(20)
    ).all()
    return {
        "enabled": settings.analytics_enabled,
        "total_hits_14d": sum(item["hits"] for item in daily),
        "today_hits": int(daily_rows.get(today_utc8, 0)),
        "daily": daily,
        "top_paths": [{"path": path_key, "hits": int(hits)} for path_key, hits in top_rows],
    }


def comment_out(row, people, post, viewer):
    return dict(service.fields(row, "id post_id parent_id content created_at updated_at"),
                author=people[row.author_id],
                can_delete=service.can_delete(post, viewer, can_admin=bool(viewer and viewer.role == "admin"))
                or bool(viewer and row.author_id == viewer.id))


def recount_comments(db, post):
    db.flush()
    post.comment_count = db.scalar(select(func.count(BlogComment.id)).where(BlogComment.post_id == post.id))
    db.commit()


@router.delete("/comments/{comment_id}")
def delete_comment(comment_id: int, db: WebDB, user: Member):
    post_id = db.scalar(select(BlogComment.post_id).where(BlogComment.id == comment_id))
    if not post_id:
        raise HTTPException(404)
    post = service.lookup(db, BlogPost, post_id, user)
    row = db.get(BlogComment, comment_id)
    if not row:
        raise HTTPException(404)
    if row.author_id != user.id and not service.can_delete(post, user, can_admin=user.role == "admin"):
        raise HTTPException(403)
    db.delete(row)
    recount_comments(db, post)
    return dict(deleted=True, comment_count=post.comment_count)


@router.get("")
def list_posts(db: DB, actor: OptionalReader, q: str | None = None, category: str | None = None,
               tag: str | None = None, series: str | None = None, author: str | None = None,
               visibility: schema.Visibility | None = None, mine: bool = False, bookmarked: bool = False,
               featured: bool | None = None, include_private: bool = False,
               sort: Literal["latest", "hot", "likes", "updated", "archive"] = "latest",
               page: Page = 1, page_size: PageSize = 20):
    viewer = actor.user if actor else None
    p = BlogPost
    author_key = author.strip() if author and author.strip() else None
    allow_own_private = include_private or visibility in ("private", "draft")
    stmt = select(p).options(defer(p.content_md))
    if mine:
        if not viewer:
            raise HTTPException(401)
        stmt = stmt.where(p.author_id == viewer.id, service.visible(p, viewer, True))
        pin_order = ()
    elif bookmarked:
        if not viewer:
            raise HTTPException(401)
        stmt = stmt.join(BlogPostBookmark, BlogPostBookmark.post_id == p.id).where(
            BlogPostBookmark.user_id == viewer.id,
            service.visible(p, viewer, allow_own_private),
        )
        pin_order = ()
    elif author_key:
        user = service.author_by_key(db, author_key)
        stmt = stmt.where(
            p.author_id == user.id,
            service.visible(p, viewer, allow_own_private),
        )
        pin_order = (p.author_pinned.desc(),)
    else:
        plaza_cond = service.plaza_visible(viewer)
        if viewer is not None and allow_own_private:
            plaza_cond = or_(
                plaza_cond,
                and_(p.author_id == viewer.id, p.visibility.in_(("private", "draft"))),
            )
        stmt = stmt.where(plaza_cond)
        pin_order = (p.is_pinned.desc(),)

    if q:
        term = q.strip()
        stmt = stmt.join(User, User.id == p.author_id).outerjoin(BlogProfile, BlogProfile.user_id == User.id)
        can_search_body = or_(p.password_hash.is_(None), p.author_id == viewer.id) if viewer else p.password_hash.is_(None)
        unconditional = (
            p.title, p.category, p.series_name, cast(p.tags_json, Text),
            User.display_name, User.username, User.student_id, BlogProfile.nickname,
        )
        stmt = stmt.where(
            or_(
                *(column.icontains(term, autoescape=True) for column in unconditional),
                and_(can_search_body, p.content_md.icontains(term, autoescape=True)),
                and_(
                    or_(can_search_body, and_(p.summary_is_auto.is_(False), p.summary_confirmed.is_(True))),
                    p.summary.icontains(term, autoescape=True),
                ),
            )
        )
    if category:
        stmt = stmt.where(p.category == category)
    if tag:
        stmt = stmt.where(p.tags_json.contains([tag]))
    if series:
        stmt = stmt.where(p.series_name == series)
    if visibility:
        stmt = stmt.where(p.visibility == visibility)
    if featured is not None:
        stmt = stmt.where(p.is_featured == featured)

    if sort == "archive":
        stmt = stmt.order_by(func.coalesce(p.published_at, p.created_at).desc(), p.id.desc())
    else:
        ranking = {
            "latest": func.coalesce(p.published_at, p.created_at),
            "hot": p.view_count + 5 * p.like_count + 3 * p.comment_count + 4 * p.bookmark_count,
            "likes": p.like_count, "updated": p.updated_at,
        }
        stmt = stmt.order_by(*pin_order, ranking[sort].desc(), p.id.desc())
    return service.paginate(db, stmt, page, page_size,
                            lambda rows, people: [service.summary(row, people, viewer=viewer) for row in rows])


def ensure_enabled_category(db: Session, category_name: str):
    service.seed_default_categories(db)
    enabled = set(db.scalars(select(BlogCategory.name).where(BlogCategory.is_enabled.is_(True))))
    if not enabled:
        raise HTTPException(422, "当前所有分类均已停用，请联系管理员启用分类")
    if category_name not in enabled:
        raise HTTPException(422, "所选分类不存在或已停用")


@router.post("", status_code=201)
def create_post(payload: schema.PostCreate, db: DB, actor: Writer):
    user = actor.user
    ensure_enabled_category(db, payload.category)
    post = BlogPost(author_id=user.id, visibility=payload.visibility)
    return service.save_post(db, post, payload, user, can_admin=has_admin_privileges(actor))


@router.get("/random")
def random_posts(db: WebDB, viewer: Viewer, exclude_slug: str | None = None,
                 limit: int = Query(3, ge=1, le=10)):
    stmt = select(BlogPost).options(defer(BlogPost.content_md)).where(service.plaza_visible(viewer))
    if exclude_slug is not None:
        stmt = stmt.where(BlogPost.slug != exclude_slug)
    posts = db.scalars(stmt.order_by(func.random()).limit(limit)).all()
    people = service.authors(db, {post.author_id for post in posts})
    return {"items": [service.summary(post, people, viewer=viewer) for post in posts]}


@router.get("/activity")
def activity(db: WebDB, viewer: Viewer, author: str | None = None):
    zone = timezone(timedelta(hours=8))
    today = utcnow().astimezone(zone).date()
    end = datetime.combine(today + timedelta(days=1), time.min, zone)
    timestamp = func.coalesce(BlogPost.published_at, BlogPost.created_at)
    day = cast(func.timezone("Asia/Shanghai", timestamp), Date)
    scope = service.visible(BlogPost, viewer) if author is not None else service.plaza_visible(viewer)
    stmt = select(day, func.count()).where(
        scope, timestamp >= end - timedelta(days=365), timestamp < end,
    )
    if author is not None:
        user = service.author_by_key(db, author)
        if not viewer or viewer.id != user.id:
            modules = service.profile(db, user)["theme_config"]["visible_modules"]
            if not modules["stats"]:
                return {"days": [], "total": 0}
        stmt = stmt.where(BlogPost.author_id == user.id)
    days = [{"date": date.isoformat(), "count": count}
            for date, count in db.execute(stmt.group_by(day).order_by(day))]
    return {"days": days, "total": sum(item["count"] for item in days)}


@router.post("/{slug_or_id}/unlock")
def unlock_post(slug_or_id: str, payload: schema.PostUnlockInput, db: WebDB, viewer: Viewer):
    post = service.lookup(db, BlogPost, slug_or_id, viewer, lock=False)
    if not post.password_hash:
        return {"unlocked": True, "unlock_token": ""}
    if not verify_password(payload.password, post.password_hash):
        raise HTTPException(403, "访问密码错误")
    return {"unlocked": True, "unlock_token": service.create_post_unlock_token(post.id, post.password_hash)}


@router.get("/{slug_or_id}")
def get_post(slug_or_id: str, db: DB, actor: OptionalReader, track_view: bool = True,
             x_post_unlock_token: str | None = Header(default=None)):
    viewer = actor.user if actor else None
    post = service.lookup(db, BlogPost, slug_or_id, viewer, lock=track_view)
    if track_view and post.visibility != "draft":
        post.view_count += 1
        db.commit()
    return service.detail(db, post, viewer, unlock_token=x_post_unlock_token,
                          can_admin=has_admin_privileges(actor))


@router.post("/{post_id}/view")
def record_view(post_id: int, db: WebDB, viewer: Viewer):
    post = service.lookup(db, BlogPost, post_id, viewer)
    if post.visibility != "draft":
        post.view_count += 1
        db.commit()
    return {"view_count": post.view_count}


@router.patch("/{post_id}")
def update_post(post_id: int, payload: schema.PostPatch, db: DB, actor: Writer):
    user = actor.user
    post = service.lookup(db, BlogPost, post_id, user)
    if post.author_id != user.id:
        raise HTTPException(403)
    if "category" in payload.model_fields_set and payload.category != post.category:
        ensure_enabled_category(db, payload.category)
    if "content_md" in payload.model_fields_set and payload.content_md != post.content_md:
        if len(payload.content_md) > 200_000:
            raise HTTPException(422, "Content exceeds 200,000 characters")
    if "tags" in payload.model_fields_set and payload.tags != post.tags_json:
        if len(payload.tags) > 10 or any(len(tag) > 32 for tag in payload.tags):
            raise HTTPException(422, "Use up to 10 tags of at most 32 characters each")
    return service.save_post(db, post, payload, user, can_admin=has_admin_privileges(actor))


@router.delete("/{post_id}")
def delete_post(post_id: int, db: WebDB, user: Member, expected_updated_at: datetime | None = None):
    post = service.lookup(db, BlogPost, post_id, user)
    if not service.can_delete(post, user, can_admin=user.role == "admin"):
        raise HTTPException(403)
    if expected_updated_at is not None:
        expected_utc = schema.normalize_utc(expected_updated_at)
        if post.updated_at is None or schema.normalize_utc(post.updated_at) != expected_utc:
            raise HTTPException(409, "文章已在其他标签页或设备更新，请刷新并核对最新内容后再删除")
    return delete_item(db, post, user)


@router.patch("/{post_id}/moderate")
def moderate(
    post_id: int,
    payload: schema.Moderate,
    db: WebDB,
    user: Admin,
    x_post_unlock_token: str | None = Header(default=None),
):
    post = service.lookup(db, BlogPost, post_id, user)
    if post.visibility not in service.COMMUNITY:
        raise HTTPException(403)
    values = payload.model_dump(exclude_unset=True)
    expected = values.pop("expected_updated_at", None)
    current = schema.normalize_utc(post.updated_at) if post.updated_at is not None else None
    if expected is not None and current != expected:
        raise HTTPException(409, "文章已被其他标签页或设备更新，请刷新并核对后再操作")

    next_plaza_hidden = values.get("plaza_hidden", post.plaza_hidden)
    effective_in_plaza = bool(post.show_in_plaza and not next_plaza_hidden)
    if not effective_in_plaza and (values.get("is_pinned") is True or values.get("is_featured") is True):
        raise HTTPException(400, "未在广场展示的文章不能设为全站置顶或精华")

    if next_plaza_hidden:
        values.setdefault("is_pinned", False)
        values.setdefault("is_featured", False)

    changed = any(getattr(post, key) != value for key, value in values.items())
    for key, value in values.items():
        setattr(post, key, value)
    if changed:
        now = utcnow()
        if current is not None and now <= current:
            now = current + timedelta(microseconds=1)
        post.updated_at = now
    db.commit()
    return service.detail(db, post, user, unlock_token=x_post_unlock_token, can_admin=True)


@router.post("/{post_id}/like")
def like(post_id: int, db: WebDB, user: Member):
    return service.toggle(db, service.lookup(db, BlogPost, post_id, user), user, BlogPostLike)


@router.post("/{post_id}/bookmark")
def bookmark(post_id: int, db: WebDB, user: Member):
    return service.toggle(db, service.lookup(db, BlogPost, post_id, user), user, BlogPostBookmark)


@router.get("/{post_id}/comments")
def list_comments(post_id: int, db: WebDB, viewer: Viewer, x_post_unlock_token: str | None = Header(default=None)):
    # Hold a shared row lock on the post across authorization and comment retrieval so a concurrent
    # privatization or password change cannot commit private comments into an already-authorized read.
    post = service.lookup(db, BlogPost, post_id, viewer, lock="share")
    if not service.is_post_unlocked(post, viewer, x_post_unlock_token):
        return dict(items=[], total=0, locked=True)
    rows = db.scalars(select(BlogComment).where(BlogComment.post_id == post.id).order_by(BlogComment.id)).all()
    people = service.authors(db, {row.author_id for row in rows})
    return dict(items=[comment_out(row, people, post, viewer) for row in rows], total=len(rows), locked=False)


@router.post("/{post_id}/comments", status_code=201)
def create_comment(post_id: int, payload: schema.CommentCreate, db: WebDB, user: Member,
                   x_post_unlock_token: str | None = Header(default=None)):
    post = service.lookup(db, BlogPost, post_id, user)
    site_settings = service.get_or_create_site_settings(db)
    if not site_settings.comments_enabled or not post.comments_enabled:
        raise HTTPException(403, "当前文章或全站已关闭评论")
    if not service.is_post_unlocked(post, user, x_post_unlock_token):
        raise HTTPException(403, "请先输入文章密码解锁后再评论")
    parent = None
    if payload.parent_id:
        parent = db.get(BlogComment, payload.parent_id)
        if not parent or parent.post_id != post.id:
            raise HTTPException(422, "Invalid parent comment")
    row = BlogComment(post_id=post.id, author_id=user.id, **payload.model_dump())
    db.add(row)
    db.flush()
    excerpt = row.content[:120]
    if post.author_id != user.id:
        db.add(BlogNotification(
            recipient_id=post.author_id, actor_id=user.id, kind="comment",
            post_id=post.id, comment_id=row.id, excerpt=excerpt,
        ))
    if parent and parent.author_id != user.id and parent.author_id != post.author_id:
        db.add(BlogNotification(
            recipient_id=parent.author_id, actor_id=user.id, kind="reply",
            post_id=post.id, comment_id=row.id, excerpt=excerpt,
        ))
    recount_comments(db, post)
    return comment_out(row, service.authors(db, [user.id]), post, user)

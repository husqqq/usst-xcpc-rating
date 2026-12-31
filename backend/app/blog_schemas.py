"""Request validation for Blog Garden."""
from datetime import datetime, timezone
import re
from typing import Annotated, Literal

from app.security import BLOG_PAT_SCOPES

from pydantic import AwareDatetime, AfterValidator, BaseModel, ConfigDict, Field, HttpUrl, StringConstraints, field_validator, model_validator

Visibility = Literal["public", "team", "private", "draft"]
MomentVisibility = Literal["public", "team", "private"]
BroadcastLevel = Literal["info", "tip", "warning"]
FestivalMode = Literal["none", "christmas", "spring", "sakura-fest"]
Reserved = set(
    "me api-tokens overview random activity new mine u images authors comments moments profile archives categories tags "
    "about music bangumi settings studio login site-config rss.xml sitemap.xml notifications analytics admin".split()
)
Tag = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=64)]
PostTag = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=32)]
Title = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=256)]


_CROP_NUM = r"(?:0(?:\.\d{1,4})?|1(?:\.0{1,4})?)"
_CROP_FRAGMENT_RE = re.compile(rf"^#crop=({_CROP_NUM}),({_CROP_NUM}),({_CROP_NUM}),({_CROP_NUM})$")


def _split_crop_fragment(value: str) -> tuple[str, str]:
    idx = value.rfind("#crop=")
    if idx < 0:
        return value, ""
    base, frag = value[:idx], value[idx:]
    match = _CROP_FRAGMENT_RE.fullmatch(frag)
    if not match:
        raise ValueError("Invalid crop coordinates")
    x, y, w, h = (float(part) for part in match.groups())
    if not (0.0 <= x < 1.0 and 0.0 <= y < 1.0 and 0.05 <= w <= 1.0 and 0.05 <= h <= 1.0):
        raise ValueError("Crop coordinates out of range")
    if x + w > 1.0005 or y + h > 1.0005:
        raise ValueError("Crop region exceeds image bounds")
    return base, frag


def url(value: str) -> str:
    if re.fullmatch(r"/api/blogs/images/[a-zA-Z0-9_-]{1,36}", value):
        return value
    if not re.fullmatch(r"https?://[^\s\\\x00-\x1f]+", value, re.I):
        raise ValueError("Invalid HTTP(S) URL")
    HttpUrl(value)
    return value


def cover(value: str) -> str:
    base, frag = _split_crop_fragment(value)
    validated_base = base if re.fullmatch(r"preset:[a-zA-Z0-9_-]+", base) else url(base)
    return validated_base + frag


Url = Annotated[str, Field(max_length=512), AfterValidator(url)]
Cover = Annotated[str, Field(max_length=512), AfterValidator(cover)]


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid")


class ApiTokenCreate(Input):
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=64)]
    scopes: list[str] = Field(default_factory=lambda: list(BLOG_PAT_SCOPES), min_length=1, max_length=3)
    expires_at: AwareDatetime | None = None

    @field_validator("scopes")
    @classmethod
    def validate_scopes(cls, scopes):
        if len(set(scopes)) != len(scopes) or not set(scopes).issubset(BLOG_PAT_SCOPES):
            raise ValueError("Invalid or duplicate scopes")
        return scopes

    @field_validator("expires_at")
    @classmethod
    def validate_expiry(cls, value):
        if value is not None and value <= datetime.now(timezone.utc):
            raise ValueError("Expiration must be in the future")
        return value


class ApiTokenItem(BaseModel):
    id: int
    name: str
    token_prefix: str
    scopes: list[str]
    created_at: datetime
    expires_at: datetime | None
    last_used_at: datetime | None
    revoked_at: datetime | None
    status: Literal["active", "expired", "revoked", "invalidated"]
    can_reveal: bool = False


class ApiTokenCreated(BaseModel):
    token: str
    item: ApiTokenItem


class ApiTokenRevealInput(Input):
    password: str = Field(min_length=1, max_length=128)


class ApiTokenRevealed(BaseModel):
    id: int
    token: str


class ApiTokenList(BaseModel):
    items: list[ApiTokenItem]


def _expand_hex_color(value: str | None) -> str | None:
    if value is None:
        return None
    return "#" + "".join(c * 2 for c in value[1:]) if len(value) == 4 else value


class VisibleModules(Input):
    moments: bool = True
    music: bool = True
    bangumi: bool = True
    about: bool = True
    archives: bool = True
    social: bool = True
    stats: bool = True


class PlazaStyle(Input):
    enabled: bool = False
    hero_cover_url: Cover | None = None
    bg_mode: Literal["default", "wallpaper", "dots", "sakura-mesh"] = "default"
    bg_image_url: Cover | None = None
    bg_blur: int = Field(6, ge=0, le=24)
    bg_opacity: float = Field(0.16, ge=0, le=1)
    accent_color: str | None = Field(None, pattern=r"^#(?:[a-fA-F0-9]{3}|[a-fA-F0-9]{6})$")

    @field_validator("accent_color")
    @classmethod
    def expand_accent(cls, value):
        return _expand_hex_color(value)


class Theme(Input):
    bg_mode: Literal["default", "wallpaper", "dots", "sakura-mesh"] = "default"
    bg_image_url: Cover | None = None
    bg_blur: int = Field(0, ge=0, le=24)
    bg_opacity: float = Field(1, ge=0, le=1)
    accent_color: str = Field("#ff91af", pattern=r"^#(?:[a-fA-F0-9]{3}|[a-fA-F0-9]{6})$")
    default_mode: Literal["light", "dark"] = "light"
    click_effect: Literal["sakura", "sparkle", "ripple", "hearts", "off"] = "sakura"
    petals_enabled: bool = True
    wave_enabled: bool = True
    ambient_effect: Literal["sakura", "snow", "firefly", "off"] = Field(
        default_factory=lambda data: "sakura" if data["petals_enabled"] else "off"
    )
    font_family: Literal["rounded", "sans", "serif", "kaiti", "mono", "custom"] = "rounded"
    custom_font: str | None = Field(None, max_length=80)
    font_scale: Literal["compact", "standard", "large", "xlarge"] = "standard"
    announcement: str | None = Field(None, max_length=240)
    visible_modules: VisibleModules = Field(default_factory=VisibleModules)
    plaza_style: PlazaStyle = Field(default_factory=PlazaStyle)

    @field_validator("plaza_style", mode="before")
    @classmethod
    def reject_null_plaza_style(cls, value):
        if value is None:
            raise ValueError("plaza_style cannot be null")
        return value

    @field_validator("accent_color")
    @classmethod
    def expand_color(cls, value):
        return _expand_hex_color(value)

    @field_validator("custom_font", mode="before")
    @classmethod
    def clean_font(cls, value):
        if value is None or not isinstance(value, str):
            return value
        cleaned = re.sub(r"[^\w -]", "", re.sub(r"\s+", " ", value)).strip()[:80].strip()
        return cleaned or None


class Media(Input):
    id: Annotated[str | int, AfterValidator(str)]
    title: Title
    cover_url: Cover | None = None


MediaText = Annotated[str | None, AfterValidator(lambda value: (value or "").strip())]


class Track(Media):
    artist: MediaText = ""
    audio_url: Url | None = None
    note: MediaText = Field(default="", max_length=200)
    lyrics: MediaText = Field(default="", max_length=15000)


class Bangumi(Media):
    status: Literal["watching", "watched", "wish"] = "watching"
    score: int = Field(0, ge=0, le=10)
    progress: MediaText = ""
    comment: MediaText = ""
    tags: list[Tag] = []
    bangumi_url: Url | None = None


SocialKey = Literal["github", "bilibili", "netease", "codeforces", "atcoder", "email", "website"]


def normalize_utc(value: datetime) -> datetime:
    return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value.astimezone(timezone.utc)


ExpectedUpdatedAt = Annotated[datetime, AfterValidator(normalize_utc)] | None


class ProfilePatch(Input):
    expected_updated_at: ExpectedUpdatedAt = None
    expect_uninitialized: bool = False
    nickname: str | None = Field(None, max_length=64)
    site_title: str | None = Field(None, max_length=128)
    site_subtitle: str | None = Field(None, max_length=256)
    bio: str = Field("", max_length=300)
    about_md: str = ""
    hero_cover_url: Cover | None = None
    social_links: dict[SocialKey, str | None] = {}
    theme_config: Theme = Field(default_factory=Theme)
    playlist: list[Track] = Field(default_factory=list, max_length=50)
    bangumi: list[Bangumi] = Field(default_factory=list, max_length=100)

    @model_validator(mode="after")
    def validate_preconditions(self):
        if self.expect_uninitialized and self.expected_updated_at is not None:
            raise ValueError("expected_updated_at and expect_uninitialized are mutually exclusive")
        return self

    @field_validator("social_links")
    @classmethod
    def validate_links(cls, links):
        links = {key: value.strip() for key, value in links.items() if value and value.strip()}
        for key, value in links.items():
            if key == "email":
                if not re.fullmatch(r"(?:mailto:)?[\w.+%-]+@[\w.-]+\.[a-zA-Z]+", value):
                    raise ValueError("Invalid email")
            else:
                url(value)
        return links


class Tagged(Input):
    @field_validator("tags", check_fields=False)
    @classmethod
    def unique_tags(cls, tags):
        return list(dict.fromkeys(tags))


class MomentCreate(Tagged):
    content: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=2000)]
    images: list[Url] = Field(default_factory=list, max_length=9)
    tags: list[Tag] = Field(default_factory=list, max_length=6)
    mood: str | None = Field(None, max_length=32)
    visibility: MomentVisibility = "public"


class PostPatch(Tagged):
    expected_updated_at: ExpectedUpdatedAt = None
    slug: str | None = Field(None, pattern=r"^[\w-]+$", max_length=160)
    title: Title | None = None
    summary: str | None = Field(default="", max_length=600)
    content_md: str = ""
    cover_url: Cover | None = None
    category: Tag = "算法笔记"
    series_name: str | None = Field(None, max_length=128)
    tags: list[Tag] = Field(default_factory=list)
    visibility: Visibility = "public"
    author_pinned: bool = False
    show_in_plaza: bool = True
    comments_enabled: bool = True
    password: str | None = Field(None, min_length=1, max_length=64)
    clear_password: bool = False
    related_contest_slug: str | None = Field(None, max_length=128)
    related_problem_url: Url | None = None

    @field_validator("summary", mode="before")
    @classmethod
    def normalize_summary(cls, value):
        return "" if value is None else value

    @field_validator("slug")
    @classmethod
    def valid_slug(cls, value):
        if value and (value.lower() in Reserved or value.isdecimal()):
            raise ValueError("Reserved or numeric slug")
        return value

    @field_validator("title")
    @classmethod
    def valid_title(cls, value):
        if value is None:
            raise ValueError("Title required")
        return value


class PostCreate(PostPatch):
    title: Title
    content_md: str = Field("", max_length=200_000)
    tags: list[PostTag] = Field(default_factory=list, max_length=10)


class Moderate(Input):
    expected_updated_at: ExpectedUpdatedAt = None
    is_pinned: bool | None = None
    is_featured: bool | None = None
    plaza_hidden: bool | None = None

    @field_validator("is_pinned", "is_featured", "plaza_hidden")
    @classmethod
    def not_null(cls, value):
        if value is None:
            raise ValueError("Field cannot be null")
        return value


class CommentCreate(Input):
    content: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=10000)]
    parent_id: int | None = Field(None, gt=0, le=2**63 - 1)


class SiteSettingsPatch(Input):
    expected_updated_at: ExpectedUpdatedAt = None
    site_title: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=128)] | None = None
    site_subtitle: Annotated[str, StringConstraints(strip_whitespace=True, max_length=256)] | None = None
    hero_cover_url: Cover | None = None
    footer_copyright: Annotated[str, StringConstraints(strip_whitespace=True, max_length=160)] | None = None
    footer_note: Annotated[str, StringConstraints(strip_whitespace=True, max_length=256)] | None = None
    broadcast_enabled: bool | None = None
    broadcast_title: Annotated[str, StringConstraints(strip_whitespace=True, max_length=128)] | None = None
    broadcast_content: Annotated[str, StringConstraints(strip_whitespace=True, max_length=1000)] | None = None
    broadcast_level: BroadcastLevel | None = None
    broadcast_version: int | None = Field(None, ge=1, le=2**31 - 1)
    broadcast_expires_at: datetime | None = None
    comments_enabled: bool | None = None
    festival_mode: FestivalMode | None = None
    analytics_enabled: bool | None = None

    @field_validator(
        "site_title", "site_subtitle", "footer_copyright", "footer_note",
        "broadcast_enabled", "broadcast_title", "broadcast_content", "broadcast_level",
        "broadcast_version", "comments_enabled", "festival_mode", "analytics_enabled",
    )
    @classmethod
    def not_null(cls, value):
        if value is None:
            raise ValueError("Field cannot be null")
        return value

    @field_validator("broadcast_expires_at")
    @classmethod
    def ensure_utc(cls, value: datetime | None):
        if value is not None and value.tzinfo is None:
            return value.replace(tzinfo=timezone.utc)
        return value


class CategoryCreate(Input):
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=64)]
    slug: str = Field(pattern=r"^[a-zA-Z0-9_-]{1,64}$")
    description: Annotated[str, StringConstraints(strip_whitespace=True, max_length=256)] = ""
    color: str = Field("#e9546b", pattern=r"^#(?:[a-fA-F0-9]{3}|[a-fA-F0-9]{6})$")
    sort_order: int = Field(0, ge=-10000, le=100000)
    is_enabled: bool = True

    @field_validator("color")
    @classmethod
    def expand_color(cls, value):
        return _expand_hex_color(value)


class CategoryPatch(Input):
    expected_updated_at: ExpectedUpdatedAt = None
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=64)] | None = None
    slug: str | None = Field(None, pattern=r"^[a-zA-Z0-9_-]{1,64}$")
    description: Annotated[str, StringConstraints(strip_whitespace=True, max_length=256)] | None = None
    color: str | None = Field(None, pattern=r"^#(?:[a-fA-F0-9]{3}|[a-fA-F0-9]{6})$")
    sort_order: int | None = Field(None, ge=-10000, le=100000)
    is_enabled: bool | None = None

    @field_validator("name", "slug", "description", "color", "sort_order", "is_enabled")
    @classmethod
    def not_null(cls, value):
        if value is None:
            raise ValueError("Field cannot be null")
        return value

    @field_validator("color")
    @classmethod
    def expand_color(cls, value):
        return _expand_hex_color(value)


class PostUnlockInput(Input):
    password: str = Field(min_length=1, max_length=64)


class AnalyticsHitInput(Input):
    path: str = Field(min_length=1, max_length=128)

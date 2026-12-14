"""Integration tests for user avatar upload/serve/delete and inactive member honor masking."""

from __future__ import annotations

import io
import struct
import zlib

from fastapi.testclient import TestClient


def _make_tiny_png() -> bytes:
    """Build a valid 1x1 PNG without needing Pillow."""
    def chunk(tag: bytes, data: bytes) -> bytes:
        crc = zlib.crc32(tag + data) & 0xFFFFFFFF
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", crc)

    ihdr = struct.pack(">IIBBBBB", 1, 1, 8, 2, 0, 0, 0)
    idat = zlib.compress(b"\x00\xff\x00\x00")
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", idat) + chunk(b"IEND", b"")


def _login(client: TestClient, username: str, password: str) -> dict[str, str]:
    r = client.post("/api/auth/login", json={"username": username, "password": password})
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


def test_avatar_lifecycle_and_inactive_honor_masking(client: TestClient) -> None:
    admin_hdrs = _login(client, "admin", "test-admin-secret")
    cr = client.post(
        "/api/admin/users",
        headers=admin_hdrs,
        json={"student_id": "2026010011", "display_name": "测试队员", "grade": "2026级"},
    )
    assert cr.status_code == 201, cr.text
    uid = cr.json()["user"]["id"]
    pwd = cr.json()["initial_password"]
    assert cr.json()["user"]["avatar_url"] is None
    member_hdrs = _login(client, "2026010011", pwd)

    # Reject non-image SVG upload
    svg = b'<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'
    bad = client.post(
        "/api/profile/avatar",
        headers=member_hdrs,
        files={"file": ("evil.svg", io.BytesIO(svg), "image/svg+xml")},
    )
    assert bad.status_code == 400

    # Reject > 1 MiB payload
    huge = _make_tiny_png() + (b"\x00" * (1024 * 1024 + 10))
    too_big = client.post(
        "/api/profile/avatar",
        headers=member_hdrs,
        files={"file": ("huge.png", io.BytesIO(huge), "image/png")},
    )
    assert too_big.status_code == 413

    # Upload valid PNG as member
    png = _make_tiny_png()
    up = client.post(
        "/api/profile/avatar",
        headers=member_hdrs,
        files={"file": ("me.png", io.BytesIO(png), "image/png")},
    )
    assert up.status_code == 200, up.text
    avatar_url = up.json()["avatar_url"]
    assert avatar_url == f"/api/avatars/{uid}?v=1"

    # Public fetch + ETag 304
    img_resp = client.get(avatar_url)
    assert img_resp.status_code == 200
    assert img_resp.content == png
    assert img_resp.headers["content-type"] == "image/png"
    assert img_resp.headers["x-content-type-options"] == "nosniff"
    etag = img_resp.headers["etag"]
    not_mod = client.get(avatar_url, headers={"If-None-Match": etag})
    assert not_mod.status_code == 304

    # Visible on leaderboard & profile
    lb = client.get("/api/leaderboard").json()
    assert lb["rows"][0]["avatar_url"] == avatar_url
    prof = client.get("/api/users/2026010011").json()
    assert prof["user"]["avatar_url"] == avatar_url

    # Add an honor, then deactivate member -> honors API exposes is_active=False, avatar_url, current_rating=None
    ha = client.post(
        "/api/admin/honors/awards",
        headers=admin_hdrs,
        json={
            "category": "lanqiao",
            "subtype": "national",
            "title": "测试蓝桥杯",
            "contest_month": "2026-06",
            "award_level": "nat1",
            "member_student_ids": ["2026010011"],
            "division": "C/C++ A组",
        },
    )
    assert ha.status_code == 201, ha.text
    assert client.patch("/api/admin/users/2026010011", headers=admin_hdrs, json={"is_active": False}).status_code == 200

    honors = client.get("/api/honors").json()
    member_ref = honors["contests"][0]["awards"][0]["members"][0]
    assert member_ref["is_active"] is False
    assert member_ref["current_rating"] is None
    assert member_ref["avatar_url"] == avatar_url

    # Admin replaces avatar -> version increments to 2
    up2 = client.post(
        "/api/admin/users/2026010011/avatar",
        headers=admin_hdrs,
        files={"file": ("coach.png", io.BytesIO(png), "image/png")},
    )
    assert up2.status_code == 200
    assert up2.json()["avatar_url"] == f"/api/avatars/{uid}?v=2"

    # Member deletes own avatar -> 404 on fetch
    rm = client.delete("/api/profile/avatar", headers=member_hdrs)
    assert rm.status_code == 200
    assert rm.json()["avatar_url"] is None
    assert client.get(f"/api/avatars/{uid}").status_code == 404

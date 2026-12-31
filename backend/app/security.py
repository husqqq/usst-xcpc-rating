"""Password hashing (stdlib scrypt) and JWT token helpers."""

from __future__ import annotations

import base64
import hashlib
import hmac
import secrets
from datetime import datetime, timedelta, timezone
from typing import Any

import jwt

from app.config import get_settings

SCRYPT_N = 16384
SCRYPT_R = 8
SCRYPT_P = 1
SCRYPT_DKLEN = 32


PAT_PREFIX = "usst_pat_"
BLOG_PAT_SCOPES = ("blog:read", "blog:write", "media:write")


def generate_pat() -> str:
    return PAT_PREFIX + secrets.token_urlsafe(32)


def hash_pat(raw: str) -> str:
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def verify_pat_hash(raw: str, stored_hash: str) -> bool:
    return hmac.compare_digest(hash_pat(raw), stored_hash)


def _pat_aead_keys() -> tuple[bytes, bytes]:
    secret = get_settings().jwt_secret_key.encode("utf-8")
    enc_key = hmac.new(secret, b"usst-blog-pat-enc-v1", hashlib.sha256).digest()
    mac_key = hmac.new(secret, b"usst-blog-pat-mac-v1", hashlib.sha256).digest()
    return enc_key, mac_key


def _pat_keystream(enc_key: bytes, nonce: bytes, length: int) -> bytes:
    blocks: list[bytes] = []
    counter = 0
    while sum(len(b) for b in blocks) < length:
        blocks.append(hmac.new(enc_key, nonce + counter.to_bytes(4, "big"), hashlib.sha256).digest())
        counter += 1
    return b"".join(blocks)[:length]


def encrypt_pat_for_reveal(raw: str, user_id: int) -> str:
    enc_key, mac_key = _pat_aead_keys()
    nonce = secrets.token_bytes(16)
    plaintext = raw.encode("utf-8")
    stream = _pat_keystream(enc_key, nonce, len(plaintext))
    ciphertext = bytes(a ^ b for a, b in zip(plaintext, stream))
    aad = f"user:{user_id}".encode("ascii")
    tag = hmac.new(mac_key, b"v1|" + aad + b"|" + nonce + ciphertext, hashlib.sha256).digest()
    enc = lambda data: base64.urlsafe_b64encode(data).decode("ascii")
    return f"v1${enc(nonce)}${enc(ciphertext)}${enc(tag)}"


def decrypt_pat_for_reveal(stored: str, user_id: int) -> str | None:
    try:
        version, nonce_b64, ct_b64, tag_b64 = stored.split("$")
        if version != "v1":
            return None
        nonce = base64.urlsafe_b64decode(nonce_b64)
        ciphertext = base64.urlsafe_b64decode(ct_b64)
        tag = base64.urlsafe_b64decode(tag_b64)
        if len(nonce) != 16 or len(tag) != 32:
            return None
        enc_key, mac_key = _pat_aead_keys()
        aad = f"user:{user_id}".encode("ascii")
        expected_tag = hmac.new(mac_key, b"v1|" + aad + b"|" + nonce + ciphertext, hashlib.sha256).digest()
        if not hmac.compare_digest(expected_tag, tag):
            return None
        stream = _pat_keystream(enc_key, nonce, len(ciphertext))
        plaintext = bytes(a ^ b for a, b in zip(ciphertext, stream))
        return plaintext.decode("utf-8")
    except Exception:
        return None


def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    dk = hashlib.scrypt(
        password.encode("utf-8"),
        salt=salt,
        n=SCRYPT_N,
        r=SCRYPT_R,
        p=SCRYPT_P,
        dklen=SCRYPT_DKLEN,
    )
    salt_b64 = base64.b64encode(salt).decode("ascii")
    dk_b64 = base64.b64encode(dk).decode("ascii")
    return f"scrypt${SCRYPT_N}${SCRYPT_R}${SCRYPT_P}${salt_b64}${dk_b64}"


def verify_password(password: str, stored_hash: str) -> bool:
    try:
        scheme, n_s, r_s, p_s, salt_b64, dk_b64 = stored_hash.split("$")
        if scheme != "scrypt":
            return False
        salt = base64.b64decode(salt_b64)
        expected = base64.b64decode(dk_b64)
        actual = hashlib.scrypt(
            password.encode("utf-8"),
            salt=salt,
            n=int(n_s),
            r=int(r_s),
            p=int(p_s),
            dklen=len(expected),
        )
        return hmac.compare_digest(actual, expected)
    except Exception:
        return False


def generate_initial_password(length: int = 10) -> str:
    alphabet = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789"
    return "".join(secrets.choice(alphabet) for _ in range(length))


def create_access_token(
    user_id: int, username: str, role: str, student_id: str | None = None,
    display_name: str | None = None, token_version: int = 0,
) -> str:
    settings = get_settings()
    now = datetime.now(timezone.utc)
    payload: dict[str, Any] = {
        "sub": str(user_id),
        "username": username,
        "role": role,
        "tv": token_version,
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(hours=settings.jwt_expire_hours)).timestamp()),
    }
    if student_id is not None:
        payload["student_id"] = student_id
    if display_name is not None:
        payload["display_name"] = display_name
    return jwt.encode(payload, settings.jwt_secret_key, algorithm=settings.jwt_algorithm)


def decode_access_token(token: str) -> dict[str, Any]:
    settings = get_settings()
    return jwt.decode(token, settings.jwt_secret_key, algorithms=[settings.jwt_algorithm])

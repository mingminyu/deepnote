"""PBKDF2 password hashing, HMAC session tokens, and the encrypted password vault."""

import base64
import hashlib
import hmac
import json
import os
import time

from cryptography.fernet import Fernet, InvalidToken

SECRET = os.getenv("DEEPNOTE_SECRET", "deepnote-local-dev-secret-change-me")
PBKDF2_ROUNDS = 210_000
TOKEN_TTL_SECONDS = 60 * 60 * 24

_HASH_PREFIX = "pbkdf2_sha256"


def _b64e(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode("ascii")


def _b64d(value: str) -> bytes:
    return base64.urlsafe_b64decode(value + "=" * (-len(value) % 4))


def hash_password(password: str) -> str:
    salt = os.urandom(16)
    digest = hashlib.pbkdf2_hmac(
        "sha256", password.encode("utf-8"), salt, PBKDF2_ROUNDS
    )
    return f"{_HASH_PREFIX}${PBKDF2_ROUNDS}${_b64e(salt)}${_b64e(digest)}"


def verify_password(password: str, stored: str) -> bool:
    try:
        prefix, rounds, salt, digest = stored.split("$")
        if prefix != _HASH_PREFIX:
            return False
        candidate = hashlib.pbkdf2_hmac(
            "sha256", password.encode("utf-8"), _b64d(salt), int(rounds)
        )
        return hmac.compare_digest(candidate, _b64d(digest))
    except (ValueError, TypeError):
        return False


def _vault() -> Fernet:
    # Key derived from the same server secret, so no extra key file to manage.
    key = base64.urlsafe_b64encode(
        hashlib.sha256((SECRET + "|password-vault").encode("utf-8")).digest()
    )
    return Fernet(key)


def encrypt_password(password: str) -> str:
    return _vault().encrypt(password.encode("utf-8")).decode("ascii")


def decrypt_password(ciphertext: str) -> str | None:
    try:
        return _vault().decrypt(ciphertext.encode("ascii")).decode("utf-8")
    except (InvalidToken, ValueError, TypeError):
        return None


def create_token(user_id: int) -> str:
    now = int(time.time())
    payload = _b64e(
        json.dumps(
            {"uid": user_id, "iat": now, "exp": now + TOKEN_TTL_SECONDS},
            separators=(",", ":"),
        ).encode("utf-8")
    )
    signature = _b64e(hmac.new(SECRET.encode("utf-8"), payload.encode("ascii"), hashlib.sha256).digest())
    return f"{payload}.{signature}"


def decode_token(token: str) -> int | None:
    try:
        payload, signature = token.split(".", 1)
        expected = _b64e(
            hmac.new(SECRET.encode("utf-8"), payload.encode("ascii"), hashlib.sha256).digest()
        )
        if not hmac.compare_digest(signature, expected):
            return None
        data = json.loads(_b64d(payload))
        if int(data["exp"]) < int(time.time()):
            return None
        return int(data["uid"])
    except (ValueError, KeyError, TypeError, json.JSONDecodeError):
        return None

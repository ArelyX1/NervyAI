"""JWT and request-principal primitives."""
from __future__ import annotations

import hashlib
import uuid
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Any

import jwt

from config import settings


@dataclass(frozen=True)
class Principal:
    user_id: str
    username: str
    kind: str
    is_superuser: bool
    jti: str
    expires_at: int

    @property
    def is_authenticated(self) -> bool:
        return bool(self.user_id)


@dataclass(frozen=True)
class TokenPair:
    access_token: str
    refresh_token: str
    access_expires_at: datetime
    refresh_expires_at: datetime
    access_jti: str
    refresh_jti: str


class JwtService:
    def __init__(self) -> None:
        self._secret = settings.jwt_secret_key
        self._algorithm = settings.jwt_algorithm
        self._issuer = settings.jwt_issuer
        self._audience = settings.jwt_audience

    def _encode(self, payload: dict[str, Any]) -> str:
        return jwt.encode(payload, self._secret, algorithm=self._algorithm)

    def create_token_pair(
        self,
        user_id: str,
        username: str,
        kind: str,
        is_superuser: bool = False,
    ) -> TokenPair:
        now = datetime.now(timezone.utc)
        access_exp = now + timedelta(minutes=settings.access_token_minutes)
        refresh_exp = now + timedelta(days=settings.refresh_token_days)
        access_jti = uuid.uuid4().hex
        refresh_jti = uuid.uuid4().hex

        base = {
            "sub": user_id,
            "username": username,
            "kind": kind,
            "sup": is_superuser,
            "iss": self._issuer,
            "aud": self._audience,
            "iat": now,
        }
        access_token = self._encode(
            {**base, "type": "access", "jti": access_jti, "exp": access_exp}
        )
        refresh_token = self._encode(
            {**base, "type": "refresh", "jti": refresh_jti, "exp": refresh_exp}
        )
        return TokenPair(
            access_token=access_token,
            refresh_token=refresh_token,
            access_expires_at=access_exp,
            refresh_expires_at=refresh_exp,
            access_jti=access_jti,
            refresh_jti=refresh_jti,
        )

    def decode(self, token: str, expected_type: str | None = None) -> dict[str, Any] | None:
        try:
            payload = jwt.decode(
                token,
                self._secret,
                algorithms=[self._algorithm],
                audience=self._audience,
                issuer=self._issuer,
                options={"require": ["exp", "iat", "sub", "jti", "type"]},
            )
        except jwt.InvalidTokenError:
            return None
        if expected_type and payload.get("type") != expected_type:
            return None
        return payload

    def principal_from_token(self, token: str) -> Principal | None:
        payload = self.decode(token, expected_type="access")
        if not payload:
            return None
        return Principal(
            user_id=str(payload["sub"]),
            username=str(payload.get("username", "")),
            kind=str(payload.get("kind", "user")),
            is_superuser=bool(payload.get("sup", False)),
            jti=str(payload["jti"]),
            expires_at=int(payload["exp"]),
        )


def token_fingerprint(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()

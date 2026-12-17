"""Authentication, registration and session lifecycle."""
from __future__ import annotations

import asyncio
import json
import re
import time
from dataclasses import dataclass, field
from datetime import date

import jwt
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from cache import ValkeyCache
from config import settings
from crypto import build_registration, verify_password
from security import JwtService, Principal, TokenPair

jwt_service = JwtService()
_google_jwks_client = None
GOOGLE_CERTS_URL = "https://www.googleapis.com/oauth2/v3/certs"


@dataclass
class AuthUser:
    id: str
    username: str
    email: str
    kind: str
    display_name: str
    wallet_address: str
    is_active: bool
    roles: list[str] = field(default_factory=list)
    permissions: list[str] = field(default_factory=list)


@dataclass
class AuthResult:
    success: bool
    message: str | None = None
    user: AuthUser | None = None
    tokens: TokenPair | None = None


@dataclass
class ProfileData:
    user_id: str
    username: str
    email: str
    kind: str
    wallet_address: str
    avatar_url: str | None
    email_verified: bool
    person_id: str
    given_name: str
    middle_name: str | None
    family_name: str
    second_family_name: str | None
    display_name: str
    birth_date: date | None
    identification_type_id: int | None
    identification_number: str | None
    birth_place_gadm_id: int | None
    residence_place_gadm_id: int | None


def validate_password(password: str) -> list[str]:
    errors = []
    if len(password) < 12:
        errors.append("password must have at least 12 characters")
    if not re.search(r"[a-z]", password):
        errors.append("password must contain a lowercase letter")
    if not re.search(r"[A-Z]", password):
        errors.append("password must contain an uppercase letter")
    if not re.search(r"[0-9]", password):
        errors.append("password must contain a digit")
    if not re.search(r"[^A-Za-z0-9]", password):
        errors.append("password must contain a symbol")
    return errors


async def _audit(
    session: AsyncSession,
    event_type: str,
    actor_user_id: str | None,
    target_type: str | None = None,
    target_id: str | None = None,
    ip_address: str | None = None,
    user_agent: str | None = None,
    metadata: dict | None = None,
) -> None:
    await session.execute(
        text(
            """
            SELECT audit.record(
                :event_type, :actor_user_id,
                (SELECT id FROM access.app WHERE code = 'nervyai'),
                'info', :target_type, :target_id, :ip_address, :user_agent, NULL,
                CAST(:metadata AS jsonb)
            )
            """
        ),
        {
            "event_type": event_type,
            "actor_user_id": actor_user_id,
            "target_type": target_type,
            "target_id": target_id,
            "ip_address": ip_address,
            "user_agent": user_agent,
            "metadata": json.dumps(metadata or {}),
        },
    )


async def _load_auth_user(session: AsyncSession, user_id: str) -> AuthUser | None:
    row = (
        await session.execute(
            text(
                """
                SELECT u.id::text, u.username, u.email, u.kind, p.display_name,
                       u.wallet_address, u.is_active
                FROM identity.user_account u
                JOIN identity.person p ON p.id = u.person_id
                WHERE u.id = :user_id
                """
            ),
            {"user_id": user_id},
        )
    ).mappings().first()
    if not row:
        return None

    roles = [
        item[0]
        for item in (
            await session.execute(
                text(
                    """
                    SELECT DISTINCT r.code
                    FROM access.user_role ur
                    JOIN access.role r ON r.id = ur.role_id AND r.is_active
                    WHERE ur.user_id = :user_id
                      AND ur.revoked_at IS NULL
                      AND (ur.expires_at IS NULL OR ur.expires_at > now())
                    ORDER BY r.code
                    """
                ),
                {"user_id": user_id},
            )
        ).all()
    ]
    permissions = [
        item[0]
        for item in (
            await session.execute(
                text(
                    """
                    SELECT DISTINCT permission_code
                    FROM api.user_permission_grant
                    WHERE user_id = :user_id
                      AND (effect IS NULL OR effect = 'allow')
                    ORDER BY permission_code
                    """
                ),
                {"user_id": user_id},
            )
        ).all()
    ]
    return AuthUser(
        id=row["id"],
        username=row["username"],
        email=row["email"],
        kind=row["kind"],
        display_name=row["display_name"],
        wallet_address=row["wallet_address"],
        is_active=row["is_active"],
        roles=roles,
        permissions=permissions,
    )


async def resolve_principal(session: AsyncSession, token: str, cache: ValkeyCache) -> Principal | None:
    payload = jwt_service.decode(token, expected_type="access")
    if not payload:
        return None
    if await cache.exists(f"blacklist:access:{payload['jti']}"):
        return None

    row = (
        await session.execute(
            text(
                """
                SELECT u.id::text, u.username, u.kind, u.is_active,
                       EXISTS (
                           SELECT 1
                           FROM access.user_role ur
                           JOIN access.role r ON r.id = ur.role_id
                           WHERE ur.user_id = u.id
                             AND r.is_superuser
                             AND r.is_active
                             AND ur.revoked_at IS NULL
                             AND (ur.expires_at IS NULL OR ur.expires_at > now())
                       ) AS has_superuser_role
                FROM identity.user_account u
                WHERE u.id = :user_id
                """
            ),
            {"user_id": payload["sub"]},
        )
    ).mappings().first()
    if not row or not row["is_active"]:
        return None
    return Principal(
        user_id=row["id"],
        username=row["username"],
        kind=row["kind"],
        is_superuser=row["kind"] == "papu" or row["has_superuser_role"],
        jti=payload["jti"],
        expires_at=int(payload["exp"]),
    )


async def _store_refresh(cache: ValkeyCache, tokens: TokenPair, user_id: str) -> None:
    await cache.set(
        f"refresh:{tokens.refresh_jti}",
        user_id,
        settings.refresh_token_days * 86400,
    )


async def register(
    session: AsyncSession,
    cache: ValkeyCache,
    *,
    username: str,
    email: str,
    password: str,
    given_name: str,
    family_name: str,
    middle_name: str | None = None,
    second_family_name: str | None = None,
    ip_address: str | None = None,
    user_agent: str | None = None,
) -> AuthResult:
    username = username.strip().lower()
    email = email.strip().lower()
    if not re.fullmatch(r"[a-z0-9._-]{3,32}", username):
        return AuthResult(False, "invalid username")
    if not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", email):
        return AuthResult(False, "invalid email")
    password_errors = validate_password(password)
    if password_errors:
        return AuthResult(False, "; ".join(password_errors))

    duplicate = (
        await session.execute(
            text(
                "SELECT 1 FROM identity.user_account WHERE username = :u OR email = :e"
            ),
            {"u": username, "e": email},
        )
    ).first()
    if duplicate:
        return AuthResult(False, "username or email already exists")

    secrets = await asyncio.to_thread(build_registration, password)

    result = (
        await session.execute(
            text(
                """
                WITH new_person AS (
                    INSERT INTO identity.person
                        (given_name, middle_name, family_name, second_family_name)
                    VALUES (:given_name, :middle_name, :family_name, :second_family_name)
                    RETURNING id
                )
                INSERT INTO identity.user_account
                    (person_id, username, email, kind, wallet_address,
                     wallet_phrase_enc, wallet_seed_enc, wallet_pair_enc,
                     password_enc, password_salt)
                SELECT id, :username, :email, 'user', :wallet_address,
                       :wallet_phrase_enc, :wallet_seed_enc, :wallet_pair_enc,
                       :password_enc, :password_salt
                FROM new_person
                RETURNING id::text, username, email, kind
                """
            ),
            {
                "given_name": given_name.strip(),
                "middle_name": middle_name,
                "family_name": family_name.strip(),
                "second_family_name": second_family_name,
                "username": username,
                "email": email,
                "wallet_address": secrets.wallet_address,
                "wallet_phrase_enc": secrets.wallet_phrase_enc,
                "wallet_seed_enc": secrets.wallet_seed_enc,
                "wallet_pair_enc": secrets.wallet_pair_enc,
                "password_enc": secrets.password_enc,
                "password_salt": secrets.password_salt,
            },
        )
    ).mappings().first()
    user_id = result["id"]

    await session.execute(
        text(
            """
            INSERT INTO access.user_role (user_id, role_id, app_id, granted_by)
            SELECT :user_id, r.id, a.id, :user_id
            FROM access.role r
            JOIN access.app a ON a.code = 'nervyai'
            WHERE r.code = 'user' AND r.app_id IS NULL
            ON CONFLICT DO NOTHING
            """
        ),
        {"user_id": user_id},
    )
    await _audit(
        session,
        "auth.register",
        user_id,
        "user_account",
        user_id,
        ip_address,
        user_agent,
        {"username": username},
    )
    await session.commit()

    user = await _load_auth_user(session, user_id)
    tokens = jwt_service.create_token_pair(user_id, username, "user")
    await _store_refresh(cache, tokens, user_id)
    await cache.bump_version("authz")
    return AuthResult(True, user=user, tokens=tokens)


async def login(
    session: AsyncSession,
    cache: ValkeyCache,
    *,
    identifier: str,
    password: str,
    ip_address: str | None = None,
    user_agent: str | None = None,
) -> AuthResult:
    identifier = identifier.strip().lower()
    rate_key = f"ratelimit:login:{ip_address or 'unknown'}:{identifier}"
    attempts = await cache.incr(rate_key, settings.login_rate_window_seconds)
    if attempts and attempts > settings.login_rate_limit:
        return AuthResult(False, "too many login attempts; try again later")

    row = (
        await session.execute(
            text(
                """
                SELECT id::text, username, password_enc, password_salt, is_active
                FROM identity.user_account
                WHERE username = :identifier OR email = :identifier
                """
            ),
            {"identifier": identifier},
        )
    ).mappings().first()
    if not row or not row["is_active"] or row["password_enc"] is None:
        return AuthResult(False, "invalid credentials")

    valid = await asyncio.to_thread(
        verify_password,
        bytes(row["password_enc"]),
        row["password_salt"],
        password,
    )
    if not valid:
        return AuthResult(False, "invalid credentials")

    await cache.delete(rate_key)
    await session.execute(
        text("UPDATE identity.user_account SET last_access_at = now() WHERE id = :id"),
        {"id": row["id"]},
    )
    await _audit(
        session,
        "auth.login",
        row["id"],
        "user_account",
        row["id"],
        ip_address,
        user_agent,
    )
    await session.commit()

    user = await _load_auth_user(session, row["id"])
    tokens = jwt_service.create_token_pair(row["id"], row["username"], user.kind if user else "user")
    await _store_refresh(cache, tokens, row["id"])
    return AuthResult(True, user=user, tokens=tokens)


async def refresh(
    session: AsyncSession,
    cache: ValkeyCache,
    refresh_token: str,
) -> AuthResult:
    payload = jwt_service.decode(refresh_token, expected_type="refresh")
    if not payload:
        return AuthResult(False, "invalid refresh token")
    jti = payload["jti"]
    user_id = payload["sub"]
    stored = await cache.get(f"refresh:{jti}")
    if not stored or stored != user_id:
        return AuthResult(False, "refresh token is not active")
    await cache.delete(f"refresh:{jti}")

    user = await _load_auth_user(session, user_id)
    if not user or not user.is_active:
        return AuthResult(False, "user is not active")

    tokens = jwt_service.create_token_pair(user.id, user.username, user.kind)
    await _store_refresh(cache, tokens, user.id)
    return AuthResult(True, user=user, tokens=tokens)


async def logout(
    cache: ValkeyCache,
    access_token: str | None,
    refresh_token: str | None = None,
) -> bool:
    if access_token:
        payload = jwt_service.decode(access_token, expected_type="access")
        if payload:
            ttl = max(1, int(payload["exp"]) - int(time.time()))
            await cache.set(f"blacklist:access:{payload['jti']}", "1", ttl)
    if refresh_token:
        payload = jwt_service.decode(refresh_token, expected_type="refresh")
        if payload:
            await cache.delete(f"refresh:{payload['jti']}")
    return True


async def me(session: AsyncSession, principal: Principal) -> AuthUser | None:
    return await _load_auth_user(session, principal.user_id)


def verify_google_id_token(id_token: str) -> dict:
    global _google_jwks_client
    if not settings.google_client_id:
        raise ValueError("GOOGLE_CLIENT_ID is not configured")
    if _google_jwks_client is None:
        _google_jwks_client = jwt.PyJWKClient(GOOGLE_CERTS_URL, cache_keys=True)
    signing_key = _google_jwks_client.get_signing_key_from_jwt(id_token)
    payload = jwt.decode(
        id_token,
        signing_key.key,
        algorithms=["RS256"],
        audience=settings.google_client_id,
        issuer=["accounts.google.com", "https://accounts.google.com"],
    )
    if not payload.get("email_verified"):
        raise ValueError("Google email is not verified")
    return payload


async def google_papu_login(
    session: AsyncSession,
    cache: ValkeyCache,
    *,
    id_token: str,
    ip_address: str | None = None,
    user_agent: str | None = None,
) -> AuthResult:
    try:
        payload = await asyncio.to_thread(verify_google_id_token, id_token)
    except Exception as exc:
        return AuthResult(False, f"Google token rejected: {exc}")

    sub = payload.get("sub")
    email = (payload.get("email") or "").strip().lower()
    row = (
        await session.execute(
            text(
                """
                SELECT u.id::text, u.username, u.kind, u.is_active,
                       u.provider_subject, ap.code AS provider_code
                FROM identity.user_account u
                LEFT JOIN ref.account_provider ap ON ap.id = u.account_provider_id
                WHERE (ap.code = 'google' AND u.provider_subject = :sub)
                   OR u.email = :email
                ORDER BY (u.provider_subject = :sub) DESC NULLS LAST
                LIMIT 1
                """
            ),
            {"sub": sub, "email": email},
        )
    ).mappings().first()
    if not row:
        return AuthResult(False, "no account found for this Google identity")
    if not row["is_active"]:
        return AuthResult(False, "account is not active")
    if row["provider_subject"] and row["provider_subject"] != sub:
        return AuthResult(False, "Google identity does not match this account")

    await session.execute(
        text(
            """
            UPDATE identity.user_account
            SET account_provider_id = (SELECT id FROM ref.account_provider WHERE code = 'google'),
                provider_subject = :sub,
                email_verified = true
            WHERE id = :user_id
            """
        ),
        {"sub": sub, "user_id": row["id"]},
    )
    await session.execute(
        text("UPDATE identity.user_account SET last_access_at = now() WHERE id = :id"),
        {"id": row["id"]},
    )
    await _audit(
        session,
        "auth.google_login",
        row["id"],
        "user_account",
        row["id"],
        ip_address,
        user_agent,
    )
    await session.commit()

    user = await _load_auth_user(session, row["id"])
    tokens = jwt_service.create_token_pair(
        row["id"], row["username"], row["kind"], row["kind"] == "papu"
    )
    await _store_refresh(cache, tokens, row["id"])
    return AuthResult(True, user=user, tokens=tokens)


PROFILE_SQL = """
SELECT u.id::text AS user_id, u.username, u.email, u.kind, u.wallet_address,
       u.avatar_url, u.email_verified,
       p.id::text AS person_id, p.given_name, p.middle_name, p.family_name,
       p.second_family_name, p.display_name, p.birth_date,
       p.identification_type_id, p.identification_number,
       p.birth_place_gadm_id, p.residence_place_gadm_id
FROM identity.user_account u
JOIN identity.person p ON p.id = u.person_id
WHERE u.id = :user_id
"""


async def get_my_profile(
    session: AsyncSession, principal: Principal
) -> ProfileData | None:
    row = (
        await session.execute(text(PROFILE_SQL), {"user_id": principal.user_id})
    ).mappings().first()
    return ProfileData(**dict(row)) if row else None


async def update_my_profile(
    session: AsyncSession,
    principal: Principal,
    *,
    values: dict,
    ip_address: str | None = None,
    user_agent: str | None = None,
) -> ProfileData:
    current = await get_my_profile(session, principal)
    if current is None:
        raise ValueError("profile not found")

    provided = {key: value for key, value in values.items() if value is not None}
    if not provided:
        return current

    person_fields = {
        "given_name",
        "middle_name",
        "family_name",
        "second_family_name",
        "birth_date",
        "identification_type_id",
        "identification_number",
        "birth_place_gadm_id",
        "residence_place_gadm_id",
    }
    user_fields = {"username", "email", "avatar_url"}

    unknown = set(provided) - person_fields - user_fields
    if unknown:
        raise ValueError(f"fields not editable: {', '.join(sorted(unknown))}")

    if "username" in provided:
        provided["username"] = str(provided["username"]).strip().lower()
    if "email" in provided:
        provided["email"] = str(provided["email"]).strip().lower()

    if "username" in provided or "email" in provided:
        duplicate = (
            await session.execute(
                text(
                    """
                    SELECT 1 FROM identity.user_account
                    WHERE id <> :user_id
                      AND (username = :username OR email = :email)
                    """
                ),
                {
                    "user_id": principal.user_id,
                    "username": provided.get("username", current.username),
                    "email": provided.get("email", current.email),
                },
            )
        ).first()
        if duplicate:
            raise ValueError("username or email already exists")

    if "identification_type_id" in provided or "identification_number" in provided:
        merged_type = provided.get(
            "identification_type_id", current.identification_type_id
        )
        merged_number = provided.get(
            "identification_number", current.identification_number
        )
        if (merged_type is None) != (merged_number is None):
            raise ValueError(
                "identification_type_id and identification_number must be provided together"
            )
        provided["identification_type_id"] = merged_type
        provided["identification_number"] = merged_number

    person_values = {k: v for k, v in provided.items() if k in person_fields}
    user_values = {k: v for k, v in provided.items() if k in user_fields}

    try:
        if person_values:
            assignments = ", ".join(f"{key} = :{key}" for key in person_values)
            await session.execute(
                text(
                    f"""
                    UPDATE identity.person
                    SET {assignments}
                    WHERE id = (
                        SELECT person_id FROM identity.user_account WHERE id = :user_id
                    )
                    """
                ),
                {**person_values, "user_id": principal.user_id},
            )
        if user_values:
            assignments = ", ".join(f"{key} = :{key}" for key in user_values)
            await session.execute(
                text(
                    f"UPDATE identity.user_account SET {assignments} WHERE id = :user_id"
                ),
                {**user_values, "user_id": principal.user_id},
            )

        await _audit(
            session,
            "identity.profile.update",
            principal.user_id,
            "user_account",
            principal.user_id,
            ip_address,
            user_agent,
            {"fields": sorted(provided)},
        )
        await session.commit()
    except IntegrityError as exc:
        await session.rollback()
        raise ValueError("profile update violates a database constraint") from exc

    updated = await get_my_profile(session, principal)
    if updated is None:
        raise ValueError("profile not found after update")
    return updated

"""Casbin authorization backed by the access schema."""
from __future__ import annotations

import time
from pathlib import Path

import casbin
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from cache import ValkeyCache
from config import settings
from security import Principal

MODEL_PATH = Path(__file__).parent / "casbin_model.conf"


class CasbinManager:
    def __init__(self) -> None:
        self._enforcer: casbin.Enforcer | None = None
        self._loaded_at = 0.0

    async def reload(self, session: AsyncSession) -> None:
        enforcer = casbin.Enforcer(str(MODEL_PATH))

        app_domains = [
            row[0]
            for row in (
                await session.execute(
                    text("SELECT code FROM access.app WHERE is_active ORDER BY code")
                )
            ).all()
        ]

        role_rows = (
            await session.execute(
                text(
                    """
                    SELECT r.code, a.code AS app_code, r.is_superuser
                    FROM access.role r
                    LEFT JOIN access.app a ON a.id = r.app_id
                    WHERE r.is_active
                    """
                )
            )
        ).all()
        for role_code, _app_code, is_superuser in role_rows:
            if is_superuser:
                enforcer.add_policy(role_code, "*", "*")

        permission_rows = (
            await session.execute(
                text(
                    """
                    SELECT r.code AS role_code, p.code AS permission_code,
                           pa.code AS permission_app
                    FROM access.role_permission rp
                    JOIN access.role r ON r.id = rp.role_id AND r.is_active
                    JOIN access.permission p ON p.id = rp.permission_id AND p.is_active
                    LEFT JOIN access.app pa ON pa.id = p.app_id
                    """
                )
            )
        ).all()
        for role_code, permission_code, permission_app in permission_rows:
            enforcer.add_policy(role_code, permission_app or "*", permission_code)

        assignment_rows = (
            await session.execute(
                text(
                    """
                    SELECT ur.user_id::text,
                           r.code AS role_code,
                           a.code AS assignment_app,
                           ra.code AS role_app
                    FROM access.user_role ur
                    JOIN access.role r ON r.id = ur.role_id AND r.is_active
                    LEFT JOIN access.app a ON a.id = ur.app_id
                    LEFT JOIN access.app ra ON ra.id = r.app_id
                    WHERE ur.revoked_at IS NULL
                      AND (ur.expires_at IS NULL OR ur.expires_at > now())
                    """
                )
            )
        ).all()
        for user_id, role_code, assignment_app, role_app in assignment_rows:
            domain = assignment_app or role_app
            if domain:
                enforcer.add_grouping_policy(user_id, role_code, domain)
            else:
                # Global assignment: apply it in every known app domain.
                for app_domain in app_domains:
                    enforcer.add_grouping_policy(user_id, role_code, app_domain)

        self._enforcer = enforcer
        self._loaded_at = time.monotonic()

    async def ensure_fresh(self, session: AsyncSession) -> None:
        if (
            self._enforcer is None
            or time.monotonic() - self._loaded_at > settings.casbin_reload_seconds
        ):
            await self.reload(session)

    async def authorize(
        self,
        session: AsyncSession,
        cache: ValkeyCache,
        principal: Principal,
        domain: str,
        obj: str,
    ) -> bool:
        if not principal.is_authenticated:
            return False
        if principal.kind == "papu":
            return True

        await self.ensure_fresh(session)
        version = await cache.version("authz")
        cache_key = f"authz:{version}:{principal.user_id}:{domain}:{obj}"
        cached = await cache.get_json(cache_key)
        if cached is not None:
            return bool(cached)

        decision = bool(self._enforcer.enforce(principal.user_id, domain, obj))
        await cache.set_json(
            cache_key, decision, settings.permission_cache_ttl_seconds
        )
        return decision


casbin_manager = CasbinManager()

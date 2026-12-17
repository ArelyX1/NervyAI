"""Big-data and BI read APIs."""
from __future__ import annotations

from datetime import date

import strawberry
from sqlalchemy import text
from strawberry.types import Info

from graphql.resolvers.crud import _context, _require
from graphql.types import (
    BiAppAccess,
    BiAuditDaily,
    BiPermissionUsage,
    BiUserAccess,
    PlatformSummary,
)


@strawberry.type
class Query:
    @strawberry.field
    async def bi_app_access_summary(self, info: Info) -> list[BiAppAccess]:
        context = _context(info)
        await _require(context, "bi", "bi:dashboard:read")
        rows = (
            await context["db"].execute(
                text(
                    """
                    SELECT app_id::text, app_code, app_name, category, is_active,
                           users_with_access, manager_count, member_count,
                           permission_count, role_count
                    FROM bi.app_access_summary
                    ORDER BY app_code
                    """
                )
            )
        ).mappings().all()
        return [
            BiAppAccess(
                app_id=row["app_id"],
                app_code=row["app_code"],
                app_name=row["app_name"],
                category=row["category"],
                is_active=row["is_active"],
                users_with_access=row["users_with_access"],
                manager_count=row["manager_count"],
                member_count=row["member_count"],
                permission_count=row["permission_count"],
                role_count=row["role_count"],
            )
            for row in rows
        ]

    @strawberry.field
    async def bi_user_access_summary(
        self, info: Info, app_code: str | None = None, limit: int = 200
    ) -> list[BiUserAccess]:
        context = _context(info)
        await _require(context, "bi", "bi:dashboard:read")
        rows = (
            await context["db"].execute(
                text(
                    """
                    SELECT user_id::text, username, app_id::text, app_code, app_name,
                           role_codes, best_rank, is_superuser,
                           role_permission_count, direct_allow_count, direct_deny_count
                    FROM bi.user_access_summary
                    WHERE (:app_code IS NULL OR app_code = :app_code)
                    ORDER BY app_code, best_rank, username
                    LIMIT :limit
                    """
                ),
                {"app_code": app_code, "limit": max(1, min(limit, 1000))},
            )
        ).mappings().all()
        return [
            BiUserAccess(
                user_id=row["user_id"],
                username=row["username"],
                app_id=row["app_id"],
                app_code=row["app_code"],
                app_name=row["app_name"],
                role_codes=row["role_codes"] or [],
                best_rank=row["best_rank"],
                is_superuser=row["is_superuser"],
                role_permission_count=row["role_permission_count"],
                direct_allow_count=row["direct_allow_count"],
                direct_deny_count=row["direct_deny_count"],
            )
            for row in rows
        ]

    @strawberry.field
    async def bi_permission_usage(
        self, info: Info, app_code: str | None = None, limit: int = 500
    ) -> list[BiPermissionUsage]:
        context = _context(info)
        await _require(context, "bi", "bi:dashboard:read")
        rows = (
            await context["db"].execute(
                text(
                    """
                    SELECT permission_id, permission_code, app_code, resource, action,
                           is_active, roles_granting, users_via_role,
                           users_direct_allow, users_direct_deny
                    FROM bi.permission_usage
                    WHERE (:app_code IS NULL OR app_code = :app_code)
                    ORDER BY app_code NULLS FIRST, permission_code
                    LIMIT :limit
                    """
                ),
                {"app_code": app_code, "limit": max(1, min(limit, 2000))},
            )
        ).mappings().all()
        return [
            BiPermissionUsage(
                permission_id=row["permission_id"],
                permission_code=row["permission_code"],
                app_code=row["app_code"],
                resource=row["resource"],
                action=row["action"],
                is_active=row["is_active"],
                roles_granting=row["roles_granting"],
                users_via_role=row["users_via_role"],
                users_direct_allow=row["users_direct_allow"],
                users_direct_deny=row["users_direct_deny"],
            )
            for row in rows
        ]

    @strawberry.field
    async def bi_audit_daily(
        self,
        info: Info,
        app_code: str | None = None,
        from_day: date | None = None,
        to_day: date | None = None,
        limit: int = 365,
    ) -> list[BiAuditDaily]:
        context = _context(info)
        await _require(context, "bi", "bi:dashboard:read")
        rows = (
            await context["db"].execute(
                text(
                    """
                    SELECT d.day, a.code AS app_code, d.event_type, d.event_count
                    FROM bi.audit_daily d
                    LEFT JOIN access.app a ON a.id = d.app_id
                    WHERE (:app_code IS NULL OR a.code = :app_code)
                      AND (:from_day IS NULL OR d.day >= :from_day)
                      AND (:to_day IS NULL OR d.day <= :to_day)
                    ORDER BY d.day DESC, d.event_type
                    LIMIT :limit
                    """
                ),
                {
                    "app_code": app_code,
                    "from_day": from_day,
                    "to_day": to_day,
                    "limit": max(1, min(limit, 3650)),
                },
            )
        ).mappings().all()
        return [
            BiAuditDaily(
                day=row["day"],
                app_code=row["app_code"],
                event_type=row["event_type"],
                event_count=row["event_count"],
            )
            for row in rows
        ]

    @strawberry.field
    async def platform_summary(self, info: Info) -> PlatformSummary:
        context = _context(info)
        await _require(context, "bi", "bi:dashboard:read")
        row = (
            await context["db"].execute(
                text(
                    """
                    SELECT
                        (SELECT count(*) FROM identity.user_account) AS users,
                        (SELECT count(*) FROM identity.user_account WHERE is_active) AS active_users,
                        (SELECT count(*) FROM access.app) AS apps,
                        (SELECT count(*) FROM access.role) AS roles,
                        (SELECT count(*) FROM access.permission) AS permissions,
                        (SELECT count(*) FROM audit.event
                          WHERE occurred_at > now() - interval '24 hours') AS audit_events_24h,
                        (SELECT count(*) FROM geo.boundary) AS boundary_rows
                    """
                )
            )
        ).mappings().one()
        return PlatformSummary(
            users=row["users"],
            active_users=row["active_users"],
            apps=row["apps"],
            roles=row["roles"],
            permissions=row["permissions"],
            audit_events_24h=row["audit_events_24h"],
            boundary_rows=row["boundary_rows"],
        )


@strawberry.type
class Mutation:
    @strawberry.mutation
    async def refresh_bi(self, info: Info) -> bool:
        context = _context(info)
        await _require(context, "bi", "bi:app:manage")
        await context["db"].execute(text("SELECT bi.refresh_all()"))
        await context["db"].commit()
        return True

"""GraphQL types shared by the resolvers."""
from __future__ import annotations

from datetime import date, datetime

import strawberry
from strawberry.scalars import JSON


@strawberry.type
class AuthUserType:
    id: str
    username: str
    email: str
    kind: str
    display_name: str
    wallet_address: str
    is_active: bool
    roles: list[str]
    permissions: list[str]


@strawberry.type
class TokenPairType:
    access_token: str
    refresh_token: str
    access_expires_at: datetime
    refresh_expires_at: datetime


@strawberry.type
class AuthPayload:
    success: bool
    message: str | None = None
    user: AuthUserType | None = None
    tokens: TokenPairType | None = None


@strawberry.input
class RegisterInput:
    username: str
    email: str
    password: str
    given_name: str
    family_name: str
    middle_name: str | None = None
    second_family_name: str | None = None


@strawberry.input
class LoginInput:
    identifier: str
    password: str


@strawberry.input
class OrderByInput:
    column: str
    direction: str = "asc"


@strawberry.input
class UpdateMyProfileInput:
    username: str | None = None
    email: str | None = None
    avatar_url: str | None = None
    given_name: str | None = None
    middle_name: str | None = None
    family_name: str | None = None
    second_family_name: str | None = None
    birth_date: date | None = None
    identification_type_id: int | None = None
    identification_number: str | None = None
    birth_place_gadm_id: int | None = None
    residence_place_gadm_id: int | None = None


@strawberry.type
class MyProfileType:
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


@strawberry.type
class TablePage:
    table: str
    columns: list[str]
    rows: list[JSON]
    total: int
    limit: int
    offset: int


@strawberry.type
class MutationResult:
    success: bool
    affected: int
    rows: list[JSON]


@strawberry.type
class BiAppAccess:
    app_id: str
    app_code: str
    app_name: str
    category: str | None
    is_active: bool
    users_with_access: int
    manager_count: int
    member_count: int
    permission_count: int
    role_count: int


@strawberry.type
class BiUserAccess:
    user_id: str
    username: str
    app_id: str
    app_code: str
    app_name: str
    role_codes: list[str]
    best_rank: int
    is_superuser: bool
    role_permission_count: int
    direct_allow_count: int
    direct_deny_count: int


@strawberry.type
class BiPermissionUsage:
    permission_id: int
    permission_code: str
    app_code: str | None
    resource: str
    action: str
    is_active: bool
    roles_granting: int
    users_via_role: int
    users_direct_allow: int
    users_direct_deny: int


@strawberry.type
class BiAuditDaily:
    day: date
    app_code: str | None
    event_type: str
    event_count: int


@strawberry.type
class PlatformSummary:
    users: int
    active_users: int
    apps: int
    roles: int
    permissions: int
    audit_events_24h: int
    boundary_rows: int

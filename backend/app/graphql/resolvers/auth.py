"""GraphQL auth and profile resolvers."""
from __future__ import annotations

import strawberry
from strawberry.types import Info

from auth import (
    AuthResult,
    AuthUser,
    ProfileData,
    get_my_profile,
    google_papu_login,
    login,
    logout,
    me,
    refresh,
    register,
    update_my_profile,
)
from graphql.types import (
    AuthPayload,
    AuthUserType,
    LoginInput,
    MyProfileType,
    RegisterInput,
    TokenPairType,
    UpdateMyProfileInput,
)


def _user_type(user: AuthUser | None) -> AuthUserType | None:
    if user is None:
        return None
    return AuthUserType(
        id=user.id,
        username=user.username,
        email=user.email,
        kind=user.kind,
        display_name=user.display_name,
        wallet_address=user.wallet_address,
        is_active=user.is_active,
        roles=user.roles,
        permissions=user.permissions,
    )


def _profile_type(profile: ProfileData | None) -> MyProfileType | None:
    if profile is None:
        return None
    return MyProfileType(
        user_id=profile.user_id,
        username=profile.username,
        email=profile.email,
        kind=profile.kind,
        wallet_address=profile.wallet_address,
        avatar_url=profile.avatar_url,
        email_verified=profile.email_verified,
        person_id=profile.person_id,
        given_name=profile.given_name,
        middle_name=profile.middle_name,
        family_name=profile.family_name,
        second_family_name=profile.second_family_name,
        display_name=profile.display_name,
        birth_date=profile.birth_date,
        identification_type_id=profile.identification_type_id,
        identification_number=profile.identification_number,
        birth_place_gadm_id=profile.birth_place_gadm_id,
        residence_place_gadm_id=profile.residence_place_gadm_id,
    )


def _payload(result: AuthResult) -> AuthPayload:
    tokens = None
    if result.tokens is not None:
        tokens = TokenPairType(
            access_token=result.tokens.access_token,
            refresh_token=result.tokens.refresh_token,
            access_expires_at=result.tokens.access_expires_at,
            refresh_expires_at=result.tokens.refresh_expires_at,
        )
    return AuthPayload(
        success=result.success,
        message=result.message,
        user=_user_type(result.user),
        tokens=tokens,
    )


@strawberry.type
class Query:
    @strawberry.field
    async def me(self, info: Info) -> AuthUserType | None:
        context = info.context
        principal = context["principal"]
        if principal is None:
            return None
        return _user_type(await me(context["db"], principal))

    @strawberry.field
    async def my_profile(self, info: Info) -> MyProfileType | None:
        context = info.context
        principal = context["principal"]
        if principal is None:
            return None
        return _profile_type(await get_my_profile(context["db"], principal))


@strawberry.type
class Mutation:
    @strawberry.mutation
    async def login(self, info: Info, input: LoginInput) -> AuthPayload:
        context = info.context
        result = await login(
            context["db"],
            context["cache"],
            identifier=input.identifier,
            password=input.password,
            ip_address=context.get("ip_address"),
            user_agent=context.get("user_agent"),
        )
        return _payload(result)

    @strawberry.mutation
    async def register(self, info: Info, input: RegisterInput) -> AuthPayload:
        context = info.context
        result = await register(
            context["db"],
            context["cache"],
            username=input.username,
            email=input.email,
            password=input.password,
            given_name=input.given_name,
            family_name=input.family_name,
            middle_name=input.middle_name,
            second_family_name=input.second_family_name,
            ip_address=context.get("ip_address"),
            user_agent=context.get("user_agent"),
        )
        return _payload(result)

    @strawberry.mutation
    async def refresh_token(self, info: Info, refresh_token: str) -> AuthPayload:
        context = info.context
        return _payload(
            await refresh(context["db"], context["cache"], refresh_token)
        )

    @strawberry.mutation
    async def google_papu_login(self, info: Info, id_token: str) -> AuthPayload:
        context = info.context
        return _payload(
            await google_papu_login(
                context["db"],
                context["cache"],
                id_token=id_token,
                ip_address=context.get("ip_address"),
                user_agent=context.get("user_agent"),
            )
        )

    @strawberry.mutation
    async def update_my_profile(
        self, info: Info, input: UpdateMyProfileInput
    ) -> MyProfileType:
        context = info.context
        principal = context["principal"]
        if principal is None:
            raise PermissionError("authentication required")
        values = {
            key: value
            for key, value in vars(input).items()
            if value is not None
        }
        profile = await update_my_profile(
            context["db"],
            principal,
            values=values,
            ip_address=context.get("ip_address"),
            user_agent=context.get("user_agent"),
        )
        return _profile_type(profile)

    @strawberry.mutation
    async def logout(
        self,
        info: Info,
        access_token: str | None = None,
        refresh_token: str | None = None,
    ) -> bool:
        return await logout(info.context["cache"], access_token, refresh_token)

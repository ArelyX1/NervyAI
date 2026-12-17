"""Per-request GraphQL context."""
from __future__ import annotations

import ipaddress
from typing import Any

from starlette.requests import Request
from starlette.responses import Response

from auth import resolve_principal
from cache import ValkeyCache
from security import Principal


def client_ip(request: Request) -> str | None:
    forwarded = request.headers.get("x-forwarded-for")
    candidate = (
        forwarded.split(",")[0].strip()
        if forwarded
        else (request.client.host if request.client else None)
    )
    if not candidate:
        return None
    try:
        return str(ipaddress.ip_address(candidate))
    except ValueError:
        return None


async def get_context(request: Request, response: Response) -> dict[str, Any]:
    session = getattr(request.state, "db", None)
    if session is None:
        raise RuntimeError("database session middleware is not installed")

    cache = ValkeyCache()
    principal: Principal | None = None
    auth_header = request.headers.get("authorization", "")
    if auth_header.startswith("Bearer "):
        principal = await resolve_principal(session, auth_header[7:], cache)

    return {
        "request": request,
        "response": response,
        "db": session,
        "cache": cache,
        "principal": principal,
        "ip_address": client_ip(request),
        "user_agent": request.headers.get("user-agent"),
    }

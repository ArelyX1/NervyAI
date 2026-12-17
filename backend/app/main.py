"""FastAPI entrypoint for nervyai-usr-backend."""
from __future__ import annotations

from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import text
from strawberry.fastapi import GraphQLRouter

from authz import casbin_manager
from cache import ValkeyClient
from config import settings
from db import dispose_engine, get_session_factory
from graphql.context import get_context
from graphql.schema.index import schema
from registry import load_table_metadata


@asynccontextmanager
async def lifespan(_: FastAPI):
    errors = settings.validate()
    if errors:
        raise RuntimeError("; ".join(errors))

    async with get_session_factory()() as session:
        await load_table_metadata(session)
        await casbin_manager.reload(session)

    if not await ValkeyClient.ping():
        raise RuntimeError("Valkey is not reachable")
    yield
    await ValkeyClient.close()
    await dispose_engine()


app = FastAPI(
    title=settings.app_name,
    version="0.1.0",
    docs_url="/docs" if not settings.is_production else None,
    redoc_url=None,
    openapi_url="/openapi.json" if not settings.is_production else None,
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_credentials=True,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type", "X-Request-ID"],
)


@app.middleware("http")
async def database_session(request: Request, call_next):
    async with get_session_factory()() as session:
        request.state.db = session
        return await call_next(request)


graphql_app = GraphQLRouter(
    schema,
    context_getter=get_context,
    graphql_ide="graphiql" if not settings.is_production else None,
)
app.include_router(graphql_app, prefix="/graphql")


@app.get("/healthz")
async def healthz() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/readyz")
async def readyz(request: Request) -> dict[str, object]:
    database_ok = False
    try:
        database_ok = bool(await request.state.db.scalar(text("SELECT 1")))
    except Exception:
        database_ok = False
    return {
        "database": database_ok,
        "valkey": await ValkeyClient.ping(),
    }

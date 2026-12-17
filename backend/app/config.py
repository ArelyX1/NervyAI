"""Application configuration for nervyai-usr-backend."""
from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path
from urllib.parse import parse_qs, urlencode

from dotenv import load_dotenv

load_dotenv(dotenv_path=Path(__file__).parent / ".env")


def _csv(name: str, default: str = "") -> list[str]:
    raw = os.getenv(name, default)
    return [item.strip() for item in raw.split(",") if item.strip()]


def _int(name: str, default: int) -> int:
    try:
        return int(os.getenv(name, str(default)))
    except ValueError:
        return default


@dataclass(frozen=True)
class Settings:
    app_name: str = os.getenv("APP_NAME", "nervyai-usr-backend")
    environment: str = os.getenv("ENVIRONMENT", "development")

    database_url: str = os.getenv("DATABASE_URL", "")
    valkey_url: str = os.getenv("VALKEY_URL", "")

    jwt_secret_key: str = os.getenv("JWT_SECRET_KEY", "")
    jwt_algorithm: str = os.getenv("JWT_ALGORITHM", "HS256")
    jwt_issuer: str = os.getenv("JWT_ISSUER", "nervyai-usr")
    jwt_audience: str = os.getenv("JWT_AUDIENCE", "nervyai-apps")
    access_token_minutes: int = _int("ACCESS_TOKEN_EXPIRE_MINUTES", 15)
    refresh_token_days: int = _int("REFRESH_TOKEN_EXPIRE_DAYS", 7)

    cors_origins: list[str] = field(
        default_factory=lambda: _csv("CORS_ORIGINS", "http://localhost:3000")
    )
    max_page_size: int = _int("MAX_PAGE_SIZE", 500)
    default_page_size: int = _int("DEFAULT_PAGE_SIZE", 50)
    permission_cache_ttl_seconds: int = _int("PERMISSION_CACHE_TTL_SECONDS", 300)
    casbin_reload_seconds: int = _int("CASBIN_RELOAD_SECONDS", 30)
    login_rate_limit: int = _int("LOGIN_RATE_LIMIT", 10)
    login_rate_window_seconds: int = _int("LOGIN_RATE_WINDOW_SECONDS", 300)
    max_query_depth: int = _int("MAX_QUERY_DEPTH", 12)
    max_bulk_rows: int = _int("MAX_BULK_ROWS", 1000)

    google_client_id: str = os.getenv("GOOGLE_CLIENT_ID", "")

    @property
    def is_production(self) -> bool:
        return self.environment.lower() in {"production", "prod"}

    @property
    def async_database_url(self) -> str:
        url = self.database_url
        if url.startswith("postgres://"):
            url = url.replace("postgres://", "postgresql://", 1)
        if url.startswith("postgresql://"):
            url = url.replace("postgresql://", "postgresql+asyncpg://", 1)
        base, separator, query = url.partition("?")
        params = parse_qs(query)
        # asyncpg does not understand libpq's sslmode parameter.
        params.pop("sslmode", None)
        new_query = urlencode(params, doseq=True)
        return base + (f"?{new_query}" if separator and new_query else "")

    def validate(self) -> list[str]:
        errors: list[str] = []
        if not self.database_url:
            errors.append("DATABASE_URL is required")
        if not self.jwt_secret_key or len(self.jwt_secret_key) < 32:
            errors.append("JWT_SECRET_KEY must be at least 32 characters")
        if not self.valkey_url:
            errors.append("VALKEY_URL is required")
        return errors


settings = Settings()

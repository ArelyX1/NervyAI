"""Valkey cache client.

Valkey speaks the Redis protocol, so the standard Redis-compatible Python
client is used, but every name and setting in this project is Valkey.
"""
from __future__ import annotations

import json
import logging
from typing import Any

from redis.asyncio import Redis
from redis.exceptions import RedisError

from config import settings

logger = logging.getLogger(__name__)


class ValkeyClient:
    _instance: Redis | None = None

    @classmethod
    def get_instance(cls) -> Redis:
        if cls._instance is None:
            cls._instance = Redis.from_url(
                settings.valkey_url,
                decode_responses=True,
                socket_connect_timeout=2,
                socket_timeout=2,
                retry_on_timeout=True,
                health_check_interval=30,
            )
        return cls._instance

    @classmethod
    async def ping(cls) -> bool:
        try:
            return bool(await cls.get_instance().ping())
        except Exception:
            return False

    @classmethod
    async def close(cls) -> None:
        if cls._instance is not None:
            await cls._instance.aclose()
            cls._instance = None


class ValkeyCache:
    """Small JSON cache with graceful degradation when Valkey is unavailable."""

    def __init__(self, client: Redis | None = None):
        self._client = client or ValkeyClient.get_instance()
        self._enabled = True

    @property
    def enabled(self) -> bool:
        return self._enabled

    def _disable(self, exc: Exception) -> None:
        self._enabled = False
        logger.warning("Valkey unavailable, continuing without cache: %s", exc)

    async def get_json(self, key: str) -> Any | None:
        if not self._enabled:
            return None
        try:
            value = await self._client.get(key)
            return json.loads(value) if value is not None else None
        except (RedisError, OSError, ValueError) as exc:
            self._disable(exc)
            return None

    async def set_json(self, key: str, value: Any, ttl_seconds: int) -> None:
        if not self._enabled:
            return
        try:
            await self._client.set(key, json.dumps(value, default=str), ex=ttl_seconds)
        except (RedisError, OSError) as exc:
            self._disable(exc)

    async def get(self, key: str) -> str | None:
        if not self._enabled:
            return None
        try:
            return await self._client.get(key)
        except (RedisError, OSError) as exc:
            self._disable(exc)
            return None

    async def set(self, key: str, value: str, ttl_seconds: int) -> None:
        if not self._enabled:
            return
        try:
            await self._client.set(key, value, ex=ttl_seconds)
        except (RedisError, OSError) as exc:
            self._disable(exc)

    async def delete(self, *keys: str) -> None:
        if not self._enabled or not keys:
            return
        try:
            await self._client.delete(*keys)
        except (RedisError, OSError) as exc:
            self._disable(exc)

    async def exists(self, key: str) -> bool:
        if not self._enabled:
            return False
        try:
            return bool(await self._client.exists(key))
        except (RedisError, OSError) as exc:
            self._disable(exc)
            return False

    async def incr(self, key: str, ttl_seconds: int | None = None) -> int:
        if not self._enabled:
            return 0
        try:
            value = await self._client.incr(key)
            if ttl_seconds and value == 1:
                await self._client.expire(key, ttl_seconds)
            return int(value)
        except (RedisError, OSError) as exc:
            self._disable(exc)
            return 0

    async def version(self, name: str) -> int:
        value = await self.get(f"version:{name}")
        try:
            return int(value or 0)
        except ValueError:
            return 0

    async def bump_version(self, name: str) -> int:
        return await self.incr(f"version:{name}")

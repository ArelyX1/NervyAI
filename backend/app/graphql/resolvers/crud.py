"""Generic, allowlisted CRUD resolvers."""
from __future__ import annotations

import base64
import json
import uuid
from datetime import date, datetime, time
from decimal import Decimal
from typing import Any

import strawberry
from sqlalchemy import text
from strawberry.scalars import JSON
from strawberry.types import Info

from authz import casbin_manager
from config import settings
from graphql.types import MutationResult, OrderByInput, TablePage
from registry import TableRuntime, get_table

COMPARISON_OPERATORS = {
    "eq": "=",
    "neq": "<>",
    "gt": ">",
    "gte": ">=",
    "lt": "<",
    "lte": "<=",
    "like": "LIKE",
    "ilike": "ILIKE",
}


def _json_safe(value: Any) -> Any:
    if isinstance(value, uuid.UUID):
        return str(value)
    if isinstance(value, (datetime, date, time)):
        return value.isoformat()
    if isinstance(value, Decimal):
        return float(value)
    if isinstance(value, (bytes, bytearray, memoryview)):
        return base64.b64encode(bytes(value)).decode("ascii")
    if isinstance(value, dict):
        return {key: _json_safe(item) for key, item in value.items()}
    if isinstance(value, (list, tuple)):
        return [_json_safe(item) for item in value]
    return value


def _coerce(column, value: Any) -> Any:
    if value is None:
        return None
    if column.udt_name in {"json", "jsonb"}:
        return json.dumps(value) if not isinstance(value, str) else value
    if column.udt_name == "bytea" and isinstance(value, str):
        return base64.b64decode(value)
    if column.udt_name == "uuid":
        return str(value)
    return value


def _param_expr(column, key: str) -> str:
    if column.data_type == "ARRAY":
        element_type = column.udt_name.lstrip("_")
        return f"CAST(:{key} AS {element_type}[])"
    if column.udt_name in {"json", "jsonb"}:
        return f"CAST(:{key} AS {column.udt_name})"
    if column.udt_name == "uuid":
        return f"CAST(:{key} AS uuid)"
    return f":{key}"


def _build_where(
    runtime: TableRuntime, filters: Any, params: dict[str, Any]
) -> list[str]:
    if filters is None:
        return []
    if not isinstance(filters, dict):
        raise ValueError("where must be a JSON object")
    clauses: list[str] = []
    index = 0
    for name, condition in filters.items():
        column = runtime.require_column(name)
        identifier = f'"{column.name}"'
        if condition is None:
            clauses.append(f"{identifier} IS NULL")
        elif isinstance(condition, dict):
            for operator, value in condition.items():
                if operator == "is_null":
                    clauses.append(
                        f"{identifier} IS {'NULL' if value else 'NOT NULL'}"
                    )
                elif operator == "in":
                    if not isinstance(value, list):
                        raise ValueError("the 'in' operator expects a list")
                    key = f"w{index}"
                    index += 1
                    params[key] = [_coerce(column, item) for item in value]
                    clauses.append(
                        f"{identifier} = ANY({_param_expr(column, key)})"
                    )
                elif operator in COMPARISON_OPERATORS:
                    key = f"w{index}"
                    index += 1
                    params[key] = _coerce(column, value)
                    clauses.append(
                        f"{identifier} {COMPARISON_OPERATORS[operator]} "
                        f"{_param_expr(column, key)}"
                    )
                else:
                    raise ValueError(
                        f"unsupported operator {operator!r}; "
                        f"allowed: {', '.join(['is_null', 'in', *COMPARISON_OPERATORS])}"
                    )
        else:
            key = f"w{index}"
            index += 1
            params[key] = _coerce(column, condition)
            clauses.append(f"{identifier} = {_param_expr(column, key)}")
    return clauses


def _build_order(
    runtime: TableRuntime, order_by: list[OrderByInput] | None
) -> str:
    if not order_by:
        return ", ".join(f'"{column}"' for column in runtime.spec.pk)
    parts = []
    for item in order_by:
        column = runtime.require_column(item.column)
        direction = item.direction.lower()
        if direction not in {"asc", "desc"}:
            raise ValueError("order direction must be asc or desc")
        parts.append(f'"{column.name}" {direction.upper()}')
    return ", ".join(parts)


def _pk_clause(runtime: TableRuntime, pk: Any, params: dict[str, Any]) -> str:
    if not isinstance(pk, dict):
        raise ValueError("pk must be a JSON object")
    clauses = []
    for index, name in enumerate(runtime.spec.pk):
        if name not in pk:
            raise ValueError(f"pk is missing {name!r}")
        column = runtime.require_column(name)
        key = f"pk{index}"
        params[key] = _coerce(column, pk[name])
        clauses.append(f'"{column.name}" = {_param_expr(column, key)}')
    return " AND ".join(clauses)


def _context(info: Info) -> dict:
    return info.context


def _principal(context: dict):
    principal = context.get("principal")
    if principal is None or not principal.is_authenticated:
        raise PermissionError("authentication required")
    return principal


async def _authorize(context: dict, domain: str, obj: str) -> bool:
    return await casbin_manager.authorize(
        context["db"], context["cache"], _principal(context), domain, obj
    )


async def _require(context: dict, domain: str, obj: str) -> None:
    if not await _authorize(context, domain, obj):
        raise PermissionError(f"missing permission {obj} in {domain}")


async def _audit_mutation(
    context: dict, runtime: TableRuntime, action: str, row: dict | None
) -> None:
    principal = _principal(context)
    target_id = None
    if row:
        target_id = "|".join(str(row.get(column)) for column in runtime.spec.pk)
    await context["db"].execute(
        text(
            """
            SELECT audit.record(
                :event_type, :actor_user_id,
                (SELECT id FROM access.app WHERE code = :domain),
                'info', :target_type, :target_id, NULL, NULL, NULL,
                CAST(:metadata AS jsonb)
            )
            """
        ),
        {
            "event_type": f"data.{runtime.spec.key}.{action}",
            "actor_user_id": principal.user_id,
            "domain": runtime.spec.domain,
            "target_type": runtime.spec.key,
            "target_id": target_id,
            "metadata": json.dumps({"action": action, "table": runtime.spec.key}),
        },
    )


@strawberry.type
class Query:
    @strawberry.field
    async def table(
        self,
        info: Info,
        name: str,
        where: JSON | None = None,
        order_by: list[OrderByInput] | None = None,
        limit: int | None = None,
        offset: int = 0,
    ) -> TablePage:
        context = _context(info)
        runtime = get_table(name)
        await _require(context, runtime.spec.domain, runtime.spec.read_permission)

        session = context["db"]
        params: dict[str, Any] = {}
        clauses = _build_where(runtime, where, params)

        is_manager = await _authorize(
            context, runtime.spec.domain, "system:app:manage"
        )
        if runtime.spec.self_filter_sql and not is_manager:
            clauses.append(f"({runtime.spec.self_filter_sql})")
            params["current_user_id"] = _principal(context).user_id

        where_sql = (
            " WHERE " + " AND ".join(f"({clause})" for clause in clauses)
            if clauses
            else ""
        )
        page_size = min(
            max(limit or settings.default_page_size, 1), settings.max_page_size
        )
        offset = max(offset, 0)

        total = await session.scalar(
            text(f"SELECT count(*) FROM {runtime.qualified_name}{where_sql}"), params
        )
        columns = ", ".join(f'"{column}"' for column in runtime.readable_columns)
        order_sql = _build_order(runtime, order_by)
        rows = (
            await session.execute(
                text(
                    f"SELECT {columns} FROM {runtime.qualified_name}{where_sql} "
                    f"ORDER BY {order_sql} LIMIT :limit OFFSET :offset"
                ),
                {**params, "limit": page_size, "offset": offset},
            )
        ).mappings().all()

        return TablePage(
            table=runtime.spec.key,
            columns=list(runtime.readable_columns),
            rows=[_json_safe(dict(row)) for row in rows],
            total=int(total or 0),
            limit=page_size,
            offset=offset,
        )

    @strawberry.field
    async def record(self, info: Info, name: str, pk: JSON) -> JSON | None:
        context = _context(info)
        runtime = get_table(name)
        await _require(context, runtime.spec.domain, runtime.spec.read_permission)

        params: dict[str, Any] = {}
        clauses = [_pk_clause(runtime, pk, params)]
        is_manager = await _authorize(
            context, runtime.spec.domain, "system:app:manage"
        )
        if runtime.spec.self_filter_sql and not is_manager:
            clauses.append(f"({runtime.spec.self_filter_sql})")
            params["current_user_id"] = _principal(context).user_id

        columns = ", ".join(f'"{column}"' for column in runtime.readable_columns)
        row = (
            await context["db"].execute(
                text(
                    f"SELECT {columns} FROM {runtime.qualified_name} "
                    f"WHERE {' AND '.join(f'({clause})' for clause in clauses)}"
                ),
                params,
            )
        ).mappings().first()
        return _json_safe(dict(row)) if row else None


@strawberry.type
class Mutation:
    @strawberry.mutation
    async def create_record(
        self, info: Info, name: str, values: JSON
    ) -> MutationResult:
        context = _context(info)
        runtime = get_table(name)
        await _require(context, runtime.spec.domain, runtime.spec.write_permission)
        if not isinstance(values, dict) or not values:
            raise ValueError("values must be a non-empty JSON object")

        unknown = set(values) - set(runtime.writable_insert_columns)
        if unknown:
            raise ValueError(f"columns not insertable: {', '.join(sorted(unknown))}")

        columns = list(values)
        params = {
            f"v{index}": _coerce(runtime.columns[column], value)
            for index, (column, value) in enumerate(values.items())
        }
        placeholders = ", ".join(
            _param_expr(runtime.columns[column], f"v{index}")
            for index, column in enumerate(columns)
        )
        identifier_list = ", ".join(f'"{column}"' for column in columns)
        returning = ", ".join(f'"{column}"' for column in runtime.readable_columns)

        row = (
            await context["db"].execute(
                text(
                    f"INSERT INTO {runtime.qualified_name} ({identifier_list}) "
                    f"VALUES ({placeholders}) RETURNING {returning}"
                ),
                params,
            )
        ).mappings().first()
        await _audit_mutation(context, runtime, "create", dict(row) if row else None)
        await context["db"].commit()
        await context["cache"].bump_version("authz")
        return MutationResult(
            success=True,
            affected=1 if row else 0,
            rows=[_json_safe(dict(row))] if row else [],
        )

    @strawberry.mutation
    async def update_record(
        self, info: Info, name: str, pk: JSON, values: JSON
    ) -> MutationResult:
        context = _context(info)
        runtime = get_table(name)
        if runtime.spec.append_only:
            raise PermissionError(f"{runtime.spec.key} is append-only")
        await _require(context, runtime.spec.domain, runtime.spec.write_permission)
        if not isinstance(values, dict) or not values:
            raise ValueError("values must be a non-empty JSON object")

        unknown = set(values) - set(runtime.writable_update_columns)
        if unknown:
            raise ValueError(f"columns not updatable: {', '.join(sorted(unknown))}")

        params: dict[str, Any] = {}
        pk_sql = _pk_clause(runtime, pk, params)
        assignments = []
        for index, (column, value) in enumerate(values.items()):
            meta = runtime.columns[column]
            key = f"v{index}"
            params[key] = _coerce(meta, value)
            assignments.append(f'"{column}" = {_param_expr(meta, key)}')

        returning = ", ".join(f'"{column}"' for column in runtime.readable_columns)
        row = (
            await context["db"].execute(
                text(
                    f"UPDATE {runtime.qualified_name} "
                    f"SET {', '.join(assignments)} WHERE {pk_sql} "
                    f"RETURNING {returning}"
                ),
                params,
            )
        ).mappings().first()
        await _audit_mutation(context, runtime, "update", dict(row) if row else None)
        await context["db"].commit()
        await context["cache"].bump_version("authz")
        return MutationResult(
            success=True,
            affected=1 if row else 0,
            rows=[_json_safe(dict(row))] if row else [],
        )

    @strawberry.mutation
    async def delete_record(self, info: Info, name: str, pk: JSON) -> MutationResult:
        context = _context(info)
        runtime = get_table(name)
        if runtime.spec.append_only:
            raise PermissionError(f"{runtime.spec.key} is append-only")
        await _require(context, runtime.spec.domain, runtime.spec.write_permission)

        params: dict[str, Any] = {}
        pk_sql = _pk_clause(runtime, pk, params)
        returning = ", ".join(f'"{column}"' for column in runtime.readable_columns)
        row = (
            await context["db"].execute(
                text(
                    f"DELETE FROM {runtime.qualified_name} WHERE {pk_sql} "
                    f"RETURNING {returning}"
                ),
                params,
            )
        ).mappings().first()
        await _audit_mutation(context, runtime, "delete", dict(row) if row else None)
        await context["db"].commit()
        await context["cache"].bump_version("authz")
        return MutationResult(
            success=True,
            affected=1 if row else 0,
            rows=[_json_safe(dict(row))] if row else [],
        )

    @strawberry.mutation
    async def bulk_create(
        self, info: Info, name: str, values: list[JSON]
    ) -> MutationResult:
        context = _context(info)
        runtime = get_table(name)
        await _require(context, runtime.spec.domain, runtime.spec.write_permission)
        if not values:
            return MutationResult(success=True, affected=0, rows=[])
        if len(values) > settings.max_bulk_rows:
            raise ValueError(f"at most {settings.max_bulk_rows} rows per bulk_create")

        inserted: list[dict] = []
        returning = ", ".join(f'"{column}"' for column in runtime.readable_columns)
        try:
            for row_index, values_row in enumerate(values):
                if not isinstance(values_row, dict) or not values_row:
                    raise ValueError(f"row {row_index} must be a non-empty object")
                unknown = set(values_row) - set(runtime.writable_insert_columns)
                if unknown:
                    raise ValueError(
                        f"row {row_index}: columns not insertable: "
                        f"{', '.join(sorted(unknown))}"
                    )
                columns = list(values_row)
                params = {
                    f"v{index}": _coerce(runtime.columns[column], value)
                    for index, (column, value) in enumerate(values_row.items())
                }
                placeholders = ", ".join(
                    _param_expr(runtime.columns[column], f"v{index}")
                    for index, column in enumerate(columns)
                )
                identifier_list = ", ".join(f'"{column}"' for column in columns)
                row = (
                    await context["db"].execute(
                        text(
                            f"INSERT INTO {runtime.qualified_name} "
                            f"({identifier_list}) "
                            f"VALUES ({placeholders}) RETURNING {returning}"
                        ),
                        params,
                    )
                ).mappings().first()
                if row:
                    inserted.append(dict(row))
            await _audit_mutation(
                context, runtime, "bulk_create", {"count": len(inserted)}
            )
            await context["db"].commit()
            await context["cache"].bump_version("authz")
        except Exception:
            await context["db"].rollback()
            raise

        return MutationResult(
            success=True,
            affected=len(inserted),
            rows=[_json_safe(row) for row in inserted],
        )

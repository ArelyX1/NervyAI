"""Allowlisted table registry and runtime column metadata."""
from __future__ import annotations

from dataclasses import dataclass, field

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession


@dataclass(frozen=True)
class TableSpec:
    key: str
    schema: str
    table: str
    pk: tuple[str, ...]
    domain: str
    read_permission: str = "system:app:access"
    write_permission: str = "system:app:manage"
    self_filter_sql: str | None = None
    append_only: bool = False


@dataclass(frozen=True)
class ColumnMeta:
    name: str
    udt_name: str
    data_type: str
    is_nullable: bool
    is_generated: bool
    is_identity: bool
    has_default: bool


@dataclass
class TableRuntime:
    spec: TableSpec
    columns: dict[str, ColumnMeta] = field(default_factory=dict)

    @property
    def qualified_name(self) -> str:
        return f'"{self.spec.schema}"."{self.spec.table}"'

    @property
    def column_names(self) -> tuple[str, ...]:
        return tuple(self.columns)

    def require_column(self, name: str) -> ColumnMeta:
        if name not in self.columns:
            raise ValueError(
                f"column {name!r} is not available on {self.spec.key}; "
                f"allowed: {', '.join(self.columns)}"
            )
        return self.columns[name]

    @property
    def insertable_columns(self) -> tuple[str, ...]:
        names = []
        for name, column in self.columns.items():
            if column.is_generated or column.is_identity:
                continue
            if name in self.spec.pk and column.has_default:
                continue
            names.append(name)
        return tuple(names)

    @property
    def updatable_columns(self) -> tuple[str, ...]:
        return tuple(
            name
            for name, column in self.columns.items()
            if not column.is_generated
            and not column.is_identity
            and name not in self.spec.pk
        )

    @property
    def sensitive_columns(self) -> frozenset[str]:
        return SENSITIVE_COLUMNS.get(self.spec.key, frozenset())

    @property
    def readable_columns(self) -> tuple[str, ...]:
        sensitive = self.sensitive_columns
        return tuple(name for name in self.columns if name not in sensitive)

    @property
    def writable_insert_columns(self) -> tuple[str, ...]:
        sensitive = self.sensitive_columns
        return tuple(name for name in self.insertable_columns if name not in sensitive)

    @property
    def writable_update_columns(self) -> tuple[str, ...]:
        sensitive = self.sensitive_columns
        return tuple(name for name in self.updatable_columns if name not in sensitive)


TABLE_SPECS: tuple[TableSpec, ...] = (
    TableSpec("ref.account_provider", "ref", "account_provider", ("id",), "nervyai"),
    TableSpec("ref.identification_type", "ref", "identification_type", ("id",), "nervyai"),
    TableSpec("geo.boundary", "geo", "boundary", ("gadm_id",), "nervyai"),
    TableSpec(
        "identity.person",
        "identity",
        "person",
        ("id",),
        "nervyai",
        self_filter_sql=(
            "id = (SELECT person_id FROM identity.user_account WHERE id = :current_user_id)"
        ),
    ),
    TableSpec(
        "identity.user_account",
        "identity",
        "user_account",
        ("id",),
        "nervyai",
        self_filter_sql="id = :current_user_id",
    ),
    TableSpec("access.app", "access", "app", ("id",), "nervyai"),
    TableSpec("access.permission", "access", "permission", ("id",), "nervyai"),
    TableSpec("access.role", "access", "role", ("id",), "nervyai"),
    TableSpec(
        "access.role_permission",
        "access",
        "role_permission",
        ("role_id", "permission_id"),
        "nervyai",
    ),
    TableSpec(
        "access.user_role",
        "access",
        "user_role",
        ("id",),
        "nervyai",
        self_filter_sql="user_id = :current_user_id",
    ),
    TableSpec(
        "access.user_permission",
        "access",
        "user_permission",
        ("id",),
        "nervyai",
        self_filter_sql="user_id = :current_user_id",
    ),
    TableSpec(
        "audit.event",
        "audit",
        "event",
        ("occurred_at", "id"),
        "bi",
        read_permission="system:audit:read",
        append_only=True,
    ),
)

SPECS_BY_KEY: dict[str, TableSpec] = {spec.key: spec for spec in TABLE_SPECS}
_RUNTIME: dict[str, TableRuntime] = {}

# Columns that must never be exposed or written through the generic GraphQL API.
SENSITIVE_COLUMNS: dict[str, frozenset[str]] = {
    "identity.user_account": frozenset(
        {
            "password_enc",
            "password_salt",
            "wallet_phrase_enc",
            "wallet_seed_enc",
            "wallet_pair_enc",
        }
    ),
}


def get_table(name: str) -> TableRuntime:
    try:
        return _RUNTIME[name]
    except KeyError as exc:
        allowed = ", ".join(sorted(_RUNTIME)) or ", ".join(spec.key for spec in TABLE_SPECS)
        raise ValueError(f"unknown table {name!r}; allowed: {allowed}") from exc


def tables() -> dict[str, TableRuntime]:
    return dict(_RUNTIME)


async def load_table_metadata(session: AsyncSession) -> None:
    runtime: dict[str, TableRuntime] = {}
    for spec in TABLE_SPECS:
        result = await session.execute(
            text(
                """
                SELECT column_name, udt_name, data_type, is_nullable,
                       is_generated, is_identity, column_default
                FROM information_schema.columns
                WHERE table_schema = :schema AND table_name = :table
                ORDER BY ordinal_position
                """
            ),
            {"schema": spec.schema, "table": spec.table},
        )
        columns: dict[str, ColumnMeta] = {}
        for row in result.mappings():
            columns[row["column_name"]] = ColumnMeta(
                name=row["column_name"],
                udt_name=row["udt_name"],
                data_type=row["data_type"],
                is_nullable=row["is_nullable"] == "YES",
                is_generated=row["is_generated"] == "ALWAYS",
                is_identity=row["is_identity"] == "YES",
                has_default=row["column_default"] is not None,
            )
        if not columns:
            raise RuntimeError(
                f"table {spec.key} not found; run db/dbInit.sql first"
            )
        missing_pk = [column for column in spec.pk if column not in columns]
        if missing_pk:
            raise RuntimeError(
                f"table {spec.key} is missing primary key columns {missing_pk}"
            )
        runtime[spec.key] = TableRuntime(spec=spec, columns=columns)

    global _RUNTIME
    _RUNTIME = runtime

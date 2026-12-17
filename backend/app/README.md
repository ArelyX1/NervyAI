# nervyai-usr-backend

GraphQL API for the `nai-usr` identity database.

## Stack

- FastAPI + Strawberry GraphQL
- PostgreSQL via SQLAlchemy async + asyncpg
- Casbin for authorization (policies loaded from `access.*`)
- Valkey for cache, refresh-token state, blacklist and rate limiting
- Argon2id + AES-256-GCM + sr25519 wallet generation (compatible with `rust_services`)

## Main entrypoints

```text
POST /graphql
GET  /healthz
GET  /readyz
```

In development, `/graphql` serves GraphiQL. In production, the IDE and
introspection are disabled.

## Environment

Copy `.env.example` to `.env` for local work. Required values:

```text
DATABASE_URL
VALKEY_URL
JWT_SECRET_KEY
```

Optional Google login:

```text
GOOGLE_CLIENT_ID
```

## Run locally

```bash
python -m venv .venv
. .venv/bin/activate
pip install -r requirements.txt
uvicorn main:app --host 127.0.0.1 --port 8000
```

Then open <http://127.0.0.1:8000/graphql>.

## GraphQL surface

- `login`, `register`, `refresh_token`, `logout`, `me`, `my_profile`,
  `update_my_profile`
- `google_papu_login`
- Generic allowlisted CRUD: `table`, `record`, `create_record`,
  `update_record`, `delete_record`, `bulk_create`
- BI: `platform_summary`, `bi_app_access_summary`,
  `bi_user_access_summary`, `bi_permission_usage`, `bi_audit_daily`,
  `refresh_bi`

The generic CRUD only exposes tables in `registry.py` and never exposes
encrypted credential columns.

## Deploy

The Kubernetes manifests live in `k8s/01-USR-BACKEND/`.

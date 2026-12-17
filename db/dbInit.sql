-- =============================================================================
--  nai-usr  |  NervyAI central user database
-- =============================================================================
--  Purpose
--    Single source of truth for people, user accounts, applications, roles,
--    permissions and audit events across the NervyAI organization.
--
--  Design
--    * PostgreSQL-first, but every entity has a stable UUID or text code so
--      other SQL and NoSQL databases can reference it without depending on
--      serial numbers.
--    * Schemas are separated by responsibility:
--        ref       reference / catalog data
--        geo       optional GADM boundary data (PostGIS)
--        identity  people and accounts (credentials, wallet, JAM nonce)
--        access    applications, roles, permissions and grants
--        audit     append-only event log (TimescaleDB when available)
--        api       read-only views for other services and databases
--    * Access is app-scoped. A role can be global or owned by one app, and a
--      permission can be global or owned by one app.
--    * Three coarse account kinds:
--        papu   absolute control (bypasses permission checks)
--        admin  manager of one or more services/apps
--        user   basic access to the apps granted to them
--      Fine-grained authorization lives in the access schema.
--    * Encrypted secrets are BYTEA. The Rust services own encryption,
--      key derivation and wallet generation. This database never stores a
--      plaintext mnemonic or password.
--
--  Run
--    createdb "nai-usr"
--    psql -v ON_ERROR_STOP=1 -d "nai-usr" -f db/dbInit.sql
--
--  The script is idempotent for table/index/seed creation. It is intended for
--  a fresh database; it does not migrate an existing incompatible schema.
-- =============================================================================


-- =============================================================================
--  1. EXTENSIONS
-- =============================================================================
-- Keep extension objects (PostGIS types, Timescale functions) resolvable even
-- when this script is executed with a customized search_path.
SET search_path = public;

CREATE EXTENSION IF NOT EXISTS pg_trgm;    -- fuzzy name/email search
CREATE EXTENSION IF NOT EXISTS postgis;    -- optional GADM boundary data


-- =============================================================================
--  2. SCHEMAS
-- =============================================================================
CREATE SCHEMA IF NOT EXISTS common;
CREATE SCHEMA IF NOT EXISTS ref;
CREATE SCHEMA IF NOT EXISTS geo;
CREATE SCHEMA IF NOT EXISTS identity;
CREATE SCHEMA IF NOT EXISTS access;
CREATE SCHEMA IF NOT EXISTS audit;
CREATE SCHEMA IF NOT EXISTS api;
CREATE SCHEMA IF NOT EXISTS bi;


-- =============================================================================
--  3. COMMON UTILITIES
-- =============================================================================
CREATE OR REPLACE FUNCTION common.touch_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    NEW.updated_at := now();
    RETURN NEW;
END;
$$;

COMMENT ON FUNCTION common.touch_updated_at() IS
    'BEFORE UPDATE trigger helper that maintains an updated_at column.';


-- =============================================================================
--  4. REFERENCE DATA
-- =============================================================================
CREATE TABLE IF NOT EXISTS ref.account_provider (
    id          smallint    GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    code        text        NOT NULL UNIQUE
                            CHECK (code = lower(code) AND code ~ '^[a-z][a-z0-9_-]{0,31}$'),
    name        text        NOT NULL,
    is_active   boolean     NOT NULL DEFAULT true,
    created_at  timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE ref.account_provider IS
    'External or local authentication providers (local, google, github, ...).';

CREATE TABLE IF NOT EXISTS ref.identification_type (
    id              smallint    GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    country_code    text        NOT NULL
                                CHECK (country_code ~ '^[A-Z]{2}$'),
    code            text        NOT NULL
                                CHECK (code = upper(code) AND code ~ '^[A-Z0-9_]{2,16}$'),
    name            text        NOT NULL,
    min_length      smallint    NOT NULL DEFAULT 1 CHECK (min_length > 0),
    max_length      smallint    CHECK (max_length IS NULL OR max_length >= min_length),
    is_numeric      boolean     NOT NULL DEFAULT true,
    regex           text,
    is_active       boolean     NOT NULL DEFAULT true,
    created_at      timestamptz NOT NULL DEFAULT now(),

    CONSTRAINT identification_type_country_code_uq UNIQUE (country_code, code),
    CONSTRAINT identification_type_country_name_uq UNIQUE (country_code, name)
);

COMMENT ON TABLE ref.identification_type IS
    'Document types per country (DNI, passport, tax id, ...) with validation rules.';


-- =============================================================================
--  5. GEOGRAPHY (optional GADM reference data)
-- =============================================================================
--  This preserves the GADM boundary dataset that already existed in the
--  project, renamed to snake_case English column names. Rows are optional:
--  identity.person can leave the place columns NULL.
CREATE TABLE IF NOT EXISTS geo.boundary (
    gadm_id         integer     PRIMARY KEY,

    gid_0           varchar(5),
    name_0          varchar(100),
    varname_0       varchar(150),

    gid_1           varchar(20),
    name_1          varchar(100),
    varname_1       text,
    nl_name_1       varchar(150),
    iso_1           varchar(20),
    hasc_1          varchar(20),
    cc_1            varchar(20),
    type_1          varchar(50),
    engtype_1       varchar(50),
    validfr_1       varchar(20),

    gid_2           varchar(20),
    name_2          varchar(100),
    varname_2       text,
    nl_name_2       varchar(150),
    hasc_2          varchar(20),
    cc_2            varchar(20),
    type_2          varchar(50),
    engtype_2       varchar(50),
    validfr_2       varchar(20),

    gid_3           varchar(20),
    name_3          varchar(100),
    varname_3       text,
    nl_name_3       varchar(150),
    hasc_3          varchar(20),
    cc_3            varchar(20),
    type_3          varchar(50),
    engtype_3       varchar(50),
    validfr_3       varchar(20),

    gid_4           varchar(20),
    name_4          varchar(100),
    type_4          varchar(50),
    engtype_4       varchar(50),

    gid_5           varchar(20),
    name_5          varchar(100),
    type_5          varchar(50),
    engtype_5       varchar(50),

    sovereign       varchar(100),
    governed_by     varchar(100),
    disputed_by     text,
    region          varchar(100),
    continent       varchar(50),
    country         varchar(100),

    shape_length    double precision,
    shape_area      double precision,
    geom            geometry(MultiPolygon, 4326)
);

COMMENT ON TABLE geo.boundary IS
    'GADM administrative boundaries. Optional reference data for person places.';

CREATE INDEX IF NOT EXISTS boundary_name_0_idx ON geo.boundary (name_0);
CREATE INDEX IF NOT EXISTS boundary_name_1_idx ON geo.boundary (name_1);
CREATE INDEX IF NOT EXISTS boundary_name_2_idx ON geo.boundary (name_2);
CREATE INDEX IF NOT EXISTS boundary_name_3_idx ON geo.boundary (name_3);
CREATE INDEX IF NOT EXISTS boundary_country_idx ON geo.boundary (country);
CREATE INDEX IF NOT EXISTS boundary_geom_gist_idx ON geo.boundary USING gist (geom);


-- =============================================================================
--  6. IDENTITY
-- =============================================================================
CREATE TABLE IF NOT EXISTS identity.person (
    id                      uuid        PRIMARY KEY DEFAULT gen_random_uuid(),

    given_name              text        NOT NULL CHECK (btrim(given_name) <> ''),
    middle_name             text,
    family_name             text        NOT NULL CHECK (btrim(family_name) <> ''),
    second_family_name      text,
    display_name            text        GENERATED ALWAYS AS (
                                btrim(
                                    given_name
                                    || coalesce(' ' || middle_name, '')
                                    || ' ' || family_name
                                    || coalesce(' ' || second_family_name, '')
                                )
                            ) STORED,

    birth_date              date        CHECK (birth_date >= DATE '1900-01-01'),

    identification_type_id  smallint    REFERENCES ref.identification_type(id) ON DELETE RESTRICT,
    identification_number   text,
    birth_place_gadm_id     integer     REFERENCES geo.boundary(gadm_id) ON DELETE SET NULL,
    residence_place_gadm_id integer     REFERENCES geo.boundary(gadm_id) ON DELETE SET NULL,

    is_active               boolean     NOT NULL DEFAULT true,
    created_at              timestamptz NOT NULL DEFAULT now(),
    updated_at              timestamptz NOT NULL DEFAULT now(),

    CONSTRAINT person_identification_pair
        CHECK ((identification_type_id IS NULL) = (identification_number IS NULL))
);

COMMENT ON TABLE identity.person IS
    'Natural person profile. One person can own exactly one user account.';

CREATE UNIQUE INDEX IF NOT EXISTS person_identification_uq
    ON identity.person (identification_type_id, identification_number)
    WHERE identification_number IS NOT NULL;

CREATE INDEX IF NOT EXISTS person_display_name_trgm_idx
    ON identity.person USING gin (display_name gin_trgm_ops);

CREATE INDEX IF NOT EXISTS person_identification_number_idx
    ON identity.person (identification_number)
    WHERE identification_number IS NOT NULL;

CREATE INDEX IF NOT EXISTS person_active_idx
    ON identity.person (is_active)
    WHERE is_active;


CREATE TABLE IF NOT EXISTS identity.user_account (
    id                      uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
    person_id               uuid        NOT NULL UNIQUE
                                        REFERENCES identity.person(id) ON DELETE RESTRICT,

    username                text        NOT NULL UNIQUE
                                        CHECK (username = lower(username)
                                               AND username ~ '^[a-z0-9._-]{3,32}$'),
    email                   text        NOT NULL UNIQUE
                                        CHECK (email = lower(email)
                                               AND email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'),

    -- Coarse tier. Fine-grained authorization is in the access schema.
    kind                    text        NOT NULL DEFAULT 'user'
                                        CHECK (kind IN ('papu', 'admin', 'user')),

    account_provider_id     smallint    REFERENCES ref.account_provider(id) ON DELETE SET NULL,
    provider_subject        text,

    -- Rust services produce these values with Argon2id + AES-256-GCM.
    password_enc            bytea,
    password_salt           text,
    wallet_address          text        NOT NULL UNIQUE
                                        CHECK (wallet_address = btrim(wallet_address)
                                               AND length(wallet_address) BETWEEN 32 AND 128),
    wallet_phrase_enc       bytea       NOT NULL,
    wallet_seed_enc         bytea,
    wallet_pair_enc         bytea,
    crypto_suite            text        NOT NULL DEFAULT 'argon2id-aes256gcm-sr25519'
                                        CHECK (btrim(crypto_suite) <> ''),

    -- JAM replay protection / on-chain account nonce.
    jam_nonce               bigint      NOT NULL DEFAULT 0 CHECK (jam_nonce >= 0),

    email_verified          boolean     NOT NULL DEFAULT false,
    avatar_url              text,
    is_active               boolean     NOT NULL DEFAULT true,
    last_access_at          timestamptz,
    created_at              timestamptz NOT NULL DEFAULT now(),
    updated_at              timestamptz NOT NULL DEFAULT now(),

    CONSTRAINT user_password_pair
        CHECK ((password_enc IS NULL) = (password_salt IS NULL)),
    CONSTRAINT user_password_salt_length
        CHECK (password_salt IS NULL OR length(password_salt) BETWEEN 16 AND 128),
    CONSTRAINT user_provider_subject_requires_provider
        CHECK (provider_subject IS NULL OR account_provider_id IS NOT NULL)
);

COMMENT ON TABLE identity.user_account IS
    'Login account. Encrypted secrets are produced and consumed by rust_services.';
COMMENT ON COLUMN identity.user_account.kind IS
    'papu = absolute control, admin = service manager, user = basic access.';
COMMENT ON COLUMN identity.user_account.wallet_address IS
    'Public SS58 / JAM wallet address. Safe to share.';
COMMENT ON COLUMN identity.user_account.wallet_phrase_enc IS
    'AES-256-GCM ciphertext of the BIP-39 mnemonic. Never store plaintext.';
COMMENT ON COLUMN identity.user_account.jam_nonce IS
    'Monotonic nonce used by signed JAM payloads to prevent replay.';

CREATE UNIQUE INDEX IF NOT EXISTS user_provider_subject_uq
    ON identity.user_account (account_provider_id, provider_subject)
    WHERE provider_subject IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS user_password_salt_uq
    ON identity.user_account (password_salt)
    WHERE password_salt IS NOT NULL;

CREATE INDEX IF NOT EXISTS user_kind_idx
    ON identity.user_account (kind, is_active);

CREATE INDEX IF NOT EXISTS user_active_idx
    ON identity.user_account (is_active)
    WHERE is_active;


-- =============================================================================
--  7. ACCESS CONTROL
-- =============================================================================
CREATE TABLE IF NOT EXISTS access.app (
    id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
    code        text        NOT NULL UNIQUE
                            CHECK (code = lower(code) AND code ~ '^[a-z][a-z0-9_-]{1,62}$'),
    name        text        NOT NULL,
    description text,
    category    text,
    base_url    text        CHECK (base_url IS NULL OR base_url ~ '^https?://'),
    icon_url    text,
    is_active   boolean     NOT NULL DEFAULT true,
    metadata    jsonb       NOT NULL DEFAULT '{}'::jsonb
                            CHECK (jsonb_typeof(metadata) = 'object'),
    created_at  timestamptz NOT NULL DEFAULT now(),
    updated_at  timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE access.app IS
    'Every service or application that consumes nai-usr (books, mbooks, ticketing, ...).';

CREATE INDEX IF NOT EXISTS app_category_idx ON access.app (category);
CREATE INDEX IF NOT EXISTS app_active_idx ON access.app (is_active) WHERE is_active;


CREATE TABLE IF NOT EXISTS access.permission (
    id          bigint      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    app_id      uuid        REFERENCES access.app(id) ON DELETE CASCADE,
    code        text        NOT NULL UNIQUE
                            CHECK (code = lower(code) AND code ~ '^[a-z][a-z0-9_.:-]*$'),
    resource    text        NOT NULL CHECK (resource ~ '^[a-z][a-z0-9_.-]*$'),
    action      text        NOT NULL CHECK (action ~ '^[a-z][a-z0-9_.-]*$'),
    name        text        NOT NULL,
    description text,
    is_active   boolean     NOT NULL DEFAULT true,
    created_at  timestamptz NOT NULL DEFAULT now(),

    CONSTRAINT permission_app_resource_action_uq
        UNIQUE NULLS NOT DISTINCT (app_id, resource, action)
);

COMMENT ON TABLE access.permission IS
    'A capability. app_id NULL = global capability, otherwise owned by one app.';
COMMENT ON COLUMN access.permission.code IS
    'Stable external code, e.g. system:app:access or books:book:read.';

CREATE INDEX IF NOT EXISTS permission_app_idx ON access.permission (app_id);


CREATE TABLE IF NOT EXISTS access.role (
    id            bigint      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    app_id        uuid        REFERENCES access.app(id) ON DELETE CASCADE,
    code          text        NOT NULL
                              CHECK (code = lower(code) AND code ~ '^[a-z][a-z0-9_.-]*$'),
    name          text        NOT NULL,
    description   text,
    rank          smallint    NOT NULL DEFAULT 100 CHECK (rank >= 0),
    is_system     boolean     NOT NULL DEFAULT false,
    is_superuser  boolean     NOT NULL DEFAULT false,
    is_active     boolean     NOT NULL DEFAULT true,
    created_at    timestamptz NOT NULL DEFAULT now(),

    CONSTRAINT role_app_code_uq UNIQUE NULLS NOT DISTINCT (app_id, code)
);

COMMENT ON TABLE access.role IS
    'A role. app_id NULL = global role, otherwise scoped to one app.';
COMMENT ON COLUMN access.role.rank IS
    'Lower rank = more authority (0 = papu). Matches the Rust RoleConfig ordering.';

CREATE INDEX IF NOT EXISTS role_app_idx ON access.role (app_id);
CREATE INDEX IF NOT EXISTS role_rank_idx ON access.role (rank);


CREATE TABLE IF NOT EXISTS access.role_permission (
    role_id        bigint      NOT NULL REFERENCES access.role(id) ON DELETE CASCADE,
    permission_id  bigint      NOT NULL REFERENCES access.permission(id) ON DELETE CASCADE,
    created_at     timestamptz NOT NULL DEFAULT now(),

    PRIMARY KEY (role_id, permission_id)
);

CREATE INDEX IF NOT EXISTS role_permission_permission_idx
    ON access.role_permission (permission_id);


CREATE TABLE IF NOT EXISTS access.user_role (
    id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id     uuid        NOT NULL REFERENCES identity.user_account(id) ON DELETE CASCADE,
    role_id     bigint      NOT NULL REFERENCES access.role(id) ON DELETE CASCADE,
    app_id      uuid        REFERENCES access.app(id) ON DELETE CASCADE,
    granted_by  uuid        REFERENCES identity.user_account(id) ON DELETE SET NULL,
    granted_at  timestamptz NOT NULL DEFAULT now(),
    expires_at  timestamptz,
    revoked_at  timestamptz,

    CONSTRAINT user_role_expiry_after_grant
        CHECK (expires_at IS NULL OR expires_at > granted_at)
);

COMMENT ON TABLE access.user_role IS
    'Role assignment. app_id scopes a global role to one app; an app-owned role forces its own app_id.';

CREATE UNIQUE INDEX IF NOT EXISTS user_role_active_uq
    ON access.user_role (user_id, role_id, app_id) NULLS NOT DISTINCT
    WHERE revoked_at IS NULL;

CREATE INDEX IF NOT EXISTS user_role_user_idx
    ON access.user_role (user_id, app_id)
    WHERE revoked_at IS NULL;

CREATE INDEX IF NOT EXISTS user_role_role_idx
    ON access.user_role (role_id)
    WHERE revoked_at IS NULL;


CREATE TABLE IF NOT EXISTS access.user_permission (
    id             uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id        uuid        NOT NULL REFERENCES identity.user_account(id) ON DELETE CASCADE,
    permission_id  bigint      NOT NULL REFERENCES access.permission(id) ON DELETE CASCADE,
    app_id         uuid        REFERENCES access.app(id) ON DELETE CASCADE,
    effect         text        NOT NULL DEFAULT 'allow'
                               CHECK (effect IN ('allow', 'deny')),
    granted_by     uuid        REFERENCES identity.user_account(id) ON DELETE SET NULL,
    granted_at     timestamptz NOT NULL DEFAULT now(),
    expires_at     timestamptz,
    revoked_at     timestamptz,

    CONSTRAINT user_permission_expiry_after_grant
        CHECK (expires_at IS NULL OR expires_at > granted_at)
);

COMMENT ON TABLE access.user_permission IS
    'Direct per-user allow/deny override. Deny wins over role-derived permissions.';

CREATE UNIQUE INDEX IF NOT EXISTS user_permission_active_uq
    ON access.user_permission (user_id, permission_id, app_id, effect) NULLS NOT DISTINCT
    WHERE revoked_at IS NULL;

CREATE INDEX IF NOT EXISTS user_permission_user_idx
    ON access.user_permission (user_id, app_id)
    WHERE revoked_at IS NULL;


-- =============================================================================
--  8. AUDIT (TimescaleDB hypertable when the extension is available)
-- =============================================================================
CREATE TABLE IF NOT EXISTS audit.event (
    occurred_at     timestamptz NOT NULL DEFAULT now(),
    id              uuid        NOT NULL DEFAULT gen_random_uuid(),

    actor_user_id   uuid        REFERENCES identity.user_account(id) ON DELETE SET NULL,
    app_id          uuid        REFERENCES access.app(id) ON DELETE SET NULL,

    event_type      text        NOT NULL CHECK (btrim(event_type) <> ''),
    severity        text        NOT NULL DEFAULT 'info'
                                CHECK (severity IN ('debug', 'info', 'warning', 'error', 'critical')),

    target_type     text,
    target_id       text,
    ip_address      inet,
    user_agent      text,
    request_id      text,
    metadata        jsonb       NOT NULL DEFAULT '{}'::jsonb
                                CHECK (jsonb_typeof(metadata) = 'object'),

    PRIMARY KEY (occurred_at, id)
);

COMMENT ON TABLE audit.event IS
    'Append-only audit/event log. Converted to a TimescaleDB hypertable when available.';

CREATE INDEX IF NOT EXISTS audit_event_occurred_idx
    ON audit.event (occurred_at DESC);
CREATE INDEX IF NOT EXISTS audit_event_actor_idx
    ON audit.event (actor_user_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS audit_event_app_idx
    ON audit.event (app_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS audit_event_type_idx
    ON audit.event (event_type, occurred_at DESC);
CREATE INDEX IF NOT EXISTS audit_event_metadata_gin_idx
    ON audit.event USING gin (metadata jsonb_path_ops);


CREATE OR REPLACE FUNCTION audit.record(
    p_event_type     text,
    p_actor_user_id  uuid        DEFAULT NULL,
    p_app_id         uuid        DEFAULT NULL,
    p_severity       text        DEFAULT 'info',
    p_target_type    text        DEFAULT NULL,
    p_target_id      text        DEFAULT NULL,
    p_ip_address     inet        DEFAULT NULL,
    p_user_agent     text        DEFAULT NULL,
    p_request_id     text        DEFAULT NULL,
    p_metadata       jsonb       DEFAULT '{}'::jsonb
)
RETURNS uuid
LANGUAGE sql
AS $$
    INSERT INTO audit.event (
        event_type, actor_user_id, app_id, severity, target_type, target_id,
        ip_address, user_agent, request_id, metadata
    )
    VALUES (
        p_event_type, p_actor_user_id, p_app_id, p_severity, p_target_type, p_target_id,
        p_ip_address, p_user_agent, p_request_id, p_metadata
    )
    RETURNING id;
$$;

COMMENT ON FUNCTION audit.record(text, uuid, uuid, text, text, text, inet, text, text, jsonb) IS
    'Convenience writer for audit.event. Returns the generated event id.';


-- =============================================================================
--  9. VALIDATION AND MAINTENANCE TRIGGERS
-- =============================================================================
CREATE OR REPLACE FUNCTION identity.validate_person()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
    v_regex       text;
    v_name        text;
    v_min_length  smallint;
    v_max_length  smallint;
    v_is_numeric  boolean;
BEGIN
    IF NEW.birth_date IS NOT NULL AND NEW.birth_date > CURRENT_DATE THEN
        RAISE EXCEPTION 'birth_date % cannot be in the future', NEW.birth_date;
    END IF;

    IF NEW.identification_type_id IS NULL THEN
        RETURN NEW;
    END IF;

    SELECT regex, name, min_length, max_length, is_numeric
      INTO v_regex, v_name, v_min_length, v_max_length, v_is_numeric
      FROM ref.identification_type
     WHERE id = NEW.identification_type_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'identification_type_id % does not exist', NEW.identification_type_id;
    END IF;

    IF length(NEW.identification_number) < v_min_length
       OR (v_max_length IS NOT NULL AND length(NEW.identification_number) > v_max_length) THEN
        RAISE EXCEPTION
            'Identification number for % must have between % and % characters',
            v_name, v_min_length, coalesce(v_max_length, v_min_length);
    END IF;

    IF v_is_numeric AND NEW.identification_number !~ '^[0-9]+$' THEN
        RAISE EXCEPTION 'Identification number for % must be numeric', v_name;
    END IF;

    IF v_regex IS NOT NULL AND NEW.identification_number !~ v_regex THEN
        RAISE EXCEPTION
            'Identification number % is invalid for %. Expected pattern: %',
            NEW.identification_number, v_name, v_regex;
    END IF;

    RETURN NEW;
END;
$$;


CREATE OR REPLACE FUNCTION access.validate_role_permission()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
    v_role_app  uuid;
    v_perm_app  uuid;
BEGIN
    SELECT app_id INTO v_role_app FROM access.role WHERE id = NEW.role_id;
    SELECT app_id INTO v_perm_app FROM access.permission WHERE id = NEW.permission_id;

    IF v_role_app IS NOT NULL AND v_perm_app IS NOT NULL AND v_role_app <> v_perm_app THEN
        RAISE EXCEPTION
            'Role % and permission % belong to different apps',
            NEW.role_id, NEW.permission_id;
    END IF;

    RETURN NEW;
END;
$$;


CREATE OR REPLACE FUNCTION access.normalize_user_role()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
    v_role_app  uuid;
BEGIN
    SELECT app_id INTO v_role_app FROM access.role WHERE id = NEW.role_id;

    IF v_role_app IS NOT NULL THEN
        IF NEW.app_id IS NULL THEN
            NEW.app_id := v_role_app;
        ELSIF NEW.app_id <> v_role_app THEN
            RAISE EXCEPTION
                'Role % belongs to app %, not %',
                NEW.role_id, v_role_app, NEW.app_id;
        END IF;
    END IF;

    RETURN NEW;
END;
$$;


DROP TRIGGER IF EXISTS person_touch_updated_at ON identity.person;
CREATE TRIGGER person_touch_updated_at
    BEFORE UPDATE ON identity.person
    FOR EACH ROW EXECUTE FUNCTION common.touch_updated_at();

DROP TRIGGER IF EXISTS person_validate ON identity.person;
CREATE TRIGGER person_validate
    BEFORE INSERT OR UPDATE ON identity.person
    FOR EACH ROW EXECUTE FUNCTION identity.validate_person();

DROP TRIGGER IF EXISTS user_account_touch_updated_at ON identity.user_account;
CREATE TRIGGER user_account_touch_updated_at
    BEFORE UPDATE ON identity.user_account
    FOR EACH ROW EXECUTE FUNCTION common.touch_updated_at();

DROP TRIGGER IF EXISTS app_touch_updated_at ON access.app;
CREATE TRIGGER app_touch_updated_at
    BEFORE UPDATE ON access.app
    FOR EACH ROW EXECUTE FUNCTION common.touch_updated_at();

DROP TRIGGER IF EXISTS role_permission_validate ON access.role_permission;
CREATE TRIGGER role_permission_validate
    BEFORE INSERT OR UPDATE ON access.role_permission
    FOR EACH ROW EXECUTE FUNCTION access.validate_role_permission();

DROP TRIGGER IF EXISTS user_role_normalize ON access.user_role;
CREATE TRIGGER user_role_normalize
    BEFORE INSERT OR UPDATE ON access.user_role
    FOR EACH ROW EXECUTE FUNCTION access.normalize_user_role();


-- =============================================================================
--  10. AUTHORIZATION FUNCTION
-- =============================================================================
CREATE OR REPLACE FUNCTION access.has_permission(
    p_user_id         uuid,
    p_permission_code text,
    p_app_id          uuid DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
    v_kind    text;
    v_active  boolean;
BEGIN
    SELECT kind, is_active INTO v_kind, v_active
      FROM identity.user_account
     WHERE id = p_user_id;

    IF NOT FOUND OR NOT v_active THEN
        RETURN false;
    END IF;

    -- Absolute control.
    IF v_kind = 'papu' THEN
        RETURN true;
    END IF;

    -- Explicit deny always wins.
    IF EXISTS (
        SELECT 1
          FROM access.user_permission up
          JOIN access.permission p ON p.id = up.permission_id
         WHERE up.user_id = p_user_id
           AND p.code = p_permission_code
           AND up.effect = 'deny'
           AND up.revoked_at IS NULL
           AND (up.expires_at IS NULL OR up.expires_at > now())
           AND (p_app_id IS NULL OR up.app_id IS NULL OR up.app_id = p_app_id)
    ) THEN
        RETURN false;
    END IF;

    -- Explicit allow.
    IF EXISTS (
        SELECT 1
          FROM access.user_permission up
          JOIN access.permission p ON p.id = up.permission_id
         WHERE up.user_id = p_user_id
           AND p.code = p_permission_code
           AND up.effect = 'allow'
           AND up.revoked_at IS NULL
           AND (up.expires_at IS NULL OR up.expires_at > now())
           AND (p_app_id IS NULL OR up.app_id IS NULL OR up.app_id = p_app_id)
    ) THEN
        RETURN true;
    END IF;

    -- Role-derived permission.
    RETURN EXISTS (
        SELECT 1
          FROM access.user_role ur
          JOIN access.role r ON r.id = ur.role_id
          JOIN access.role_permission rp ON rp.role_id = r.id
          JOIN access.permission p ON p.id = rp.permission_id
         WHERE ur.user_id = p_user_id
           AND ur.revoked_at IS NULL
           AND (ur.expires_at IS NULL OR ur.expires_at > now())
           AND r.is_active
           AND p.is_active
           AND p.code = p_permission_code
           AND (p_app_id IS NULL OR p.app_id IS NULL OR p.app_id = p_app_id)
           AND (p_app_id IS NULL OR ur.app_id IS NULL OR ur.app_id = p_app_id)
           AND (ur.app_id IS NULL OR p.app_id IS NULL OR p.app_id = ur.app_id)
    );
END;
$$;

COMMENT ON FUNCTION access.has_permission(uuid, text, uuid) IS
    'Resolves papu bypass, explicit deny, explicit allow and role-derived permissions.';


-- =============================================================================
--  11. SEED DATA
-- =============================================================================
INSERT INTO ref.account_provider (code, name, is_active) VALUES
    ('local',    'Local account', true),
    ('google',   'Google',        true),
    ('facebook', 'Facebook',      true),
    ('x',        'X',             true),
    ('github',   'GitHub',        true)
ON CONFLICT (code) DO UPDATE
SET name = EXCLUDED.name,
    is_active = EXCLUDED.is_active;


INSERT INTO ref.identification_type
    (country_code, code, name, min_length, max_length, is_numeric, regex, is_active)
VALUES
    ('PE', 'DNI',      'National Identity Document', 8, 8, true,  '^[0-9]{8}$',      true),
    ('PE', 'PASSPORT', 'Passport',                    6, 9, false, '^[A-Z0-9]{6,9}$', true)
ON CONFLICT (country_code, code) DO UPDATE
SET name       = EXCLUDED.name,
    min_length = EXCLUDED.min_length,
    max_length = EXCLUDED.max_length,
    is_numeric = EXCLUDED.is_numeric,
    regex      = EXCLUDED.regex,
    is_active  = EXCLUDED.is_active;


INSERT INTO access.app (code, name, description, category, base_url, is_active) VALUES
    ('nervyai',   'NervyAI',       'Organization portal and identity hub.', 'portal',          'https://nervyai.xyz',          true),
    ('books',     'Books',         'Library application.',                 'library',         'https://books.nervyai.xyz',    true),
    ('mbooks',    'Books Manager', 'Library management application.',      'library_manager', 'https://mbooks.nervyai.xyz',   true),
    ('ticketing', 'Ticketing',     'Support and event ticketing.',          'ticketing',       NULL,                           true),
    ('bi',        'Business Intelligence', 'BI, dashboards and analytics consumers.', 'analytics', NULL,                     true)
ON CONFLICT (code) DO UPDATE
SET name        = EXCLUDED.name,
    description = EXCLUDED.description,
    category    = EXCLUDED.category,
    base_url    = EXCLUDED.base_url,
    is_active   = EXCLUDED.is_active;


-- Global capabilities. Their app scope comes from access.user_role.app_id.
INSERT INTO access.permission (app_id, code, resource, action, name, description, is_active) VALUES
    (NULL, 'system:app:access',  'app',  'access', 'Access an application',  'Grants access to the app in the assignment scope.', true),
    (NULL, 'system:app:manage',  'app',  'manage', 'Manage an application',  'Administers the app in the assignment scope.',      true),
    (NULL, 'system:user:read',   'user', 'read',   'Read users',             'Reads user accounts and profiles.',                  true),
    (NULL, 'system:user:manage', 'user', 'manage', 'Manage users',           'Creates, updates and disables user accounts.',       true),
    (NULL, 'system:role:read',   'role', 'read',   'Read roles',             'Reads roles and permission assignments.',            true),
    (NULL, 'system:role:manage', 'role', 'manage', 'Manage roles',           'Creates roles and grants permissions.',              true),
    (NULL, 'system:audit:read',  'audit','read',   'Read audit events',      'Reads the audit event log.',                         true)
ON CONFLICT (code) DO UPDATE
SET app_id      = EXCLUDED.app_id,
    resource    = EXCLUDED.resource,
    action      = EXCLUDED.action,
    name        = EXCLUDED.name,
    description = EXCLUDED.description,
    is_active   = EXCLUDED.is_active;


-- App-owned permissions.
INSERT INTO access.permission (app_id, code, resource, action, name, description, is_active)
SELECT a.id, v.code, v.resource, v.action, v.name, v.description, true
FROM (
    VALUES
        ('books',     'books:app:access',        'app',   'access', 'Books access',          'Access the Books app.'),
        ('books',     'books:app:manage',        'app',   'manage', 'Books administration',  'Manage the Books app.'),
        ('books',     'books:book:read',         'book',  'read',   'Read books',            'Read books and library metadata.'),
        ('books',     'books:book:write',        'book',  'write',  'Write books',           'Create and edit books.'),

        ('mbooks',    'mbooks:app:access',       'app',   'access', 'Books Manager access',  'Access the Books Manager app.'),
        ('mbooks',    'mbooks:app:manage',       'app',   'manage', 'Books Manager admin',   'Manage the Books Manager app.'),
        ('mbooks',    'mbooks:book:manage',      'book',  'manage', 'Manage books',          'Manage the library catalog.'),
        ('mbooks',    'mbooks:inventory:manage', 'inventory', 'manage', 'Manage inventory',  'Manage library inventory.'),

        ('ticketing', 'ticketing:app:access',    'app',   'access', 'Ticketing access',      'Access the Ticketing app.'),
        ('ticketing', 'ticketing:app:manage',    'app',   'manage', 'Ticketing admin',       'Manage the Ticketing app.'),
        ('ticketing', 'ticketing:ticket:read',   'ticket','read',   'Read tickets',          'Read tickets.'),
        ('ticketing', 'ticketing:ticket:issue',  'ticket','issue',  'Issue tickets',         'Create and issue tickets.'),
        ('ticketing', 'ticketing:ticket:manage', 'ticket','manage', 'Manage tickets',        'Manage the full ticket lifecycle.'),

        ('nervyai',   'nervyai:app:access',      'app',   'access', 'NervyAI access',        'Access the NervyAI portal.'),
        ('nervyai',   'nervyai:app:manage',      'app',   'manage', 'NervyAI admin',         'Manage the NervyAI portal.'),

        ('bi',        'bi:app:access',           'app',   'access', 'BI access',             'Access the BI workspace.'),
        ('bi',        'bi:dashboard:read',       'dashboard', 'read', 'Read dashboards',    'Read dashboards and reports.'),
        ('bi',        'bi:audit:read',           'audit', 'read',   'Read audit analytics',  'Read audit analytics and daily aggregates.')
) AS v(app_code, code, resource, action, name, description)
JOIN access.app a ON a.code = v.app_code
ON CONFLICT (code) DO UPDATE
SET app_id      = EXCLUDED.app_id,
    resource    = EXCLUDED.resource,
    action      = EXCLUDED.action,
    name        = EXCLUDED.name,
    description = EXCLUDED.description,
    is_active   = EXCLUDED.is_active;


-- Global roles.
INSERT INTO access.role
    (app_id, code, name, description, rank, is_system, is_superuser, is_active)
VALUES
    (NULL, 'papu',  'Papu',  'Absolute control. Bypasses permission checks.', 0,   true, true,  true),
    (NULL, 'admin', 'Admin', 'Organization or service manager.',             10,  true, false, true),
    (NULL, 'user',  'User',  'Basic authenticated user.',                    100, true, false, true)
ON CONFLICT ON CONSTRAINT role_app_code_uq DO UPDATE
SET name         = EXCLUDED.name,
    description  = EXCLUDED.description,
    rank         = EXCLUDED.rank,
    is_system    = EXCLUDED.is_system,
    is_superuser = EXCLUDED.is_superuser,
    is_active    = EXCLUDED.is_active;


-- App-owned roles.
INSERT INTO access.role
    (app_id, code, name, description, rank, is_system, is_superuser, is_active)
SELECT a.id, v.code, v.name, v.description, v.rank, false, false, true
FROM (
    VALUES
        ('books',     'librarian', 'Librarian',       'Manages the library catalog.',       20),
        ('books',     'reader',    'Reader',          'Browses and reads the library.',     100),
        ('mbooks',    'manager',   'Manager',         'Manages the Books Manager app.',     20),
        ('mbooks',    'staff',     'Staff',           'Operates the library catalog.',      50),
        ('ticketing', 'manager',   'Manager',         'Manages the ticketing service.',     20),
        ('ticketing', 'agent',     'Agent',           'Issues and handles tickets.',        50),
        ('ticketing', 'viewer',    'Viewer',          'Reads tickets.',                     100),
        ('nervyai',   'admin',     'Portal Admin',    'Manages the NervyAI portal.',        20),
        ('nervyai',   'member',    'Portal Member',   'Accesses the NervyAI portal.',      100),
        ('bi',        'analyst',   'BI Analyst',      'Builds and reads dashboards and audit analytics.', 50),
        ('bi',        'viewer',    'BI Viewer',       'Reads dashboards and reports.',     100)
) AS v(app_code, code, name, description, rank)
JOIN access.app a ON a.code = v.app_code
ON CONFLICT ON CONSTRAINT role_app_code_uq DO UPDATE
SET name        = EXCLUDED.name,
    description = EXCLUDED.description,
    rank        = EXCLUDED.rank,
    is_active   = EXCLUDED.is_active;


-- Role -> permission grants.
WITH grants(app_code, role_code, permission_code) AS (
    VALUES
        -- Global admin: can access and manage any app it is scoped to.
        (NULL, 'admin', 'system:app:access'),
        (NULL, 'admin', 'system:app:manage'),
        (NULL, 'admin', 'system:user:read'),
        (NULL, 'admin', 'system:role:read'),

        -- Global user: basic access to any app it is scoped to.
        (NULL, 'user', 'system:app:access'),

        -- Books
        ('books', 'librarian', 'books:app:access'),
        ('books', 'librarian', 'books:book:read'),
        ('books', 'librarian', 'books:book:write'),
        ('books', 'reader',    'books:app:access'),
        ('books', 'reader',    'books:book:read'),

        -- Books Manager
        ('mbooks', 'manager', 'mbooks:app:access'),
        ('mbooks', 'manager', 'mbooks:app:manage'),
        ('mbooks', 'manager', 'mbooks:book:manage'),
        ('mbooks', 'manager', 'mbooks:inventory:manage'),
        ('mbooks', 'staff',   'mbooks:app:access'),
        ('mbooks', 'staff',   'mbooks:book:manage'),

        -- Ticketing
        ('ticketing', 'manager', 'ticketing:app:access'),
        ('ticketing', 'manager', 'ticketing:app:manage'),
        ('ticketing', 'manager', 'ticketing:ticket:read'),
        ('ticketing', 'manager', 'ticketing:ticket:issue'),
        ('ticketing', 'manager', 'ticketing:ticket:manage'),
        ('ticketing', 'agent',   'ticketing:app:access'),
        ('ticketing', 'agent',   'ticketing:ticket:read'),
        ('ticketing', 'agent',   'ticketing:ticket:issue'),
        ('ticketing', 'viewer',  'ticketing:app:access'),
        ('ticketing', 'viewer',  'ticketing:ticket:read'),

        -- NervyAI portal
        ('nervyai', 'admin',  'nervyai:app:access'),
        ('nervyai', 'admin',  'nervyai:app:manage'),
        ('nervyai', 'member', 'nervyai:app:access'),

        -- Business Intelligence
        ('bi', 'analyst', 'bi:app:access'),
        ('bi', 'analyst', 'bi:dashboard:read'),
        ('bi', 'analyst', 'bi:audit:read'),
        ('bi', 'analyst', 'system:user:read'),
        ('bi', 'analyst', 'system:audit:read'),
        ('bi', 'viewer',  'bi:app:access'),
        ('bi', 'viewer',  'bi:dashboard:read')
)
INSERT INTO access.role_permission (role_id, permission_id)
SELECT r.id, p.id
FROM grants g
LEFT JOIN access.app a ON a.code = g.app_code
JOIN access.role r
    ON r.code = g.role_code
   AND r.app_id IS NOT DISTINCT FROM a.id
JOIN access.permission p ON p.code = g.permission_code
ON CONFLICT DO NOTHING;


-- =============================================================================
--  12. READ-ONLY API VIEWS
-- =============================================================================
CREATE OR REPLACE VIEW api.user_directory AS
SELECT
    u.id                AS user_id,
    u.username,
    u.email,
    u.kind,
    p.display_name,
    p.given_name,
    p.family_name,
    u.wallet_address,
    u.email_verified,
    u.is_active,
    u.last_access_at,
    u.created_at
FROM identity.user_account u
JOIN identity.person p ON p.id = u.person_id;

COMMENT ON VIEW api.user_directory IS
    'Stable user directory for other services. Never exposes encrypted secrets.';


CREATE OR REPLACE VIEW api.app_directory AS
SELECT
    a.id,
    a.code,
    a.name,
    a.description,
    a.category,
    a.base_url,
    a.is_active,
    count(DISTINCT ur.user_id) FILTER (
        WHERE ur.revoked_at IS NULL
          AND (ur.expires_at IS NULL OR ur.expires_at > now())
    ) AS assigned_user_count
FROM access.app a
LEFT JOIN access.user_role ur ON ur.app_id = a.id
GROUP BY a.id;

COMMENT ON VIEW api.app_directory IS
    'Application catalog with the number of currently assigned users.';


CREATE OR REPLACE VIEW api.permission_catalog AS
SELECT
    p.id,
    a.code AS app_code,
    p.code,
    p.resource,
    p.action,
    p.name,
    p.description,
    p.is_active
FROM access.permission p
LEFT JOIN access.app a ON a.id = p.app_id;

COMMENT ON VIEW api.permission_catalog IS
    'Flat permission catalog. app_code NULL means a global capability.';


CREATE OR REPLACE VIEW api.user_role_assignment AS
SELECT
    ur.id,
    u.id            AS user_id,
    u.username,
    r.code          AS role_code,
    a.code          AS app_code,
    ur.app_id,
    ur.granted_by,
    ur.granted_at,
    ur.expires_at,
    ur.revoked_at
FROM access.user_role ur
JOIN identity.user_account u ON u.id = ur.user_id
JOIN access.role r ON r.id = ur.role_id
LEFT JOIN access.app a ON a.id = ur.app_id;

COMMENT ON VIEW api.user_role_assignment IS
    'Every role assignment, including global assignments where app_code is NULL.';


CREATE OR REPLACE VIEW api.user_app_access AS
SELECT
    u.id            AS user_id,
    u.username,
    a.id            AS app_id,
    a.code          AS app_code,
    a.name          AS app_name,
    array_agg(DISTINCT r.code ORDER BY r.code) AS role_codes,
    min(r.rank)     AS best_rank,
    bool_or(r.is_superuser) AS is_superuser,
    min(ur.granted_at) AS first_granted_at,
    max(ur.expires_at) AS last_expires_at
FROM identity.user_account u
JOIN access.user_role ur
    ON ur.user_id = u.id
   AND ur.revoked_at IS NULL
   AND (ur.expires_at IS NULL OR ur.expires_at > now())
JOIN access.role r ON r.id = ur.role_id AND r.is_active
JOIN access.app a ON a.id = coalesce(ur.app_id, r.app_id)
WHERE u.is_active
GROUP BY u.id, u.username, a.id, a.code, a.name;

COMMENT ON VIEW api.user_app_access IS
    'Active app access per user, aggregated from role assignments.';


CREATE OR REPLACE VIEW api.user_permission_grant AS
SELECT
    u.id            AS user_id,
    u.username,
    coalesce(ur.app_id, r.app_id) AS app_id,
    p.id            AS permission_id,
    p.code          AS permission_code,
    'role'::text    AS source,
    r.code          AS role_code,
    NULL::text      AS effect
FROM identity.user_account u
JOIN access.user_role ur
    ON ur.user_id = u.id
   AND ur.revoked_at IS NULL
   AND (ur.expires_at IS NULL OR ur.expires_at > now())
JOIN access.role r ON r.id = ur.role_id AND r.is_active
JOIN access.role_permission rp ON rp.role_id = r.id
JOIN access.permission p ON p.id = rp.permission_id AND p.is_active
WHERE u.is_active

UNION ALL

SELECT
    u.id,
    u.username,
    up.app_id,
    p.id,
    p.code,
    'direct'::text,
    NULL::text,
    up.effect
FROM identity.user_account u
JOIN access.user_permission up
    ON up.user_id = u.id
   AND up.revoked_at IS NULL
   AND (up.expires_at IS NULL OR up.expires_at > now())
JOIN access.permission p ON p.id = up.permission_id
WHERE u.is_active;

COMMENT ON VIEW api.user_permission_grant IS
    'Raw permission grants (role-derived and direct) for inspection and sync.';


-- =============================================================================
--  13. BUSINESS INTELLIGENCE LAYER
-- =============================================================================
--  Materialized snapshots for dashboards and reports. Refresh them with:
--      SELECT bi.refresh_all();
--  For zero-downtime refreshes, use:
--      REFRESH MATERIALIZED VIEW CONCURRENTLY bi.user_access_summary;
--  (the unique indexes required by CONCURRENTLY are created below).

CREATE MATERIALIZED VIEW IF NOT EXISTS bi.user_access_summary AS
SELECT
    ua.user_id,
    ua.username,
    ua.app_id,
    ua.app_code,
    ua.app_name,
    ua.role_codes,
    ua.best_rank,
    ua.is_superuser,
    count(DISTINCT up.permission_code)
        FILTER (WHERE up.source = 'role')                    AS role_permission_count,
    count(DISTINCT up.permission_code)
        FILTER (WHERE up.source = 'direct' AND up.effect = 'allow') AS direct_allow_count,
    count(DISTINCT up.permission_code)
        FILTER (WHERE up.source = 'direct' AND up.effect = 'deny')  AS direct_deny_count,
    ua.first_granted_at,
    ua.last_expires_at
FROM api.user_app_access ua
LEFT JOIN api.user_permission_grant up
       ON up.user_id = ua.user_id
      AND (up.app_id = ua.app_id OR up.app_id IS NULL)
GROUP BY
    ua.user_id, ua.username, ua.app_id, ua.app_code, ua.app_name,
    ua.role_codes, ua.best_rank, ua.is_superuser,
    ua.first_granted_at, ua.last_expires_at;

COMMENT ON MATERIALIZED VIEW bi.user_access_summary IS
    'One row per active user/app pair with role and permission counts.';

CREATE UNIQUE INDEX IF NOT EXISTS user_access_summary_uq
    ON bi.user_access_summary (user_id, app_id);
CREATE INDEX IF NOT EXISTS user_access_summary_app_idx
    ON bi.user_access_summary (app_id);


CREATE MATERIALIZED VIEW IF NOT EXISTS bi.app_access_summary AS
SELECT
    a.id            AS app_id,
    a.code          AS app_code,
    a.name          AS app_name,
    a.category,
    a.is_active,
    count(DISTINCT ua.user_id)                                  AS users_with_access,
    count(DISTINCT ua.user_id) FILTER (WHERE ua.best_rank <= 20) AS manager_count,
    count(DISTINCT ua.user_id) FILTER (WHERE ua.best_rank > 20)  AS member_count,
    count(DISTINCT p.id)                                       AS permission_count,
    count(DISTINCT r.id)                                       AS role_count
FROM access.app a
LEFT JOIN api.user_app_access ua ON ua.app_id = a.id
LEFT JOIN access.permission p ON p.app_id = a.id
LEFT JOIN access.role r ON r.app_id = a.id
GROUP BY a.id, a.code, a.name, a.category, a.is_active;

COMMENT ON MATERIALIZED VIEW bi.app_access_summary IS
    'One row per app with user, manager, role and permission counts.';

CREATE UNIQUE INDEX IF NOT EXISTS app_access_summary_uq
    ON bi.app_access_summary (app_id);


CREATE MATERIALIZED VIEW IF NOT EXISTS bi.permission_usage AS
SELECT
    p.id            AS permission_id,
    p.code          AS permission_code,
    a.code          AS app_code,
    p.resource,
    p.action,
    p.is_active,
    count(DISTINCT r.id)                                       AS roles_granting,
    count(DISTINCT up.user_id) FILTER (WHERE up.source = 'role') AS users_via_role,
    count(DISTINCT up.user_id)
        FILTER (WHERE up.source = 'direct' AND up.effect = 'allow') AS users_direct_allow,
    count(DISTINCT up.user_id)
        FILTER (WHERE up.source = 'direct' AND up.effect = 'deny')  AS users_direct_deny
FROM access.permission p
LEFT JOIN access.app a ON a.id = p.app_id
LEFT JOIN access.role_permission rp ON rp.permission_id = p.id
LEFT JOIN access.role r ON r.id = rp.role_id
LEFT JOIN api.user_permission_grant up ON up.permission_id = p.id
GROUP BY p.id, a.code;

COMMENT ON MATERIALIZED VIEW bi.permission_usage IS
    'One row per permission with role, user and direct override counts.';

CREATE UNIQUE INDEX IF NOT EXISTS permission_usage_uq
    ON bi.permission_usage (permission_id);


CREATE OR REPLACE FUNCTION bi.refresh_all()
RETURNS void
LANGUAGE plpgsql
AS $$
BEGIN
    EXECUTE 'REFRESH MATERIALIZED VIEW bi.user_access_summary';
    EXECUTE 'REFRESH MATERIALIZED VIEW bi.app_access_summary';
    EXECUTE 'REFRESH MATERIALIZED VIEW bi.permission_usage';
END;
$$;

COMMENT ON FUNCTION bi.refresh_all() IS
    'Refreshes every BI materialized view. Schedule it with pg_cron or the BI tool.';


-- =============================================================================
--  14. TIMESCALEDB (optional, enabled when the extension is available)
-- =============================================================================
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'timescaledb') THEN
        BEGIN
            CREATE EXTENSION IF NOT EXISTS timescaledb;
            PERFORM create_hypertable(
                'audit.event',
                'occurred_at',
                if_not_exists => TRUE,
                migrate_data  => TRUE
            );
        EXCEPTION WHEN OTHERS THEN
            RAISE NOTICE 'TimescaleDB hypertable skipped: %', SQLERRM;
        END;
    END IF;
END;
$$;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'timescaledb')
       AND EXISTS (
            SELECT 1
              FROM timescaledb_information.hypertables
             WHERE hypertable_schema = 'audit'
               AND hypertable_name = 'event'
       ) THEN
        BEGIN
            EXECUTE $sql$
                ALTER TABLE audit.event SET (
                    timescaledb.compress,
                    timescaledb.compress_segmentby = 'app_id,event_type',
                    timescaledb.compress_orderby = 'occurred_at DESC'
                )
            $sql$;

            PERFORM add_compression_policy('audit.event', INTERVAL '30 days', if_not_exists => TRUE);
            PERFORM add_retention_policy('audit.event', INTERVAL '365 days', if_not_exists => TRUE);

            EXECUTE $sql$
                CREATE MATERIALIZED VIEW IF NOT EXISTS audit.event_daily
                WITH (timescaledb.continuous) AS
                SELECT
                    time_bucket('1 day', occurred_at) AS bucket,
                    app_id,
                    event_type,
                    count(*) AS event_count
                FROM audit.event
                GROUP BY bucket, app_id, event_type
                WITH NO DATA
            $sql$;

            PERFORM add_continuous_aggregate_policy(
                'audit.event_daily',
                start_offset      => INTERVAL '30 days',
                end_offset        => INTERVAL '1 hour',
                schedule_interval => INTERVAL '1 hour',
                if_not_exists     => TRUE
            );
        EXCEPTION WHEN OTHERS THEN
            RAISE NOTICE 'TimescaleDB policies skipped: %', SQLERRM;
        END;
    END IF;
END;
$$;


-- -----------------------------------------------------------------------------
--  BI: expose the audit daily aggregate
-- -----------------------------------------------------------------------------
DO $$
BEGIN
    IF to_regclass('audit.event_daily') IS NOT NULL THEN
        EXECUTE $view$
            CREATE OR REPLACE VIEW bi.audit_daily AS
            SELECT bucket::date AS day, app_id, event_type, event_count
            FROM audit.event_daily
        $view$;
    ELSE
        EXECUTE $view$
            CREATE OR REPLACE VIEW bi.audit_daily AS
            SELECT date_trunc('day', occurred_at)::date AS day,
                   app_id,
                   event_type,
                   count(*) AS event_count
            FROM audit.event
            GROUP BY 1, 2, 3
        $view$;
    END IF;
END;
$$;

COMMENT ON VIEW bi.audit_daily IS
    'Daily audit counts. Reads the Timescale continuous aggregate when available.';


-- -----------------------------------------------------------------------------
--  BI: read-only group role
-- -----------------------------------------------------------------------------
--  nai_reader is a NOLOGIN group role. Give it to a BI login, for example:
--      CREATE ROLE metabase LOGIN PASSWORD '<secret>';
--      GRANT nai_reader TO metabase;
DO $$
DECLARE
    v_can_create boolean;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'nai_reader') THEN
        SELECT rolsuper OR rolcreaterole INTO v_can_create
        FROM pg_roles WHERE rolname = current_user;

        IF coalesce(v_can_create, false) THEN
            EXECUTE 'CREATE ROLE nai_reader NOLOGIN';
        ELSE
            RAISE NOTICE 'Role nai_reader not created: current user cannot create roles';
            RETURN;
        END IF;
    END IF;

    BEGIN
        EXECUTE format('GRANT CONNECT ON DATABASE %I TO nai_reader', current_database());
    EXCEPTION WHEN insufficient_privilege THEN
        RAISE NOTICE 'Could not grant CONNECT on database % to nai_reader', current_database();
    END;

    EXECUTE 'GRANT USAGE ON SCHEMA api, bi TO nai_reader';
    EXECUTE 'GRANT SELECT ON ALL TABLES IN SCHEMA api, bi TO nai_reader';
    EXECUTE 'ALTER DEFAULT PRIVILEGES IN SCHEMA api, bi GRANT SELECT ON TABLES TO nai_reader';
END;
$$;


-- =============================================================================
--  15. CROSS-DATABASE ACCESS (run in the other database, not here)
-- =============================================================================
--  CREATE EXTENSION IF NOT EXISTS postgres_fdw;
--  CREATE SERVER nai_usr_srv
--      FOREIGN DATA WRAPPER postgres_fdw
--      OPTIONS (host '<host>', port '5432', dbname 'nai-usr');
--  CREATE USER MAPPING FOR CURRENT_USER
--      SERVER nai_usr_srv
--      OPTIONS (user 'metabase', password '<secret>');
--  IMPORT FOREIGN SCHEMA api
--      FROM SERVER nai_usr_srv
--      INTO public;
--  IMPORT FOREIGN SCHEMA bi
--      FROM SERVER nai_usr_srv
--      INTO public;
--
--  The script creates nai_reader (NOLOGIN) when the current user can create
--  roles. Create a login for the BI tool and grant membership:
--      CREATE ROLE metabase LOGIN PASSWORD '<secret>';
--      GRANT nai_reader TO metabase;


-- =============================================================================
--  16. BOOTSTRAP THE FIRST PAPU (example, replace placeholders)
-- =============================================================================
--  The Rust services generate password_enc, password_salt, wallet_address,
--  wallet_phrase_enc and the other encrypted fields.
--
--  BEGIN;
--  WITH new_person AS (
--      INSERT INTO identity.person (given_name, family_name)
--      VALUES ('<given_name>', '<family_name>')
--      RETURNING id
--  ), new_user AS (
--      INSERT INTO identity.user_account (
--          person_id, username, email, kind,
--          wallet_address, wallet_phrase_enc,
--          password_enc, password_salt
--      )
--      SELECT id, '<username>', '<email>', 'papu',
--             '<wallet_address>', '<wallet_phrase_enc>',
--             '<password_enc>', '<password_salt>'
--      FROM new_person
--      RETURNING id
--  )
--  INSERT INTO access.user_role (user_id, role_id, app_id, granted_by)
--  SELECT u.id, r.id, NULL, u.id
--  FROM new_user u
--  JOIN access.role r ON r.code = 'papu' AND r.app_id IS NULL;
--  COMMIT;
--
--  Grant a user admin access to one app (app scope):
--  INSERT INTO access.user_role (user_id, role_id, app_id, granted_by)
--  SELECT target.id, r.id, a.id, actor.id
--  FROM identity.user_account target
--  CROSS JOIN identity.user_account actor
--  JOIN access.role r ON r.code = 'admin' AND r.app_id IS NULL
--  JOIN access.app a ON a.code = 'books'
--  WHERE target.username = '<target_username>'
--    AND actor.username  = '<granted_by_username>';
--
--  Grant a user the BI analyst role (app-owned role; app_id is filled by trigger):
--  INSERT INTO access.user_role (user_id, role_id, granted_by)
--  SELECT u.id, r.id, u.id
--  FROM identity.user_account u
--  JOIN access.role r
--    ON r.code = 'analyst'
--   AND r.app_id = (SELECT id FROM access.app WHERE code = 'bi')
--  WHERE u.username = '<target_username>';

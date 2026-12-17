-- Example: add roles.
-- rank is authority: lower number = more authority (0 = papu, 100 = basic).
-- app_id = NULL creates a global role. app_id set creates an app-owned role.

-- 1. App-owned roles.
INSERT INTO access.role
    (app_id, code, name, description, rank, is_system, is_superuser, is_active)
SELECT a.id, v.code, v.name, v.description, v.rank, false, false, true
FROM (
    VALUES
        ('inventory', 'manager',  'Manager',  'Manages the Inventory app.',       20),
        ('inventory', 'operator', 'Operator', 'Operates inventory and stock.',    50),
        ('inventory', 'viewer',   'Viewer',   'Reads inventory data.',           100)
) AS v(app_code, code, name, description, rank)
JOIN access.app a ON a.code = v.app_code
ON CONFLICT ON CONSTRAINT role_app_code_uq DO UPDATE
SET name        = EXCLUDED.name,
    description = EXCLUDED.description,
    rank        = EXCLUDED.rank,
    is_active   = EXCLUDED.is_active;

-- 2. Global role.
INSERT INTO access.role
    (app_id, code, name, description, rank, is_system, is_superuser, is_active)
VALUES
    (
        NULL,
        'auditor',
        'Auditor',
        'Read-only access to audit and user data.',
        30,
        true,
        false,
        true
    )
ON CONFLICT ON CONSTRAINT role_app_code_uq DO UPDATE
SET name        = EXCLUDED.name,
    description = EXCLUDED.description,
    rank        = EXCLUDED.rank,
    is_active   = EXCLUDED.is_active;

-- Inspect the result:
-- SELECT r.*, a.code AS app_code
-- FROM access.role r
-- LEFT JOIN access.app a ON a.id = r.app_id
-- WHERE r.code IN ('manager', 'operator', 'viewer', 'auditor');

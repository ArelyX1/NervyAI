-- Example: add permissions.
-- A permission with app_id = NULL is a global capability. Its app scope comes
-- from the access.user_role.app_id assignment.
-- A permission with app_id set belongs to that app.

-- 1. Global capability.
INSERT INTO access.permission
    (app_id, code, resource, action, name, description, is_active)
VALUES
    (
        NULL,
        'system:report:export',
        'report',
        'export',
        'Export reports',
        'Exports reports from any app in the assignment scope.',
        true
    )
ON CONFLICT (code) DO UPDATE
SET app_id      = EXCLUDED.app_id,
    resource    = EXCLUDED.resource,
    action      = EXCLUDED.action,
    name        = EXCLUDED.name,
    description = EXCLUDED.description,
    is_active   = EXCLUDED.is_active;

-- 2. App-owned permissions.
INSERT INTO access.permission
    (app_id, code, resource, action, name, description, is_active)
SELECT a.id, v.code, v.resource, v.action, v.name, v.description, true
FROM (
    VALUES
        ('inventory', 'inventory:app:access',   'app',   'access', 'Inventory access',   'Access the Inventory app.'),
        ('inventory', 'inventory:app:manage',   'app',   'manage', 'Inventory admin',    'Manage the Inventory app.'),
        ('inventory', 'inventory:item:read',    'item',  'read',   'Read items',         'Read inventory items.'),
        ('inventory', 'inventory:item:write',   'item',  'write',  'Write items',        'Create and edit inventory items.'),
        ('inventory', 'inventory:stock:adjust', 'stock', 'adjust', 'Adjust stock',       'Adjust stock quantities.')
) AS v(app_code, code, resource, action, name, description)
JOIN access.app a ON a.code = v.app_code
ON CONFLICT (code) DO UPDATE
SET app_id      = EXCLUDED.app_id,
    resource    = EXCLUDED.resource,
    action      = EXCLUDED.action,
    name        = EXCLUDED.name,
    description = EXCLUDED.description,
    is_active   = EXCLUDED.is_active;

-- Inspect the result:
-- SELECT * FROM api.permission_catalog WHERE app_code = 'inventory' ORDER BY code;

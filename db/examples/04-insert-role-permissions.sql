-- Example: grant permissions to roles.
-- The trigger access.validate_role_permission() rejects an app-owned role
-- linked to a permission owned by a different app. Global roles may receive
-- both global and app-owned permissions.

WITH grants(app_code, role_code, permission_code) AS (
    VALUES
        -- App-owned inventory roles.
        ('inventory', 'manager',  'inventory:app:access'),
        ('inventory', 'manager',  'inventory:app:manage'),
        ('inventory', 'manager',  'inventory:item:read'),
        ('inventory', 'manager',  'inventory:item:write'),
        ('inventory', 'manager',  'inventory:stock:adjust'),
        ('inventory', 'manager',  'system:report:export'),

        ('inventory', 'operator', 'inventory:app:access'),
        ('inventory', 'operator', 'inventory:item:read'),
        ('inventory', 'operator', 'inventory:item:write'),
        ('inventory', 'operator', 'inventory:stock:adjust'),

        ('inventory', 'viewer',   'inventory:app:access'),
        ('inventory', 'viewer',   'inventory:item:read'),

        -- Global auditor role.
        (NULL,        'auditor',  'system:audit:read'),
        (NULL,        'auditor',  'system:user:read'),
        (NULL,        'auditor',  'system:report:export')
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

-- Refresh the BI snapshots after catalog changes:
-- SELECT bi.refresh_all();

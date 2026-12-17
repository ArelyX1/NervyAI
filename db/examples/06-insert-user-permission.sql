-- Example: direct per-user permission overrides.
-- A direct deny wins over role-derived permissions.
-- Replace the placeholders before running.

-- 1. Deny stock adjustment for a user, scoped to the inventory app.
WITH params AS (
    SELECT '<target_username>'::text AS target_username,
           '<granted_by_username>'::text AS granted_by_username
)
INSERT INTO access.user_permission
    (user_id, permission_id, app_id, effect, granted_by)
SELECT target.id, p.id, a.id, 'deny', actor.id
FROM params q
JOIN identity.user_account target ON target.username = q.target_username
JOIN identity.user_account actor  ON actor.username  = q.granted_by_username
JOIN access.permission p ON p.code = 'inventory:stock:adjust'
JOIN access.app a ON a.code = 'inventory'
ON CONFLICT DO NOTHING;

-- 2. Allow a global capability for a user.
WITH params AS (
    SELECT '<target_username>'::text AS target_username,
           '<granted_by_username>'::text AS granted_by_username
)
INSERT INTO access.user_permission
    (user_id, permission_id, app_id, effect, granted_by)
SELECT target.id, p.id, NULL, 'allow', actor.id
FROM params q
JOIN identity.user_account target ON target.username = q.target_username
JOIN identity.user_account actor  ON actor.username  = q.granted_by_username
JOIN access.permission p ON p.code = 'system:report:export'
ON CONFLICT DO NOTHING;

-- Inspect the result:
-- SELECT * FROM api.user_permission_grant WHERE source = 'direct';

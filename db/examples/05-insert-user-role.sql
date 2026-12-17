-- Example: assign roles to users.
-- Replace the placeholders before running. If no user matches, nothing is
-- inserted, so the file is safe to run as-is.
--
-- The trigger access.normalize_user_role() fills app_id automatically for
-- app-owned roles. For a global role, app_id is the scope of the assignment.

-- 1. Global admin role scoped to the inventory app.
WITH params AS (
    SELECT '<target_username>'::text AS target_username,
           '<granted_by_username>'::text AS granted_by_username
)
INSERT INTO access.user_role (user_id, role_id, app_id, granted_by)
SELECT target.id, r.id, a.id, actor.id
FROM params p
JOIN identity.user_account target ON target.username = p.target_username
JOIN identity.user_account actor  ON actor.username  = p.granted_by_username
JOIN access.role r ON r.code = 'admin' AND r.app_id IS NULL
JOIN access.app a  ON a.code = 'inventory'
ON CONFLICT DO NOTHING;

-- 2. App-owned operator role. app_id is filled by trigger.
WITH params AS (
    SELECT '<target_username>'::text AS target_username,
           '<granted_by_username>'::text AS granted_by_username
)
INSERT INTO access.user_role (user_id, role_id, granted_by)
SELECT target.id, r.id, actor.id
FROM params p
JOIN identity.user_account target ON target.username = p.target_username
JOIN identity.user_account actor  ON actor.username  = p.granted_by_username
JOIN access.role r
    ON r.code = 'operator'
   AND r.app_id = (SELECT id FROM access.app WHERE code = 'inventory')
ON CONFLICT DO NOTHING;

-- 3. Global auditor role (no app scope).
WITH params AS (
    SELECT '<target_username>'::text AS target_username,
           '<granted_by_username>'::text AS granted_by_username
)
INSERT INTO access.user_role (user_id, role_id, app_id, granted_by)
SELECT target.id, r.id, NULL, actor.id
FROM params p
JOIN identity.user_account target ON target.username = p.target_username
JOIN identity.user_account actor  ON actor.username  = p.granted_by_username
JOIN access.role r ON r.code = 'auditor' AND r.app_id IS NULL
ON CONFLICT DO NOTHING;

-- Inspect the result:
-- SELECT * FROM api.user_role_assignment ORDER BY granted_at DESC;

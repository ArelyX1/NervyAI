-- Example: add a new application.
-- Run after db/dbInit.sql. Idempotent: re-running updates the catalog row.

INSERT INTO access.app
    (code, name, description, category, base_url, metadata, is_active)
VALUES
    (
        'inventory',
        'Inventory',
        'Inventory and stock management.',
        'operations',
        'https://inventory.nervyai.xyz',
        '{"owner": "operations", "tier": "internal"}'::jsonb,
        true
    )
ON CONFLICT (code) DO UPDATE
SET name        = EXCLUDED.name,
    description = EXCLUDED.description,
    category    = EXCLUDED.category,
    base_url    = EXCLUDED.base_url,
    metadata    = EXCLUDED.metadata,
    is_active   = EXCLUDED.is_active;

-- Inspect the result:
-- SELECT * FROM api.app_directory WHERE code = 'inventory';

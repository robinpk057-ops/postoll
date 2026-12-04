-- Phase 2: Reversible deprecation rename for verified unused, empty legacy tables only.
-- Excluded (kept as-is):
--   - rate_limits (actively used by check_rate_limit)
--   - api_keys (used by app/api/ingest/webhook and app/api/settings/api-keys)
--   - social_accounts (referenced in lib/account-guard.ts)
--   - schedule_settings & schedule_slots (Group 2; retained)
--   - users & calendar_posts (retained)

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'connected_accounts',
    'content_versions',
    'published_posts',
    'scheduled_posts',
    'workflow_approval',
    'workflow_platforms'
  ]
  LOOP
    IF to_regclass('public.' || t) IS NOT NULL
       AND to_regclass('public.zz_deprecated_' || t) IS NULL THEN
      EXECUTE format('ALTER TABLE public.%I RENAME TO %I', t, 'zz_deprecated_' || t);
    END IF;
  END LOOP;
END $$;

/* ============================================================================
   ROLLBACK SQL (Run to revert renames back to original table names)
   ============================================================================
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'connected_accounts',
    'content_versions',
    'published_posts',
    'scheduled_posts',
    'workflow_approval',
    'workflow_platforms'
  ]
  LOOP
    IF to_regclass('public.zz_deprecated_' || t) IS NOT NULL
       AND to_regclass('public.' || t) IS NULL THEN
      EXECUTE format('ALTER TABLE public.%I RENAME TO %I', 'zz_deprecated_' || t, t);
    END IF;
  END LOOP;
END $$;
   ============================================================================ */
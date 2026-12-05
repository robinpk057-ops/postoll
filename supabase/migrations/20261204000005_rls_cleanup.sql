-- Phase 2: Enable RLS on all public tables, remove duplicate permissive policies,
-- scope user policies to authenticated, and leave service-role-only tables with no user policies.

DO $$
DECLARE
  r record;
  pol record;
BEGIN
  FOR r IN
    SELECT tablename
    FROM pg_tables
    WHERE schemaname = 'public'
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', r.tablename);
  END LOOP;

  -- Service-role-only tables: drop any client/user policies so no anon/authenticated policy exists
  FOR r IN
    SELECT unnest(ARRAY[
      'admin_audit_logs',
      'api_usage_logs',
      'billing_transactions',
      'credit_transactions',
      'generation_costs',
      'payment_webhook_events',
      'watchdog_incidents',
      'workflow_schedule_runs'
    ]) AS tname
  LOOP
    IF to_regclass('public.' || r.tname) IS NOT NULL THEN
      FOR pol IN
        SELECT policyname
        FROM pg_policies
        WHERE schemaname = 'public' AND tablename = r.tname
      LOOP
        EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', pol.policyname, r.tname);
      END LOOP;
    END IF;
  END LOOP;

  -- User-owned tables: deduplicate permissive policies and scope strictly to authenticated
  FOR r IN
    SELECT unnest(ARRAY[
      'profiles',
      'content',
      'workflows',
      'workflow_schedule',
      'workflow_schedule_slots',
      'workflow_settings',
      'workflow_accounts',
      'accounts',
      'generation_jobs',
      'post_metrics_daily'
    ]) AS tname
  LOOP
    IF to_regclass('public.' || r.tname) IS NOT NULL THEN
      FOR pol IN
        SELECT policyname
        FROM pg_policies
        WHERE schemaname = 'public' AND tablename = r.tname
      LOOP
        EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', pol.policyname, r.tname);
      END LOOP;

      IF r.tname = 'profiles' THEN
        EXECUTE 'CREATE POLICY profiles_select_own ON public.profiles FOR SELECT TO authenticated USING (auth.uid() = id)';
        EXECUTE 'CREATE POLICY profiles_insert_own ON public.profiles FOR INSERT TO authenticated WITH CHECK (auth.uid() = id)';
        EXECUTE 'CREATE POLICY profiles_update_own ON public.profiles FOR UPDATE TO authenticated USING (auth.uid() = id) WITH CHECK (auth.uid() = id)';
      ELSIF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = r.tname AND column_name = 'user_id'
      ) THEN
        EXECUTE format('CREATE POLICY %I ON public.%I FOR SELECT TO authenticated USING (auth.uid() = user_id)', r.tname || '_select_own', r.tname);
        EXECUTE format('CREATE POLICY %I ON public.%I FOR INSERT TO authenticated WITH CHECK (auth.uid() = user_id)', r.tname || '_insert_own', r.tname);
        EXECUTE format('CREATE POLICY %I ON public.%I FOR UPDATE TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id)', r.tname || '_update_own', r.tname);
        EXECUTE format('CREATE POLICY %I ON public.%I FOR DELETE TO authenticated USING (auth.uid() = user_id)', r.tname || '_delete_own', r.tname);
      END IF;
    END IF;
  END LOOP;
END $$;
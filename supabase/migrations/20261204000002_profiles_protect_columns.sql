-- Protect sensitive billing, credit, plan, and admin columns on public.profiles
-- from being modified by non-service_role callers (e.g., authenticated/anon clients).

CREATE OR REPLACE FUNCTION public.protect_profiles_sensitive_columns()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  jwt_role text := COALESCE(
    current_setting('request.jwt.claim.role', true),
    auth.role(),
    ''
  );
  is_privileged boolean;
BEGIN
  -- Allow trusted backend/service_role execution and direct SQL migrations/superusers
  is_privileged := (
    jwt_role = 'service_role'
    OR current_user IN ('postgres', 'supabase_admin', 'service_role')
  );

  IF is_privileged THEN
    RETURN NEW;
  END IF;

  IF NEW.credits IS DISTINCT FROM OLD.credits THEN
    RAISE EXCEPTION 'Modifying profiles.credits is not permitted'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.is_admin IS DISTINCT FROM OLD.is_admin THEN
    RAISE EXCEPTION 'Modifying profiles.is_admin is not permitted'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.plan IS DISTINCT FROM OLD.plan THEN
    RAISE EXCEPTION 'Modifying profiles.plan is not permitted'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.plan_status IS DISTINCT FROM OLD.plan_status THEN
    RAISE EXCEPTION 'Modifying profiles.plan_status is not permitted'
      USING ERRCODE = '42501';
  END IF;

  IF to_jsonb(NEW) IS DISTINCT FROM to_jsonb(OLD) THEN
    -- Check every stripe_* column dynamically so any stripe_* column is covered
    IF EXISTS (
      SELECT 1
      FROM jsonb_each(to_jsonb(OLD)) AS o(col_name, old_val)
      JOIN jsonb_each(to_jsonb(NEW)) AS n(new_col_name, new_val)
        ON o.col_name = n.new_col_name
      WHERE o.col_name LIKE 'stripe\_%' ESCAPE '\'
        AND o.old_val IS DISTINCT FROM n.new_val
    ) THEN
      RAISE EXCEPTION 'Modifying profiles stripe_* columns is not permitted'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_profiles_sensitive_columns ON public.profiles;

CREATE TRIGGER trg_protect_profiles_sensitive_columns
BEFORE UPDATE ON public.profiles
FOR EACH ROW
EXECUTE FUNCTION public.protect_profiles_sensitive_columns();
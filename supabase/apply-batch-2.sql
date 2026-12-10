-- BATCH 2: profile column guard (corrected, SECURITY INVOKER). Safe to re-run.

-- Protect sensitive billing, credit, plan, and admin columns on public.profiles
-- from being modified by non-service_role callers (authenticated/anon clients).
--
-- IMPORTANT: this function is intentionally SECURITY INVOKER (the default).
-- In a SECURITY DEFINER function current_user is always the function owner (postgres),
-- which would make the "privileged caller" check below true for everyone and disable the guard.
--
-- Columns are compared via to_jsonb so a column that does not exist can never raise an error.

CREATE OR REPLACE FUNCTION public.protect_profiles_sensitive_columns()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  jwt_role text := COALESCE(
    NULLIF(current_setting('request.jwt.claim.role', true), ''),
    auth.role(),
    ''
  );
  o jsonb := to_jsonb(OLD);
  n jsonb := to_jsonb(NEW);
  col text;
BEGIN
  IF jwt_role = 'service_role'
     OR current_user IN ('postgres', 'supabase_admin', 'service_role') THEN
    RETURN NEW;
  END IF;

  FOR col IN SELECT k FROM jsonb_object_keys(o) AS k LOOP
    IF (
         col IN ('credits', 'is_admin', 'plan', 'plan_tier', 'plan_status',
                 'plan_started_at', 'plan_ends_at')
         OR col LIKE 'stripe\_%' ESCAPE '\'
       )
       AND (o -> col) IS DISTINCT FROM (n -> col) THEN
      RAISE EXCEPTION 'Modifying profiles.% is not permitted', col
        USING ERRCODE = '42501';
    END IF;
  END LOOP;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_profiles_sensitive_columns ON public.profiles;

CREATE TRIGGER trg_protect_profiles_sensitive_columns
BEFORE UPDATE ON public.profiles
FOR EACH ROW
EXECUTE FUNCTION public.protect_profiles_sensitive_columns();

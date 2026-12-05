-- Restrict SECURITY DEFINER credit mutation RPCs to service_role only and pin search_path.

REVOKE ALL ON FUNCTION public.add_credits(uuid, integer, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.add_credits(uuid, integer, text, text) TO service_role;

REVOKE ALL ON FUNCTION public.deduct_credits(uuid, integer, text, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.deduct_credits(uuid, integer, text, uuid, text) TO service_role;

REVOKE ALL ON FUNCTION public.refund_job_credits(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.refund_job_credits(uuid, text) TO service_role;

CREATE OR REPLACE FUNCTION public.add_credits(
  p_user_id uuid,
  p_amount integer,
  p_reason text DEFAULT 'purchase'::text,
  p_note text DEFAULT 'Credit top-up / purchase'::text
)
RETURNS TABLE(ok boolean, balance_after integer, message text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  jwt_role text := COALESCE(
    nullif(current_setting('request.jwt.claim.role', true), ''),
    auth.role(),
    ''
  );
  v_current integer;
  v_next integer;
BEGIN
  IF NOT (jwt_role = 'service_role' OR current_user IN ('service_role', 'postgres', 'supabase_admin')) THEN
    RAISE EXCEPTION 'Forbidden: service_role required' USING ERRCODE = '42501';
  END IF;

  IF p_amount IS NULL OR p_amount <= 0 THEN
    RETURN QUERY SELECT false, 0, 'Amount must be greater than 0';
    RETURN;
  END IF;

  INSERT INTO public.profiles (id, credits)
  VALUES (p_user_id, 0)
  ON CONFLICT (id) DO NOTHING;

  SELECT credits INTO v_current
  FROM public.profiles
  WHERE id = p_user_id
  FOR UPDATE;

  v_next := COALESCE(v_current, 0) + p_amount;

  UPDATE public.profiles
  SET credits = v_next
  WHERE id = p_user_id;

  INSERT INTO public.credit_transactions (user_id, job_id, reason, delta, balance_after, note)
  VALUES (p_user_id, NULL, p_reason, p_amount, v_next, p_note);

  RETURN QUERY SELECT true, v_next, 'Credits added';
END;
$$;

CREATE OR REPLACE FUNCTION public.deduct_credits(
  p_user_id uuid,
  p_amount integer,
  p_reason text,
  p_job_id uuid DEFAULT NULL::uuid,
  p_note text DEFAULT NULL::text
)
RETURNS TABLE(ok boolean, remaining_credits integer, message text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  jwt_role text := COALESCE(
    nullif(current_setting('request.jwt.claim.role', true), ''),
    auth.role(),
    ''
  );
  v_current integer;
  v_next integer;
BEGIN
  IF NOT (jwt_role = 'service_role' OR current_user IN ('service_role', 'postgres', 'supabase_admin')) THEN
    RAISE EXCEPTION 'Forbidden: service_role required' USING ERRCODE = '42501';
  END IF;

  IF p_amount <= 0 THEN
    SELECT credits INTO v_current FROM public.profiles WHERE id = p_user_id;
    RETURN QUERY SELECT true, COALESCE(v_current, 0), 'No credits required';
    RETURN;
  END IF;

  SELECT credits INTO v_current
  FROM public.profiles
  WHERE id = p_user_id
  FOR UPDATE;

  IF v_current IS NULL THEN
    RETURN QUERY SELECT false, 0, 'Profile not found';
    RETURN;
  END IF;

  IF v_current < p_amount THEN
    RETURN QUERY SELECT false, v_current, format('Insufficient credits: have %s, need %s', v_current, p_amount);
    RETURN;
  END IF;

  v_next := v_current - p_amount;

  UPDATE public.profiles
  SET credits = v_next
  WHERE id = p_user_id;

  INSERT INTO public.credit_transactions (user_id, job_id, reason, delta, balance_after, note)
  VALUES (p_user_id, p_job_id, p_reason, -p_amount, v_next, p_note);

  RETURN QUERY SELECT true, v_next, 'Deducted';
END;
$$;

CREATE OR REPLACE FUNCTION public.refund_job_credits(
  p_job_id uuid,
  p_note text DEFAULT 'Automatic refund for failed generation'::text
)
RETURNS TABLE(ok boolean, refunded_amount integer, remaining_credits integer)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  jwt_role text := COALESCE(
    nullif(current_setting('request.jwt.claim.role', true), ''),
    auth.role(),
    ''
  );
  v_user_id uuid;
  v_charged integer;
  v_refunded boolean;
  v_current integer;
  v_next integer;
BEGIN
  IF NOT (jwt_role = 'service_role' OR current_user IN ('service_role', 'postgres', 'supabase_admin')) THEN
    RAISE EXCEPTION 'Forbidden: service_role required' USING ERRCODE = '42501';
  END IF;

  SELECT user_id, COALESCE(credits_charged, 0), COALESCE(credits_refunded, false)
  INTO v_user_id, v_charged, v_refunded
  FROM public.generation_jobs
  WHERE id = p_job_id
  FOR UPDATE;

  IF v_user_id IS NULL OR v_refunded OR v_charged <= 0 THEN
    RETURN QUERY SELECT false, 0, 0;
    RETURN;
  END IF;

  SELECT credits INTO v_current
  FROM public.profiles
  WHERE id = v_user_id
  FOR UPDATE;

  v_next := COALESCE(v_current, 0) + v_charged;

  UPDATE public.profiles
  SET credits = v_next
  WHERE id = v_user_id;

  UPDATE public.generation_jobs
  SET credits_refunded = true
  WHERE id = p_job_id;

  INSERT INTO public.credit_transactions (user_id, job_id, reason, delta, balance_after, note)
  VALUES (v_user_id, p_job_id, 'refund', v_charged, v_next, p_note);

  RETURN QUERY SELECT true, v_charged, v_next;
END;
$$;
-- BATCH 1 (additive): rate limiting, atomic credits, oauth nonces. Safe to re-run.

-- ===== 20261204000001_check_rate_limit
create table if not exists public.rate_limits (
  rate_key text primary key,
  request_count integer not null default 0,
  window_started_at timestamptz not null default now()
);

create index if not exists idx_rate_limits_window_started_at
  on public.rate_limits (window_started_at);

create or replace function public.check_rate_limit(
  p_key text,
  p_max_requests integer,
  p_window_seconds integer
)
returns table (
  allowed boolean,
  remaining integer,
  reset_at timestamptz
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_now timestamptz := clock_timestamp();
  v_window interval := make_interval(secs => greatest(p_window_seconds, 1));
  v_row public.rate_limits%rowtype;
  v_next_count integer;
  v_window_start timestamptz;
begin
  perform pg_advisory_xact_lock(hashtext(p_key));

  select * into v_row
  from public.rate_limits
  where rate_key = p_key;

  if not found or v_row.window_started_at + v_window <= v_now then
    v_window_start := v_now;
    v_next_count := 1;

    insert into public.rate_limits (rate_key, request_count, window_started_at)
    values (p_key, v_next_count, v_window_start)
    on conflict (rate_key) do update
      set request_count = excluded.request_count,
          window_started_at = excluded.window_started_at;
  else
    v_window_start := v_row.window_started_at;
    v_next_count := v_row.request_count + 1;

    update public.rate_limits
    set request_count = v_next_count
    where rate_key = p_key;
  end if;

  if v_next_count > p_max_requests then
    return query select false, 0, v_window_start + v_window;
  else
    return query select true, greatest(p_max_requests - v_next_count, 0), v_window_start + v_window;
  end if;
end;
$$;

revoke all on function public.check_rate_limit(text, integer, integer) from public;
grant execute on function public.check_rate_limit(text, integer, integer) to service_role;
-- extra: lock the rate_limits table to the server only (no policies = no client access)
alter table public.rate_limits enable row level security;

-- ===== 20261204000004_credits_atomic_idempotent
-- Phase 2.4: Atomic conditional credit updates, (user_id, ref) idempotency,
-- complete credit_transactions audit rows, and guarded refunds.

CREATE TABLE IF NOT EXISTS public.credit_transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  job_id uuid NULL,
  type text NOT NULL CHECK (type IN ('debit', 'credit', 'refund')),
  amount integer NOT NULL CHECK (amount > 0),
  delta integer NOT NULL,
  balance_after integer NOT NULL CHECK (balance_after >= 0),
  ref text NULL,
  reason text NOT NULL,
  note text NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.credit_transactions
  ADD COLUMN IF NOT EXISTS type text,
  ADD COLUMN IF NOT EXISTS amount integer,
  ADD COLUMN IF NOT EXISTS delta integer,
  ADD COLUMN IF NOT EXISTS balance_after integer,
  ADD COLUMN IF NOT EXISTS ref text,
  ADD COLUMN IF NOT EXISTS reason text,
  ADD COLUMN IF NOT EXISTS note text,
  ADD COLUMN IF NOT EXISTS job_id uuid,
  ADD COLUMN IF NOT EXISTS created_at timestamptz DEFAULT now();

CREATE UNIQUE INDEX IF NOT EXISTS uq_credit_transactions_user_ref
  ON public.credit_transactions (user_id, ref)
  WHERE ref IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_credit_transactions_user_created
  ON public.credit_transactions (user_id, created_at DESC);

CREATE OR REPLACE FUNCTION public.credit_apply_delta(
  p_user_id uuid,
  p_type text,
  p_amount integer,
  p_ref text,
  p_reason text,
  p_job_id uuid DEFAULT NULL::uuid,
  p_note text DEFAULT NULL::text
)
RETURNS TABLE(
  ok boolean,
  idempotent boolean,
  balance_after integer,
  tx_id uuid,
  message text
)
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
  v_existing public.credit_transactions%ROWTYPE;
  v_updated_balance integer;
  v_tx_id uuid;
  v_clean_ref text := nullif(trim(COALESCE(p_ref, '')), '');
  v_clean_reason text := COALESCE(nullif(trim(COALESCE(p_reason, '')), ''), p_type);
BEGIN
  IF NOT (jwt_role = 'service_role' OR current_user IN ('service_role', 'postgres', 'supabase_admin')) THEN
    RAISE EXCEPTION 'Forbidden: service_role required' USING ERRCODE = '42501';
  END IF;

  IF p_user_id IS NULL THEN
    RETURN QUERY SELECT false, false, 0, NULL::uuid, 'Missing user_id';
    RETURN;
  END IF;

  IF p_type NOT IN ('debit', 'credit', 'refund') THEN
    RETURN QUERY SELECT false, false, 0, NULL::uuid, 'Invalid transaction type';
    RETURN;
  END IF;

  IF p_amount IS NULL OR p_amount <= 0 THEN
    RETURN QUERY SELECT false, false, 0, NULL::uuid, 'Amount must be greater than 0';
    RETURN;
  END IF;

  -- Idempotency check on (user_id, ref)
  IF v_clean_ref IS NOT NULL THEN
    SELECT * INTO v_existing
    FROM public.credit_transactions
    WHERE user_id = p_user_id AND ref = v_clean_ref;

    IF FOUND THEN
      RETURN QUERY SELECT true, true, v_existing.balance_after, v_existing.id, 'Idempotent replay';
      RETURN;
    END IF;
  END IF;

  IF p_type = 'debit' THEN
    -- Single-statement conditional update enforcing credits >= p_amount
    UPDATE public.profiles
    SET credits = credits - p_amount
    WHERE id = p_user_id
      AND COALESCE(credits, 0) >= p_amount
    RETURNING credits INTO v_updated_balance;

    IF NOT FOUND THEN
      SELECT COALESCE(credits, 0) INTO v_updated_balance
      FROM public.profiles
      WHERE id = p_user_id;

      RETURN QUERY SELECT
        false,
        false,
        COALESCE(v_updated_balance, 0),
        NULL::uuid,
        format('Insufficient credits: balance %s, required %s', COALESCE(v_updated_balance, 0), p_amount);
      RETURN;
    END IF;

    INSERT INTO public.credit_transactions (
      user_id, job_id, type, amount, delta, balance_after, ref, reason, note
    )
    VALUES (
      p_user_id, p_job_id, 'debit', p_amount, -p_amount, v_updated_balance, v_clean_ref, v_clean_reason, p_note
    )
    ON CONFLICT (user_id, ref) WHERE ref IS NOT NULL DO NOTHING
    RETURNING id INTO v_tx_id;

    IF v_tx_id IS NULL AND v_clean_ref IS NOT NULL THEN
      SELECT * INTO v_existing
      FROM public.credit_transactions
      WHERE user_id = p_user_id AND ref = v_clean_ref;
      RETURN QUERY SELECT true, true, v_existing.balance_after, v_existing.id, 'Idempotent replay';
      RETURN;
    END IF;

    RETURN QUERY SELECT true, false, v_updated_balance, v_tx_id, 'Debited';
    RETURN;
  END IF;

  -- For 'credit' or 'refund': single-statement increment
  UPDATE public.profiles
  SET credits = COALESCE(credits, 0) + p_amount
  WHERE id = p_user_id
  RETURNING credits INTO v_updated_balance;

  IF NOT FOUND THEN
    RETURN QUERY SELECT false, false, 0, NULL::uuid, 'Profile not found';
    RETURN;
  END IF;

  INSERT INTO public.credit_transactions (
    user_id, job_id, type, amount, delta, balance_after, ref, reason, note
  )
  VALUES (
    p_user_id, p_job_id, p_type, p_amount, p_amount, v_updated_balance, v_clean_ref, v_clean_reason, p_note
  )
  ON CONFLICT (user_id, ref) WHERE ref IS NOT NULL DO NOTHING
  RETURNING id INTO v_tx_id;

  IF v_tx_id IS NULL AND v_clean_ref IS NOT NULL THEN
    SELECT * INTO v_existing
    FROM public.credit_transactions
    WHERE user_id = p_user_id AND ref = v_clean_ref;
    RETURN QUERY SELECT true, true, v_existing.balance_after, v_existing.id, 'Idempotent replay';
    RETURN;
  END IF;

  RETURN QUERY SELECT true, false, v_updated_balance, v_tx_id,
    CASE WHEN p_type = 'refund' THEN 'Refunded' ELSE 'Credited' END;
END;
$$;

CREATE OR REPLACE FUNCTION public.credit_refund_guarded(
  p_user_id uuid,
  p_amount integer,
  p_debit_ref text,
  p_refund_ref text,
  p_reason text DEFAULT 'refund'::text,
  p_job_id uuid DEFAULT NULL::uuid,
  p_note text DEFAULT NULL::text
)
RETURNS TABLE(
  ok boolean,
  idempotent boolean,
  balance_after integer,
  tx_id uuid,
  message text
)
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
  v_clean_debit_ref text := nullif(trim(COALESCE(p_debit_ref, '')), '');
  v_clean_refund_ref text := nullif(trim(COALESCE(p_refund_ref, '')), '');
  v_existing_refund public.credit_transactions%ROWTYPE;
  v_debit_tx public.credit_transactions%ROWTYPE;
  v_already_refunded boolean;
BEGIN
  IF NOT (jwt_role = 'service_role' OR current_user IN ('service_role', 'postgres', 'supabase_admin')) THEN
    RAISE EXCEPTION 'Forbidden: service_role required' USING ERRCODE = '42501';
  END IF;

  IF v_clean_refund_ref IS NOT NULL THEN
    SELECT * INTO v_existing_refund
    FROM public.credit_transactions
    WHERE user_id = p_user_id AND ref = v_clean_refund_ref;

    IF FOUND THEN
      RETURN QUERY SELECT true, true, v_existing_refund.balance_after, v_existing_refund.id, 'Idempotent refund replay';
      RETURN;
    END IF;
  END IF;

  IF v_clean_debit_ref IS NULL THEN
    RETURN QUERY SELECT false, false, 0, NULL::uuid, 'Missing matching debit ref';
    RETURN;
  END IF;

  SELECT * INTO v_debit_tx
  FROM public.credit_transactions
  WHERE user_id = p_user_id
    AND ref = v_clean_debit_ref
    AND type = 'debit'
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN QUERY SELECT false, false, 0, NULL::uuid, 'Matching debit transaction not found';
    RETURN;
  END IF;

  IF COALESCE(p_amount, v_debit_tx.amount) <> v_debit_tx.amount THEN
    RETURN QUERY SELECT false, false, 0, NULL::uuid, 'Refund amount does not match debit amount';
    RETURN;
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.credit_transactions
    WHERE user_id = p_user_id
      AND type = 'refund'
      AND (
        ref = COALESCE(v_clean_refund_ref, 'refund:' || v_clean_debit_ref)
        OR note LIKE '%debit_ref:' || v_clean_debit_ref || '%'
      )
  ) INTO v_already_refunded;

  IF v_already_refunded THEN
    RETURN QUERY SELECT false, false, COALESCE(v_debit_tx.balance_after, 0), NULL::uuid, 'Debit already refunded';
    RETURN;
  END IF;

  RETURN QUERY
  SELECT *
  FROM public.credit_apply_delta(
    p_user_id,
    'refund',
    v_debit_tx.amount,
    COALESCE(v_clean_refund_ref, 'refund:' || v_clean_debit_ref),
    COALESCE(nullif(trim(COALESCE(p_reason, '')), ''), 'refund'),
    COALESCE(p_job_id, v_debit_tx.job_id),
    COALESCE(p_note, '') || ' [debit_ref:' || v_clean_debit_ref || ']'
  );
END;
$$;

REVOKE ALL ON FUNCTION public.credit_apply_delta(uuid, text, integer, text, text, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.credit_apply_delta(uuid, text, integer, text, text, uuid, text) TO service_role;

REVOKE ALL ON FUNCTION public.credit_refund_guarded(uuid, integer, text, text, text, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.credit_refund_guarded(uuid, integer, text, text, text, uuid, text) TO service_role;
-- ===== 20261204000012_oauth_state_nonces
create table if not exists public.oauth_state_nonces (
  nonce text primary key,
  expires_at timestamp with time zone not null,
  consumed_at timestamp with time zone not null default now()
);

create index if not exists idx_oauth_state_nonces_expires_at
  on public.oauth_state_nonces (expires_at);

alter table public.oauth_state_nonces enable row level security;
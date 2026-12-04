-- Baseline schema snapshot (2026-12-04)
-- Run 'supabase db dump --linked --schema public -f supabase/migrations/0000_baseline.sql' when connected to Supabase.

-- SOURCE: 20261128_billing_subscriptions_and_ledger.sql
-- 1. Extend profiles with billing lifecycle fields
alter table public.profiles
  add column if not exists plan_tier text not null default 'scheduler',
  add column if not exists plan_status text not null default 'active',
  add column if not exists plan_started_at timestamptz,
  add column if not exists plan_ends_at timestamptz,
  add column if not exists stripe_customer_id text;

create index if not exists idx_profiles_stripe_customer_id
  on public.profiles (stripe_customer_id)
  where stripe_customer_id is not null;

-- 2. Subscriptions table (current lifecycle state per user/subscription)
create table if not exists public.subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  provider text not null check (provider in ('stripe', 'razorpay', 'system')),
  provider_customer_id text,
  provider_subscription_id text unique,
  provider_price_id text,
  plan_tier text not null check (plan_tier in ('scheduler', 'scheduler_pro', 'creator', 'growth')),
  billing_cycle text not null default 'monthly' check (billing_cycle in ('monthly', 'yearly')),
  status text not null check (status in ('active', 'past_due', 'canceled', 'expired', 'paused')),
  current_period_start timestamptz not null,
  current_period_end timestamptz not null,
  cancel_at_period_end boolean not null default false,
  canceled_at timestamptz,
  paused_at timestamptz,
  grace_period_ends_at timestamptz,
  last_payment_at timestamptz,
  billing_address jsonb not null default '{}'::jsonb,
  tax_id text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_subscriptions_user_id on public.subscriptions (user_id);
create index if not exists idx_subscriptions_status_period_end
  on public.subscriptions (status, current_period_end);

-- 3. Immutable billing transactions & invoice ledger
create table if not exists public.billing_transactions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  subscription_id uuid references public.subscriptions(id) on delete set null,
  provider text not null check (provider in ('stripe', 'razorpay', 'system')),
  provider_event_id text not null unique,
  provider_invoice_id text,
  provider_payment_intent_id text,
  provider_subscription_id text,
  event_kind text not null check (
    event_kind in (
      'checkout_paid',
      'renewal_paid',
      'upgraded',
      'downgraded',
      'canceled',
      'payment_failed',
      'paused_expired',
      'refunded'
    )
  ),
  plan_tier text not null check (plan_tier in ('scheduler', 'scheduler_pro', 'creator', 'growth')),
  billing_cycle text not null default 'monthly' check (billing_cycle in ('monthly', 'yearly')),
  amount_cents integer not null default 0,
  tax_cents integer not null default 0,
  currency text not null default 'usd',
  status text not null check (status in ('paid', 'failed', 'pending', 'refunded', 'recorded')),
  invoice_number text,
  hosted_invoice_url text,
  invoice_pdf_url text,
  customer_name text,
  customer_email text,
  billing_details jsonb not null default '{}'::jsonb,
  description text,
  period_start timestamptz,
  period_end timestamptz,
  occurred_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create index if not exists idx_billing_transactions_user_id
  on public.billing_transactions (user_id, occurred_at desc);
create index if not exists idx_billing_transactions_occurred_at
  on public.billing_transactions (occurred_at desc);

-- 4. Row-Level Security (users read own rows; only service_role mutates)
alter table public.subscriptions enable row level security;
alter table public.billing_transactions enable row level security;

drop policy if exists "Users read own subscriptions" on public.subscriptions;
create policy "Users read own subscriptions"
  on public.subscriptions for select
  to authenticated
  using (auth.uid() = user_id);

drop policy if exists "Service role manages subscriptions" on public.subscriptions;
create policy "Service role manages subscriptions"
  on public.subscriptions for all
  to service_role
  using (true)
  with check (true);

drop policy if exists "Users read own billing transactions" on public.billing_transactions;
create policy "Users read own billing transactions"
  on public.billing_transactions for select
  to authenticated
  using (auth.uid() = user_id);

drop policy if exists "Service role manages billing transactions" on public.billing_transactions;
create policy "Service role manages billing transactions"
  on public.billing_transactions for all
  to service_role
  using (true)
  with check (true);

-- 5. Anti-tamper trigger: block authenticated/anon clients from directly modifying plan/billing fields on profiles
create or replace function public.guard_profile_billing_columns()
returns trigger
language plpgsql
as $$
declare
  jwt_role text := coalesce(current_setting('request.jwt.claim.role', true), '');
begin
  if jwt_role <> 'service_role' then
    if new.plan_tier is distinct from old.plan_tier
       or new.plan_status is distinct from old.plan_status
       or new.plan_started_at is distinct from old.plan_started_at
       or new.plan_ends_at is distinct from old.plan_ends_at
       or new.stripe_customer_id is distinct from old.stripe_customer_id then
      raise exception 'Direct modification of plan or billing fields is forbidden';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_guard_profile_billing_columns on public.profiles;
create trigger trg_guard_profile_billing_columns
  before update on public.profiles
  for each row
  execute function public.guard_profile_billing_columns();

-- SOURCE: 20261203_hybrid_video_audio_credits.sql
alter table public.generation_jobs
  add column if not exists render_mode text not null default 'hybrid_1hero_3stills',
  add column if not exists voiceover_url text,
  add column if not exists captions_ass_url text;

alter table public.api_usage_logs
  add column if not exists metadata jsonb not null default '{}'::jsonb;

create index if not exists idx_generation_jobs_workflow_run_date
  on public.generation_jobs (workflow_id, run_date);

create index if not exists idx_api_usage_logs_user_created
  on public.api_usage_logs (user_id, created_at desc);


-- SOURCE: 20261204000001_check_rate_limit.sql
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

-- SOURCE: 20261204000002_profiles_protect_columns.sql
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

-- SOURCE: 20261204000003_lock_credit_rpcs.sql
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

-- SOURCE: 20261204000004_credits_atomic_idempotent.sql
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
    AND type = 'debit';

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
    RETURN QUERY SELECT false, true, 0, NULL::uuid, 'Debit already refunded';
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
-- Video Studio job queue (Phase 1, step 4).
-- One row per video (video_jobs) and one per shot (video_shots). Nothing here
-- spends credits or money by itself: credits use the existing idempotent
-- credit RPCs with credit_ref, and spend is logged in generation_costs.

CREATE TABLE IF NOT EXISTS public.video_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  workflow_id uuid NULL,
  status text NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued','generating','qc','rendering','ready','failed','cancelled')),
  style text NULL,
  tier text NOT NULL DEFAULT 'standard' CHECK (tier IN ('standard','premium')),
  total_seconds integer NOT NULL CHECK (total_seconds > 0),
  plan jsonb NOT NULL DEFAULT '{}'::jsonb,
  -- Schedule: start_at = post time - 6 h, qc_deadline_at = -4 h, deadline_at = -2 h.
  scheduled_for timestamptz NOT NULL,
  start_at timestamptz NOT NULL,
  qc_deadline_at timestamptz NOT NULL,
  deadline_at timestamptz NOT NULL,
  -- Idempotency: the same request key never creates a second job or second charge.
  idempotency_key text NOT NULL,
  credit_ref text NULL,
  credits_charged integer NOT NULL DEFAULT 0 CHECK (credits_charged >= 0),
  cost_cap_usd numeric(10, 4) NOT NULL DEFAULT 2.5 CHECK (cost_cap_usd > 0),
  fallback_used boolean NOT NULL DEFAULT false,
  attempts integer NOT NULL DEFAULT 0,
  locked_by text NULL,
  locked_until timestamptz NULL,
  last_error text NULL,
  output_url text NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_video_jobs_user_idem ON public.video_jobs (user_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_video_jobs_claim ON public.video_jobs (status, start_at)
  WHERE status IN ('queued','generating','qc','rendering');
CREATE INDEX IF NOT EXISTS idx_video_jobs_user_created ON public.video_jobs (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.video_shots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id uuid NOT NULL REFERENCES public.video_jobs(id) ON DELETE CASCADE,
  idx integer NOT NULL CHECK (idx >= 0),
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','generating','done','failed','skipped')),
  shot_type text NOT NULL DEFAULT 'video'
    CHECK (shot_type IN ('video','image_motion','stock','text_card')),
  model text NULL,
  prompt text NOT NULL,
  seconds integer NOT NULL CHECK (seconds > 0),
  first_frame_url text NULL,
  provider_job_id text NULL,
  output_url text NULL,
  cost_usd numeric(10, 4) NOT NULL DEFAULT 0 CHECK (cost_usd >= 0),
  attempts integer NOT NULL DEFAULT 0,
  last_error text NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (job_id, idx)
);

CREATE INDEX IF NOT EXISTS idx_video_shots_job ON public.video_shots (job_id, idx);

ALTER TABLE public.video_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.video_shots ENABLE ROW LEVEL SECURITY;

-- Users may read their own jobs and shots. All writes go through the service role.
DROP POLICY IF EXISTS video_jobs_select_own ON public.video_jobs;
CREATE POLICY video_jobs_select_own ON public.video_jobs
  FOR SELECT TO authenticated USING (user_id = auth.uid());

DROP POLICY IF EXISTS video_shots_select_own ON public.video_shots;
CREATE POLICY video_shots_select_own ON public.video_shots
  FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.video_jobs j WHERE j.id = video_shots.job_id AND j.user_id = auth.uid()));

CREATE OR REPLACE FUNCTION public.touch_video_updated_at()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_video_jobs_touch ON public.video_jobs;
CREATE TRIGGER trg_video_jobs_touch BEFORE UPDATE ON public.video_jobs
  FOR EACH ROW EXECUTE FUNCTION public.touch_video_updated_at();

DROP TRIGGER IF EXISTS trg_video_shots_touch ON public.video_shots;
CREATE TRIGGER trg_video_shots_touch BEFORE UPDATE ON public.video_shots
  FOR EACH ROW EXECUTE FUNCTION public.touch_video_updated_at();

-- Worker claim: takes due, unlocked jobs with FOR UPDATE SKIP LOCKED so two
-- workers never run the same job, and leases them for p_lease_seconds. A job
-- whose worker died becomes claimable again when its lease expires.
CREATE OR REPLACE FUNCTION public.claim_video_jobs(
  p_worker text,
  p_limit integer DEFAULT 3,
  p_lease_seconds integer DEFAULT 300
)
RETURNS SETOF public.video_jobs
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  RETURN QUERY
  WITH due AS (
    SELECT id FROM public.video_jobs
    WHERE status IN ('queued','generating','qc','rendering')
      AND start_at <= now()
      AND (locked_until IS NULL OR locked_until < now())
    ORDER BY deadline_at ASC
    LIMIT GREATEST(1, LEAST(COALESCE(p_limit, 3), 20))
    FOR UPDATE SKIP LOCKED
  )
  UPDATE public.video_jobs j
  SET locked_by = p_worker,
      locked_until = now() + make_interval(secs => GREATEST(30, COALESCE(p_lease_seconds, 300))),
      attempts = j.attempts + 1
  FROM due
  WHERE j.id = due.id
  RETURNING j.*;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_video_jobs(text, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_video_jobs(text, integer, integer) TO service_role;

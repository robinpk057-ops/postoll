-- Phase 2: generation_costs table with per-video cost cap enforcement + performance indexes.

CREATE TABLE IF NOT EXISTS public.generation_costs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  job_id uuid NULL,
  video_id uuid NULL,
  provider text NOT NULL,
  model text NULL,
  estimated_cost_usd numeric(10, 4) NOT NULL CHECK (estimated_cost_usd >= 0),
  actual_cost_usd numeric(10, 4) NOT NULL DEFAULT 0 CHECK (actual_cost_usd >= 0),
  max_video_cost_usd numeric(10, 4) NOT NULL DEFAULT 2.5000 CHECK (max_video_cost_usd > 0),
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.generation_costs ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.enforce_generation_cost_cap()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_cap numeric(10, 4) := COALESCE(NEW.max_video_cost_usd, 2.5000);
  v_video_total numeric(10, 4);
BEGIN
  IF COALESCE(NEW.actual_cost_usd, 0) > v_cap THEN
    RAISE EXCEPTION 'Generation cost (% USD) exceeds per-video cap (% USD)', NEW.actual_cost_usd, v_cap
      USING ERRCODE = '22000';
  END IF;

  IF NEW.video_id IS NOT NULL THEN
    SELECT COALESCE(SUM(actual_cost_usd), 0) + COALESCE(NEW.actual_cost_usd, 0)
    INTO v_video_total
    FROM public.generation_costs
    WHERE video_id = NEW.video_id
      AND id IS DISTINCT FROM NEW.id;

    IF v_video_total > v_cap THEN
      RAISE EXCEPTION 'Cumulative video cost (% USD) exceeds per-video cap (% USD)', v_video_total, v_cap
        USING ERRCODE = '22000';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_generation_cost_cap ON public.generation_costs;

CREATE TRIGGER trg_enforce_generation_cost_cap
BEFORE INSERT OR UPDATE ON public.generation_costs
FOR EACH ROW
EXECUTE FUNCTION public.enforce_generation_cost_cap();

DO $$
BEGIN
  IF to_regclass('public.generation_costs') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_generation_costs_user_created ON public.generation_costs (user_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_generation_costs_video_id ON public.generation_costs (video_id) WHERE video_id IS NOT NULL;
  END IF;

  IF to_regclass('public.generation_jobs') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_generation_jobs_user_status ON public.generation_jobs (user_id, status);
  END IF;

  IF to_regclass('public.content') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_content_user_created ON public.content (user_id, created_at DESC);
  END IF;

  IF to_regclass('public.workflows') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_workflows_user_id ON public.workflows (user_id);
  END IF;

  IF to_regclass('public.workflow_schedule_slots') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_workflow_schedule_slots_user_id ON public.workflow_schedule_slots (user_id);
  END IF;

  IF to_regclass('public.post_metrics_daily') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_post_metrics_daily_user_id ON public.post_metrics_daily (user_id);
  END IF;
END $$;
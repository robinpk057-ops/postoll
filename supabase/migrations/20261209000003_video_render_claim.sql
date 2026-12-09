-- Render stage claim (Phase 2). The app worker now only handles jobs that
-- still need generation or quality checks; a separate function lets the render
-- runner claim jobs that are in 'rendering', so the two never block each other.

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
    WHERE status IN ('queued','generating','qc')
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

CREATE OR REPLACE FUNCTION public.claim_render_job(
  p_worker text,
  p_lease_seconds integer DEFAULT 900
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
    WHERE status = 'rendering'
      AND (locked_until IS NULL OR locked_until < now())
    ORDER BY deadline_at ASC
    LIMIT 1
    FOR UPDATE SKIP LOCKED
  )
  UPDATE public.video_jobs j
  SET locked_by = p_worker,
      locked_until = now() + make_interval(secs => GREATEST(60, COALESCE(p_lease_seconds, 900))),
      attempts = j.attempts + 1
  FROM due
  WHERE j.id = due.id
  RETURNING j.*;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_video_jobs(text, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_video_jobs(text, integer, integer) TO service_role;
REVOKE ALL ON FUNCTION public.claim_render_job(text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_render_job(text, integer) TO service_role;

-- Rendering gets its own attempt counter, so the generator's polling passes
-- (which also bump `attempts`) never use up the render retries.
ALTER TABLE public.video_jobs ADD COLUMN IF NOT EXISTS render_attempts integer NOT NULL DEFAULT 0;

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
      render_attempts = j.render_attempts + 1
  FROM due
  WHERE j.id = due.id
  RETURNING j.*;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_render_job(text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_render_job(text, integer) TO service_role;

alter table public.workflow_schedule_runs
  add column if not exists attempt_count integer not null default 0,
  add column if not exists next_retry_at timestamp with time zone,
  add column if not exists locked_until timestamp with time zone,
  add column if not exists failure_reason text,
  add column if not exists platform_post_id text;

create index if not exists idx_workflow_schedule_runs_claimable
  on public.workflow_schedule_runs (status, next_retry_at, locked_until)
  where status in ('queued', 'retrying');

create or replace function public.claim_due_schedule_runs(
  p_batch_size integer default 20,
  p_lock_seconds integer default 120,
  p_run_ids uuid[] default null
)
returns setof public.workflow_schedule_runs
language sql
security definer
set search_path = public
as $$
  with candidates as (
    select r.id
    from public.workflow_schedule_runs r
    where r.status in ('queued', 'retrying')
      and (r.locked_until is null or r.locked_until < now())
      and (r.next_retry_at is null or r.next_retry_at <= now())
      and (p_run_ids is null or r.id = any(p_run_ids))
    order by coalesce(r.next_retry_at, r.created_at) asc, r.created_at asc
    for update skip locked
    limit greatest(1, p_batch_size)
  )
  update public.workflow_schedule_runs r
  set
    status = 'running',
    attempt_count = coalesce(r.attempt_count, 0) + 1,
    locked_until = now() + make_interval(secs => greatest(15, p_lock_seconds)),
    next_retry_at = null
  from candidates c
  where r.id = c.id
  returning r.*;
$$;

revoke all on function public.claim_due_schedule_runs(integer, integer, uuid[]) from public;
revoke all on function public.claim_due_schedule_runs(integer, integer, uuid[]) from anon;
revoke all on function public.claim_due_schedule_runs(integer, integer, uuid[]) from authenticated;
grant execute on function public.claim_due_schedule_runs(integer, integer, uuid[]) to service_role;
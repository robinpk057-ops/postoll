-- Per-platform result of each scheduled run, shown to the user on Publish History.
alter table public.workflow_schedule_runs
  add column if not exists platform_results jsonb;

-- Already applied manually on production; keeps fresh environments in sync.
alter table public.publications
  alter column account_id drop not null;

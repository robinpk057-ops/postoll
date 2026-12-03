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

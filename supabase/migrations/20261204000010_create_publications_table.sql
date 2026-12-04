create table if not exists public.publications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  account_id uuid not null references public.accounts(id) on delete restrict,
  platform text not null,
  content_id uuid,
  calendar_post_id uuid references public.calendar_posts(id) on delete set null,
  schedule_run_id uuid references public.workflow_schedule_runs(id) on delete set null,
  external_post_id text,
  status text not null default 'published',
  published_at timestamp with time zone not null default now(),
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamp with time zone not null default now()
);

create index if not exists idx_publications_user_created
  on public.publications (user_id, created_at desc);

create index if not exists idx_publications_account_published
  on public.publications (account_id, published_at desc);

create unique index if not exists uq_publications_run_account_platform
  on public.publications (schedule_run_id, account_id, platform)
  where schedule_run_id is not null;

create unique index if not exists uq_publications_calendar_account_platform
  on public.publications (calendar_post_id, account_id, platform)
  where calendar_post_id is not null;

alter table public.publications enable row level security;

drop policy if exists publications_select_own on public.publications;
create policy publications_select_own
  on public.publications
  for select
  to authenticated
  using (user_id = auth.uid());
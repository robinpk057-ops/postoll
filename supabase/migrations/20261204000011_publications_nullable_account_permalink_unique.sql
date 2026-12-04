alter table public.publications
  add column if not exists permalink text;

alter table public.publications
  alter column account_id drop not null;

do $$
declare
  fk_name text;
begin
  select tc.constraint_name into fk_name
  from information_schema.table_constraints tc
  join information_schema.key_column_usage kcu
    on tc.constraint_name = kcu.constraint_name
   and tc.table_schema = kcu.table_schema
  where tc.table_schema = 'public'
    and tc.table_name = 'publications'
    and tc.constraint_type = 'FOREIGN KEY'
    and kcu.column_name = 'account_id'
  limit 1;

  if fk_name is not null then
    execute format('alter table public.publications drop constraint %I', fk_name);
  end if;
end $$;

alter table public.publications
  add constraint publications_account_id_fkey
  foreign key (account_id) references public.accounts(id) on delete set null;

create unique index if not exists uq_publications_platform_external_post_id
  on public.publications (platform, external_post_id)
  where external_post_id is not null;
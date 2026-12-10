-- BATCH 3: restore "own rows only" access for tables that link to a user through workflows.
-- Additive: creates policies only; drops only the same-named policies so it is safe to re-run.
-- A row is "mine" when its workflow belongs to me (workflows.user_id = auth.uid()).

-- ---------- workflow_settings (full access to own workflows' settings)
drop policy if exists workflow_settings_select_own on public.workflow_settings;
drop policy if exists workflow_settings_insert_own on public.workflow_settings;
drop policy if exists workflow_settings_update_own on public.workflow_settings;
drop policy if exists workflow_settings_delete_own on public.workflow_settings;

create policy workflow_settings_select_own on public.workflow_settings for select to authenticated
  using (exists (select 1 from public.workflows w where w.id = workflow_settings.workflow_id and w.user_id = auth.uid()));
create policy workflow_settings_insert_own on public.workflow_settings for insert to authenticated
  with check (exists (select 1 from public.workflows w where w.id = workflow_settings.workflow_id and w.user_id = auth.uid()));
create policy workflow_settings_update_own on public.workflow_settings for update to authenticated
  using (exists (select 1 from public.workflows w where w.id = workflow_settings.workflow_id and w.user_id = auth.uid()))
  with check (exists (select 1 from public.workflows w where w.id = workflow_settings.workflow_id and w.user_id = auth.uid()));
create policy workflow_settings_delete_own on public.workflow_settings for delete to authenticated
  using (exists (select 1 from public.workflows w where w.id = workflow_settings.workflow_id and w.user_id = auth.uid()));

-- ---------- workflow_schedule
drop policy if exists workflow_schedule_select_own on public.workflow_schedule;
drop policy if exists workflow_schedule_insert_own on public.workflow_schedule;
drop policy if exists workflow_schedule_update_own on public.workflow_schedule;
drop policy if exists workflow_schedule_delete_own on public.workflow_schedule;

create policy workflow_schedule_select_own on public.workflow_schedule for select to authenticated
  using (exists (select 1 from public.workflows w where w.id = workflow_schedule.workflow_id and w.user_id = auth.uid()));
create policy workflow_schedule_insert_own on public.workflow_schedule for insert to authenticated
  with check (exists (select 1 from public.workflows w where w.id = workflow_schedule.workflow_id and w.user_id = auth.uid()));
create policy workflow_schedule_update_own on public.workflow_schedule for update to authenticated
  using (exists (select 1 from public.workflows w where w.id = workflow_schedule.workflow_id and w.user_id = auth.uid()))
  with check (exists (select 1 from public.workflows w where w.id = workflow_schedule.workflow_id and w.user_id = auth.uid()));
create policy workflow_schedule_delete_own on public.workflow_schedule for delete to authenticated
  using (exists (select 1 from public.workflows w where w.id = workflow_schedule.workflow_id and w.user_id = auth.uid()));

-- ---------- workflow_accounts (also: the account itself must be mine, so nobody can attach another user's account)
drop policy if exists workflow_accounts_select_own on public.workflow_accounts;
drop policy if exists workflow_accounts_insert_own on public.workflow_accounts;
drop policy if exists workflow_accounts_update_own on public.workflow_accounts;
drop policy if exists workflow_accounts_delete_own on public.workflow_accounts;

create policy workflow_accounts_select_own on public.workflow_accounts for select to authenticated
  using (exists (select 1 from public.workflows w where w.id = workflow_accounts.workflow_id and w.user_id = auth.uid()));
create policy workflow_accounts_insert_own on public.workflow_accounts for insert to authenticated
  with check (
    exists (select 1 from public.workflows w where w.id = workflow_accounts.workflow_id and w.user_id = auth.uid())
    and exists (select 1 from public.accounts a where a.id::text = workflow_accounts.account_id::text and a.user_id = auth.uid())
  );
create policy workflow_accounts_update_own on public.workflow_accounts for update to authenticated
  using (exists (select 1 from public.workflows w where w.id = workflow_accounts.workflow_id and w.user_id = auth.uid()))
  with check (
    exists (select 1 from public.workflows w where w.id = workflow_accounts.workflow_id and w.user_id = auth.uid())
    and exists (select 1 from public.accounts a where a.id::text = workflow_accounts.account_id::text and a.user_id = auth.uid())
  );
create policy workflow_accounts_delete_own on public.workflow_accounts for delete to authenticated
  using (exists (select 1 from public.workflows w where w.id = workflow_accounts.workflow_id and w.user_id = auth.uid()));

-- ---------- workflow_schedule_runs (READ ONLY for users; only the server writes runs)
drop policy if exists workflow_schedule_runs_select_own on public.workflow_schedule_runs;
create policy workflow_schedule_runs_select_own on public.workflow_schedule_runs for select to authenticated
  using (exists (select 1 from public.workflows w where w.id = workflow_schedule_runs.workflow_id and w.user_id = auth.uid()));

-- ---------- credit_transactions (READ ONLY for users; the ledger is written only by the server)
drop policy if exists credit_transactions_select_own on public.credit_transactions;
create policy credit_transactions_select_own on public.credit_transactions for select to authenticated
  using (auth.uid() = user_id);

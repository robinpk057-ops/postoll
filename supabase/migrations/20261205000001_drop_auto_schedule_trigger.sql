-- The trigger created a junk schedule slot (current UTC time, no content type)
-- and a queued run for every new workflow. The app creates real slots itself.
drop trigger if exists trg_auto_schedule_workflow on public.workflows;
drop function if exists public.auto_schedule_new_workflow();

-- The notifications tables were created with RLS policies but without table
-- privileges for the `authenticated` role, so the in-app bell read nothing.
-- Idempotent: safe to run on databases where these grants were applied by hand.
grant select on public.notifications to authenticated;
grant update (read_at) on public.notifications to authenticated;
grant select, insert, update on public.notification_preferences to authenticated;

# Baseline Schema Archive

0000_baseline.sql was moved here from supabase/migrations/ so supabase db push does not attempt to re-apply the historical baseline on existing environments.

If a target database already has the baseline schema applied, align migration history with:
npx supabase migration repair --status applied 0000

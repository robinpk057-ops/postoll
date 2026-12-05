-- Phase 2: Private media buckets with per-user folder RLS policies (<auth.uid()>/...).
-- Access requires authenticated ownership under <auth.uid()>/... or server-issued signed URLs.

INSERT INTO storage.buckets (id, name, public)
VALUES
  ('generated-media', 'generated-media', false),
  ('user-uploads', 'user-uploads', false),
  ('postoll-media', 'postoll-media', false)
ON CONFLICT (id) DO UPDATE
SET public = EXCLUDED.public;

DO $$
DECLARE
  b text;
BEGIN
  FOR b IN
    SELECT unnest(ARRAY['generated-media', 'user-uploads', 'postoll-media'])
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON storage.objects', b || '_select_own_folder');
    EXECUTE format('DROP POLICY IF EXISTS %I ON storage.objects', b || '_insert_own_folder');
    EXECUTE format('DROP POLICY IF EXISTS %I ON storage.objects', b || '_update_own_folder');
    EXECUTE format('DROP POLICY IF EXISTS %I ON storage.objects', b || '_delete_own_folder');

    EXECUTE format(
      'CREATE POLICY %I ON storage.objects FOR SELECT TO authenticated USING (bucket_id = %L AND (storage.foldername(name))[1] = auth.uid()::text)',
      b || '_select_own_folder', b
    );
    EXECUTE format(
      'CREATE POLICY %I ON storage.objects FOR INSERT TO authenticated WITH CHECK (bucket_id = %L AND (storage.foldername(name))[1] = auth.uid()::text)',
      b || '_insert_own_folder', b
    );
    EXECUTE format(
      'CREATE POLICY %I ON storage.objects FOR UPDATE TO authenticated USING (bucket_id = %L AND (storage.foldername(name))[1] = auth.uid()::text) WITH CHECK (bucket_id = %L AND (storage.foldername(name))[1] = auth.uid()::text)',
      b || '_update_own_folder', b, b
    );
    EXECUTE format(
      'CREATE POLICY %I ON storage.objects FOR DELETE TO authenticated USING (bucket_id = %L AND (storage.foldername(name))[1] = auth.uid()::text)',
      b || '_delete_own_folder', b
    );
  END LOOP;
END $$;
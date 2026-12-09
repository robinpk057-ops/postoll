-- Lets the worker settle the exact spend reservation for a shot on a later run.
ALTER TABLE public.video_shots
  ADD COLUMN IF NOT EXISTS spend_row_id uuid NULL;

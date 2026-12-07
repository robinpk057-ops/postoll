-- Optional permanent first line for every post of an upload workflow
-- (for example "Follow @account"). It is written at the very start of the
-- description, followed by the caption (the user's own or the AI-written one).
alter table public.workflows
  add column if not exists fixed_caption_line text;

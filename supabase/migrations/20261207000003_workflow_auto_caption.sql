-- Per-workflow "write a fresh caption for every post" setting.
-- auto_caption = true  -> the scheduler asks the AI for a new short caption and
--                         5 lowercase hashtags from content_idea on every repeat post.
-- auto_caption = false -> the stored caption is reused (previous behaviour).
alter table public.workflows
  add column if not exists auto_caption boolean not null default false,
  add column if not exists content_idea text;

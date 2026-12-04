create table if not exists public.oauth_state_nonces (
  nonce text primary key,
  expires_at timestamp with time zone not null,
  consumed_at timestamp with time zone not null default now()
);

create index if not exists idx_oauth_state_nonces_expires_at
  on public.oauth_state_nonces (expires_at);

alter table public.oauth_state_nonces enable row level security;
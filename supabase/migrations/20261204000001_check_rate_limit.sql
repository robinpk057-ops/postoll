create table if not exists public.rate_limits (
  rate_key text primary key,
  request_count integer not null default 0,
  window_started_at timestamptz not null default now()
);

create index if not exists idx_rate_limits_window_started_at
  on public.rate_limits (window_started_at);

create or replace function public.check_rate_limit(
  p_key text,
  p_max_requests integer,
  p_window_seconds integer
)
returns table (
  allowed boolean,
  remaining integer,
  reset_at timestamptz
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_now timestamptz := clock_timestamp();
  v_window interval := make_interval(secs => greatest(p_window_seconds, 1));
  v_row public.rate_limits%rowtype;
  v_next_count integer;
  v_window_start timestamptz;
begin
  perform pg_advisory_xact_lock(hashtext(p_key));

  select * into v_row
  from public.rate_limits
  where rate_key = p_key;

  if not found or v_row.window_started_at + v_window <= v_now then
    v_window_start := v_now;
    v_next_count := 1;

    insert into public.rate_limits (rate_key, request_count, window_started_at)
    values (p_key, v_next_count, v_window_start)
    on conflict (rate_key) do update
      set request_count = excluded.request_count,
          window_started_at = excluded.window_started_at;
  else
    v_window_start := v_row.window_started_at;
    v_next_count := v_row.request_count + 1;

    update public.rate_limits
    set request_count = v_next_count
    where rate_key = p_key;
  end if;

  if v_next_count > p_max_requests then
    return query select false, 0, v_window_start + v_window;
  else
    return query select true, greatest(p_max_requests - v_next_count, 0), v_window_start + v_window;
  end if;
end;
$$;

revoke all on function public.check_rate_limit(text, integer, integer) from public;
grant execute on function public.check_rate_limit(text, integer, integer) to service_role;
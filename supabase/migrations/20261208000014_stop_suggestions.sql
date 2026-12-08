create table public.stop_suggestions (
  name text primary key,
  body text not null,
  created_at timestamptz default now()
);

alter table public.stop_suggestions enable row level security;
revoke all on public.stop_suggestions from public, anon, authenticated, service_role;

create table public.suggestion_usage (
  day date primary key,
  calls int not null default 0
);

alter table public.suggestion_usage enable row level security;
revoke all on public.suggestion_usage from public, anon, authenticated, service_role;

create function public.get_stop_suggestion(p_name text)
returns text language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  cached text;
begin
  select body into cached from public.stop_suggestions where name = p_name;
  return cached;
end;
$$;

create function public.suggestion_calls_today()
returns int language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  used int;
begin
  select calls into used from public.suggestion_usage where day = current_date;
  return coalesce(used, 0);
end;
$$;

create function public.record_stop_suggestion(p_name text, p_body text)
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  insert into public.stop_suggestions (name, body) values (p_name, p_body)
    on conflict (name) do nothing;
  insert into public.suggestion_usage (day, calls) values (current_date, 1)
    on conflict (day) do update set calls = public.suggestion_usage.calls + 1;
end;
$$;

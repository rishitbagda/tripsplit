create table public.member_upi (
  trip_id uuid not null,
  member_id uuid not null,
  upi_id text not null check (length(upi_id) between 5 and 320),
  updated_at timestamptz default now(),
  primary key (trip_id, member_id),
  foreign key (trip_id, member_id) references public.members (trip_id, id)
);

alter table public.member_upi enable row level security;
revoke all on public.member_upi from public, anon, authenticated, service_role;

create function public.set_member_upi(p_trip_id uuid, p_session_token text, p_upi_id text)
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  actor public.members := public._lock_trip(p_trip_id, p_session_token, true, true);
  vpa text := nullif(regexp_replace(p_upi_id, '^[[:space:]]+|[[:space:]]+$', '', 'g'), '');
begin
  if not exists (select 1 from public.trips t where t.id = p_trip_id and t.base_currency = 'INR') then
    raise sqlstate 'PT400' using message = 'UPI IDs are available for INR trips only.';
  end if;

  if vpa is null then
    delete from public.member_upi u where u.trip_id = p_trip_id and u.member_id = actor.id;
    return;
  end if;

  -- PostgreSQL caps each regex repeat bound at 255. The first two atoms allow 2–256 characters.
  if length(vpa) > 320 or vpa collate "C" !~ '^[a-zA-Z0-9._-][a-zA-Z0-9._-]{1,255}@[a-zA-Z][a-zA-Z0-9]{1,63}$' then
    raise sqlstate 'PT400' using message = 'Enter a valid UPI ID, such as name@bank.';
  end if;

  insert into public.member_upi (trip_id, member_id, upi_id)
    values (p_trip_id, actor.id, vpa)
    on conflict (trip_id, member_id) do update
    set upi_id = excluded.upi_id, updated_at = pg_catalog.clock_timestamp();
end;
$$;

create function public.list_member_upi(p_trip_id uuid, p_session_token text)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp
as $$
begin
  perform public._trip_actor(p_trip_id, p_session_token);
  return coalesce((
    select jsonb_object_agg(u.member_id, u.upi_id)
    from public.member_upi u
    join public.trips t on t.id = u.trip_id and t.base_currency = 'INR'
    where u.trip_id = p_trip_id
  ), '{}'::jsonb);
end;
$$;

revoke execute on function public.set_member_upi(uuid,text,text), public.list_member_upi(uuid,text)
  from public, anon, authenticated;
grant execute on function public.set_member_upi(uuid,text,text), public.list_member_upi(uuid,text)
  to service_role;

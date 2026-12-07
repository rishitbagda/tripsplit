create table public.trip_recap_share (
  trip_id uuid primary key references public.trips,
  token text not null unique,
  created_by uuid,
  created_at timestamptz default now(),
  revoked_at timestamptz,
  foreign key (trip_id, created_by) references public.members(trip_id, id)
);

alter table public.trip_recap_share enable row level security;
revoke all on public.trip_recap_share from public, anon, authenticated, service_role;

create function public.enable_recap_share(p_trip_id uuid, p_session_token text)
returns text language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  actor public.members := public._lock_trip(p_trip_id, p_session_token, true);
  new_token text;
begin
  perform public._require_admin(actor);
  if not exists (select 1 from public.trips where id = p_trip_id and status = 'closed') then
    raise sqlstate 'PT409' using message = 'Close the trip before sharing its recap.';
  end if;

  new_token := encode(extensions.gen_random_bytes(32), 'hex');
  insert into public.trip_recap_share (trip_id, token, created_by)
    values (p_trip_id, new_token, actor.id)
  on conflict (trip_id) do update set token = excluded.token, created_by = excluded.created_by,
    created_at = excluded.created_at, revoked_at = null;
  return new_token;
end;
$$;

create function public.disable_recap_share(p_trip_id uuid, p_session_token text)
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
declare actor public.members := public._lock_trip(p_trip_id, p_session_token, true);
begin
  perform public._require_admin(actor);
  update public.trip_recap_share set revoked_at = clock_timestamp()
    where trip_id = p_trip_id and revoked_at is null;
end;
$$;

-- Read current link state independently of mutations so opening Analysis never rotates the link.
create function public.get_recap_share(p_trip_id uuid, p_session_token text)
returns text language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare actor public.members := public._trip_actor(p_trip_id, p_session_token);
begin
  perform public._require_admin(actor);
  if actor.left_at is not null then
    raise sqlstate 'PT403' using message = 'Member has left the trip';
  end if;
  return (select s.token from public.trip_recap_share s join public.trips t on t.id = s.trip_id
    where s.trip_id = p_trip_id and s.revoked_at is null and t.status = 'closed');
end;
$$;

create function public.get_recap_by_token(p_token text)
returns jsonb language sql stable security definer set search_path = public, pg_temp
as $$
  with shared as materialized (
    select t.* from public.trip_recap_share s join public.trips t on t.id = s.trip_id
    where s.token = p_token and s.revoked_at is null and t.status = 'closed'
  )
  select jsonb_build_object(
    'name', t.name,
    'route', case when route.stop_count >= 2 then route.names
      else to_jsonb(array_remove(array[t.origin, t.destination], null)) end,
    'start_date', t.start_date,
    'end_date', t.end_date,
    'base_currency', t.base_currency,
    'total_paise', t.close_analysis -> 'total_paise',
    'expense_count', (select count(*) from public.expenses e where e.trip_id = t.id and e.deleted_at is null),
    'travellers', (select coalesce(jsonb_agg(m.display_name order by m.display_name collate "C", m.id), '[]'::jsonb)
      from public.members m where m.trip_id = t.id),
    -- Rank before projection so the result includes neither member IDs nor
    -- the rest of the private spending breakdown.
    'biggest_spender', (select jsonb_build_object('name', p ->> 'name', 'paise', p -> 'paid_paise')
      from jsonb_array_elements(t.close_analysis -> 'per_person') p
      where (p ->> 'paid_paise')::bigint > 0
      order by (p ->> 'paid_paise')::bigint desc, (p ->> 'name') collate "C", (p ->> 'member_id') collate "C" limit 1),
    'costliest_day', (select jsonb_build_object('name', d.key, 'paise', d.value::bigint)
      from jsonb_each_text(t.close_analysis -> 'by_day') d where d.value::bigint > 0
      order by d.value::bigint desc, d.key collate "C" limit 1),
    'top_category', (select jsonb_build_object('name', c.key, 'paise', c.value::bigint)
      from jsonb_each_text(t.close_analysis -> 'by_category') c where c.value::bigint > 0
      order by c.value::bigint desc, c.key collate "C" limit 1),
    'settlement_plan', (select coalesce(jsonb_agg(jsonb_build_object(
      'from', payer.display_name, 'to', recipient.display_name,
      'paise', move.transfer -> 'amountPaise') order by move.position), '[]'::jsonb)
      from jsonb_array_elements(t.close_analysis #> '{settlement,transfers}') with ordinality move(transfer, position)
      join public.members payer on payer.trip_id = t.id and payer.id = (move.transfer ->> 'from')::uuid
      join public.members recipient on recipient.trip_id = t.id and recipient.id = (move.transfer ->> 'to')::uuid)
  )
  from shared t
  cross join lateral (select count(*) as stop_count, jsonb_agg(s.name order by s.position) as names
    from public.stops s where s.trip_id = t.id) route;
$$;

revoke execute on function public.enable_recap_share(uuid,text), public.disable_recap_share(uuid,text),
  public.get_recap_share(uuid,text), public.get_recap_by_token(text) from public, anon, authenticated;
grant execute on function public.enable_recap_share(uuid,text), public.disable_recap_share(uuid,text),
  public.get_recap_share(uuid,text), public.get_recap_by_token(text) to service_role;

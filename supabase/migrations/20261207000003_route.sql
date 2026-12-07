alter table public.legs
  drop constraint legs_trip_id_from_stop_id_fkey,
  drop constraint legs_trip_id_to_stop_id_fkey,
  add foreign key (trip_id, from_stop_id) references public.stops (trip_id, id) on delete cascade,
  add foreign key (trip_id, to_stop_id) references public.stops (trip_id, id) on delete cascade;

-- Stage 1 allowed arbitrary distinct positions. Normalize to zero-based slots
-- while preserving the order of any routes already present.
with ordered as (
  select s.trip_id, s.id, row_number() over (partition by s.trip_id order by s.position) - 1 as position
  from public.stops s
)
update public.stops s set position = ordered.position
from ordered where s.trip_id = ordered.trip_id and s.id = ordered.id
  and s.position <> ordered.position;

create function public._lock_route(target uuid, token text, expected int)
returns public.members language plpgsql set search_path = public, pg_temp
as $$
declare actor public.members := public._lock_trip(target, token);
begin
  if (select t.route_version from public.trips t where t.id = target) is distinct from expected then
    raise sqlstate 'PT409' using message = 'Route version conflict';
  end if;
  return actor;
end;
$$;

create function public._route_changed(target uuid, actor uuid, action text, payload jsonb default null)
returns int language plpgsql set search_path = public, pg_temp
as $$
declare next_version int;
begin
  update public.trips t set route_version = t.route_version + 1
    where t.id = target returning t.route_version into next_version;
  perform public._activity(target, actor, action, payload);
  return next_version;
end;
$$;

-- Keep explicit modes on surviving adjacent pairs and default new pairs to car.
create function public._sync_legs(target uuid)
returns void language plpgsql set search_path = public, pg_temp
as $$
begin
  delete from public.legs l where l.trip_id = target and not exists (
    select 1 from public.stops a join public.stops b
      on b.trip_id = a.trip_id and b.position = a.position + 1
    where a.trip_id = target and a.id = l.from_stop_id and b.id = l.to_stop_id
  );
  insert into public.legs (id, trip_id, from_stop_id, to_stop_id, mode)
    select pg_catalog.gen_random_uuid(), target, a.id, b.id, 'car'
    from public.stops a join public.stops b
      on b.trip_id = a.trip_id and b.position = a.position + 1
    where a.trip_id = target
    on conflict (trip_id, from_stop_id, to_stop_id) do nothing;
end;
$$;

create function public._write_stop(
  target uuid, token text, stop uuid, expected int, name text, "position" int,
  arrival timestamptz, departure timestamptz, duration interval, notes text
)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare
  actor public.members := public._lock_route(target, token, expected);
  stop_count int := (select count(*) from public.stops s where s.trip_id = target);
  old_position int;
  saved public.stops;
  action text;
begin
  if stop is not null then
    select s.position into old_position from public.stops s where s.trip_id = target and s.id = stop;
    if not found then raise sqlstate 'PT404' using message = 'Stop not found'; end if;
  end if;
  if nullif(btrim(name), '') is null or position is null or position < 0
    or position > stop_count - (case when stop is null then 0 else 1 end)
    or arrival > departure or not isfinite(arrival) or not isfinite(departure)
    or duration < interval '0' or not isfinite(duration) then
    raise sqlstate 'PT400' using message = 'Invalid stop name, position, schedule or stay duration';
  end if;

  if stop is null then
    update public.stops s set position = s.position + 1 where s.trip_id = target and s.position >= $6;
    insert into public.stops (id, trip_id, name, position, planned_arrival, planned_departure, stay_duration, notes)
      values (pg_catalog.gen_random_uuid(), target, name, position, arrival, departure, duration, notes)
      returning * into saved;
    action := 'add_stop';
  else
    if position < old_position then
      update public.stops s set position = s.position + 1
        where s.trip_id = target and s.position >= $6 and s.position < old_position;
    elsif position > old_position then
      update public.stops s set position = s.position - 1
        where s.trip_id = target and s.position > old_position and s.position <= $6;
    end if;
    update public.stops s set name = $5, position = $6, planned_arrival = arrival,
      planned_departure = departure, stay_duration = duration, notes = $10
      where s.trip_id = target and s.id = stop returning s.* into saved;
    action := 'edit_stop';
  end if;
  perform public._sync_legs(target);
  return jsonb_build_object('stop', to_jsonb(saved), 'route_version',
    public._route_changed(target, actor.id, action, jsonb_build_object('stop_id', saved.id)));
end;
$$;

create function public.add_stop(
  trip_id uuid, session_token text, expected_route_version int, name text, "position" int,
  planned_arrival timestamptz default null, planned_departure timestamptz default null,
  stay_duration interval default null, notes text default null
)
returns jsonb language sql security definer set search_path = public, pg_temp
as $$
  select public._write_stop($1, $2, null, $3, $4, $5, $6, $7, $8, $9);
$$;

create function public.edit_stop(
  trip_id uuid, session_token text, stop_id uuid, expected_route_version int, name text, "position" int,
  planned_arrival timestamptz default null, planned_departure timestamptz default null,
  stay_duration interval default null, notes text default null
)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if $3 is null then raise sqlstate 'PT400' using message = 'Stop ID is required'; end if;
  return public._write_stop($1, $2, $3, $4, $5, $6, $7, $8, $9, $10);
end;
$$;

create function public.remove_stop(trip_id uuid, session_token text, stop_id uuid, expected_route_version int)
returns int language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  actor public.members := public._lock_route($1, $2, $4);
  old_position int;
begin
  delete from public.stops s where s.trip_id = $1 and s.id = $3 returning s.position into old_position;
  if not found then raise sqlstate 'PT404' using message = 'Stop not found'; end if;
  update public.stops s set position = s.position - 1 where s.trip_id = $1 and s.position > old_position;
  perform public._sync_legs($1);
  return public._route_changed($1, actor.id, 'remove_stop', jsonb_build_object('stop_id', $3));
end;
$$;

create function public.reorder_stops(
  trip_id uuid, session_token text, ordered_stop_ids uuid[], expected_route_version int
)
returns int language plpgsql security definer set search_path = public, pg_temp
as $$
declare actor public.members := public._lock_route($1, $2, $4);
begin
  if $3 is null or array_ndims($3) > 1
    or cardinality($3) <> (select count(*) from public.stops s where s.trip_id = $1)
    or cardinality($3) <> (select count(*) from public.stops s where s.trip_id = $1 and s.id = any($3)) then
    raise sqlstate 'PT400' using message = 'Order must list every trip stop exactly once';
  end if;
  update public.stops s set position = ordered.ordinality - 1
    from unnest($3) with ordinality as ordered(id, ordinality)
    where s.trip_id = $1 and s.id = ordered.id;
  perform public._sync_legs($1);
  return public._route_changed($1, actor.id, 'reorder_stops');
end;
$$;

create function public.set_leg_mode(
  trip_id uuid, session_token text, from_stop_id uuid, to_stop_id uuid, mode text, expected_route_version int
)
returns int language plpgsql security definer set search_path = public, pg_temp
as $$
declare actor public.members := public._lock_route($1, $2, $6);
begin
  if $5 is null or $5 not in ('car','bus','train','flight','bike','walk') then
    raise sqlstate 'PT400' using message = 'Invalid leg mode';
  end if;
  update public.legs l set mode = $5
    where l.trip_id = $1 and l.from_stop_id = $3 and l.to_stop_id = $4;
  if not found then raise sqlstate 'PT404' using message = 'Adjacent route leg not found'; end if;
  return public._route_changed($1, actor.id, 'set_leg_mode',
    jsonb_build_object('from_stop_id', $3, 'to_stop_id', $4, 'mode', $5));
end;
$$;

revoke execute on function public._lock_route(uuid,text,int),
  public._route_changed(uuid,uuid,text,jsonb), public._sync_legs(uuid),
  public._write_stop(uuid,text,uuid,int,text,int,timestamptz,timestamptz,interval,text)
from public, anon, authenticated, service_role;

revoke execute on function public.add_stop(uuid,text,int,text,int,timestamptz,timestamptz,interval,text),
  public.edit_stop(uuid,text,uuid,int,text,int,timestamptz,timestamptz,interval,text),
  public.remove_stop(uuid,text,uuid,int), public.reorder_stops(uuid,text,uuid[],int),
  public.set_leg_mode(uuid,text,uuid,uuid,text,int)
from public, anon, authenticated;

grant execute on function public.add_stop(uuid,text,int,text,int,timestamptz,timestamptz,interval,text),
  public.edit_stop(uuid,text,uuid,int,text,int,timestamptz,timestamptz,interval,text),
  public.remove_stop(uuid,text,uuid,int), public.reorder_stops(uuid,text,uuid[],int),
  public.set_leg_mode(uuid,text,uuid,uuid,text,int)
to service_role;

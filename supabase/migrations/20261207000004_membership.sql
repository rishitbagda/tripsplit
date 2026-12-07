create function public._validate_trip_settings(name text, start_date date, end_date date)
returns void language plpgsql immutable set search_path = public, pg_temp
as $$
begin
  if nullif(btrim(name), '') is null
    or (start_date is not null and not public._trip_date(start_date))
    or (end_date is not null and not public._trip_date(end_date))
    or start_date > end_date then
    raise sqlstate 'PT400' using message = 'Invalid trip name or dates';
  end if;
end;
$$;

-- Owner-only overloads support a historical clock and ordered member IDs for
-- the demo. The public entry points use the same implementations.
create function public.create_trip(
  name text, origin text, destination text, start_date date, end_date date,
  base_currency text, admin_name text, time_zone text, event_at timestamptz, admin_id uuid,
  out trip_id uuid, out join_code text, out session_token text
)
returns record language plpgsql set search_path = public, pg_temp
as $$
begin
  perform public._validate_trip_settings($1, $4, $5);
  if nullif(btrim($7), '') is null or nullif(btrim(coalesce($6, 'INR')), '') is null
    or not exists (select 1 from pg_catalog.pg_timezone_names z where z.name = $8) then
    raise sqlstate 'PT400' using message = 'Invalid administrator, currency or trip time zone';
  end if;
  loop
    join_code := pg_catalog.upper(pg_catalog.encode(extensions.gen_random_bytes(6), 'hex'));
    insert into public.trips (name, origin, destination, start_date, end_date, base_currency, join_code,
      time_zone, created_at)
    values ($1, $2, $3, $4, $5, coalesce($6, 'INR'), join_code, $8, $9)
    on conflict on constraint trips_join_code_key do nothing
    returning trips.id into trip_id;
    exit when found;
  end loop;
  session_token := pg_catalog.encode(extensions.gen_random_bytes(32), 'hex');
  insert into public.members (id, trip_id, display_name, role, joined_date, joined_at, token_digest)
  values ($10, trip_id, $7, 'admin', ($9 at time zone $8)::date, $9,
    pg_catalog.encode(extensions.digest(session_token, 'sha256'), 'hex'));
  perform public._activity(trip_id, $10, 'create_trip');
end;
$$;

create or replace function public.create_trip(
  name text, origin text, destination text, start_date date, end_date date,
  base_currency text, admin_name text, out trip_id uuid, out join_code text, out session_token text
)
returns record language sql security definer set search_path = public, pg_temp
as $$
  select * from public.create_trip($1, $2, $3, $4, $5, $6, $7, 'UTC',
    pg_catalog.clock_timestamp(), pg_catalog.gen_random_uuid());
$$;

create function public.create_trip(
  name text, origin text, destination text, start_date date, end_date date,
  base_currency text, admin_name text, time_zone text,
  out trip_id uuid, out join_code text, out session_token text
)
returns record language sql security definer set search_path = public, pg_temp
as $$
  select * from public.create_trip($1, $2, $3, $4, $5, $6, $7, $8,
    pg_catalog.clock_timestamp(), pg_catalog.gen_random_uuid());
$$;

create function public.join_trip(
  join_code text, display_name text, event_at timestamptz, new_member_id uuid,
  out member_id uuid, out session_token text
)
returns record language plpgsql set search_path = public, pg_temp
as $$
declare
  target public.trips;
  joined timestamptz;
begin
  select t.* into target from public.trips t where t.join_code = $1 for update;
  if not found then raise sqlstate 'PT404' using message = 'Trip not found'; end if;
  if target.status <> 'open' then raise sqlstate 'PT409' using message = 'Trip is closed'; end if;
  if nullif(btrim($2), '') is null then raise sqlstate 'PT400' using message = 'Member name is required'; end if;
  if exists (select 1 from public.members m where m.trip_id = target.id and m.display_name = $2) then
    raise sqlstate 'PT409' using message = 'Member name is already in use';
  end if;
  joined := coalesce($3, pg_catalog.clock_timestamp());
  member_id := $4;
  session_token := pg_catalog.encode(extensions.gen_random_bytes(32), 'hex');
  insert into public.members (id, trip_id, display_name, joined_date, joined_at, token_digest)
  values (member_id, target.id, $2, (joined at time zone target.time_zone)::date, joined,
    pg_catalog.encode(extensions.digest(session_token, 'sha256'), 'hex'));
  perform public._activity(target.id, member_id, 'join_trip');
end;
$$;

create or replace function public.join_trip(
  join_code text, display_name text, out member_id uuid, out session_token text
)
returns record language sql security definer set search_path = public, pg_temp
as $$
  select * from public.join_trip($1, $2, null, pg_catalog.gen_random_uuid());
$$;

create function public._require_admin(actor public.members)
returns void language plpgsql immutable set search_path = public, pg_temp
as $$
begin
  if actor.role is distinct from 'admin' then
    raise sqlstate 'PT403' using message = 'Administrator role required';
  end if;
end;
$$;

create function public._preserve_admin(target uuid, member uuid)
returns void language plpgsql stable set search_path = public, pg_temp
as $$
begin
  if not exists (select 1 from public.members m
      where m.trip_id = target and m.id <> member and m.role = 'admin' and m.left_at is null) then
    raise sqlstate 'PT409' using message = 'Trip must retain an active administrator';
  end if;
end;
$$;

create function public._leave_trip(target uuid, actor uuid, member uuid, action text)
returns timestamptz language plpgsql set search_path = public, pg_temp
as $$
declare
  departing public.members;
  departed_at timestamptz := pg_catalog.clock_timestamp();
begin
  select m.* into departing from public.members m where m.trip_id = target and m.id = member;
  if not found then raise sqlstate 'PT404' using message = 'Member not found'; end if;
  if departing.left_at is not null then return departing.left_at; end if;
  if departing.role = 'admin' then perform public._preserve_admin(target, member); end if;
  update public.members m set left_at = departed_at,
    left_date = greatest(m.joined_date,
      (departed_at at time zone (select t.time_zone from public.trips t where t.id = target))::date)
    where m.trip_id = target and m.id = member;
  perform public._activity(target, actor, action, jsonb_build_object('member_id', member));
  return departed_at;
end;
$$;

create function public.leave_trip(trip_id uuid, session_token text)
returns timestamptz language plpgsql security definer set search_path = public, pg_temp
as $$
declare actor public.members := public._lock_trip($1, $2, false, true);
begin
  return public._leave_trip($1, actor.id, actor.id, 'leave_trip');
end;
$$;

create function public.mark_left(trip_id uuid, session_token text, member_id uuid)
returns timestamptz language plpgsql security definer set search_path = public, pg_temp
as $$
declare actor public.members := public._lock_trip($1, $2);
begin
  perform public._require_admin(actor);
  return public._leave_trip($1, actor.id, $3, 'mark_left');
end;
$$;

create function public.update_trip_settings(
  trip_id uuid, session_token text, name text, start_date date, end_date date
)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  actor public.members := public._lock_trip($1, $2);
  result public.trips;
begin
  perform public._require_admin(actor);
  perform public._validate_trip_settings($3, $4, $5);
  update public.trips t set name = $3, start_date = $4, end_date = $5
    where t.id = $1 returning t.* into result;
  perform public._activity($1, actor.id, 'update_trip_settings');
  return to_jsonb(result);
end;
$$;

create function public.set_member_role(trip_id uuid, session_token text, member_id uuid, role text)
returns text language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  actor public.members := public._lock_trip($1, $2);
  member public.members;
begin
  perform public._require_admin(actor);
  if $4 is null or $4 not in ('admin', 'member') then
    raise sqlstate 'PT400' using message = 'Invalid member role';
  end if;
  select m.* into member from public.members m where m.trip_id = $1 and m.id = $3;
  if not found then raise sqlstate 'PT404' using message = 'Member not found'; end if;
  if member.left_at is not null then raise sqlstate 'PT409' using message = 'Member has left the trip'; end if;
  if $4 = member.role then return member.role; end if;
  if $4 = 'member' then perform public._preserve_admin($1, $3); end if;
  update public.members m set role = $4 where m.trip_id = $1 and m.id = $3;
  perform public._activity($1, actor.id, 'set_member_role', jsonb_build_object('member_id', $3, 'role', $4));
  return $4;
end;
$$;

revoke execute on function public._validate_trip_settings(text,date,date),
  public.create_trip(text,text,text,date,date,text,text,text,timestamptz,uuid),
  public.join_trip(text,text,timestamptz,uuid), public._require_admin(public.members),
  public._preserve_admin(uuid,uuid), public._leave_trip(uuid,uuid,uuid,text)
from public, anon, authenticated, service_role;

revoke execute on function public.create_trip(text,text,text,date,date,text,text,text),
  public.leave_trip(uuid,text), public.mark_left(uuid,text,uuid),
  public.update_trip_settings(uuid,text,text,date,date), public.set_member_role(uuid,text,uuid,text)
from public, anon, authenticated;

grant execute on function public.create_trip(text,text,text,date,date,text,text,text),
  public.leave_trip(uuid,text), public.mark_left(uuid,text,uuid),
  public.update_trip_settings(uuid,text,text,date,date), public.set_member_role(uuid,text,uuid,text)
to service_role;

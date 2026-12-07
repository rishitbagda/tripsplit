create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;

-- Each mutation runs in one RPC with all checks in the same transaction.
-- Stage 2 edits carry an expected version. Compare it and increment the version
-- in the same RPC as the edit, and reject the mutation if the version differs.
-- Return session tokens only to the caller and keep them out of application logs.

create function public.create_trip(
  name text,
  origin text,
  destination text,
  start_date date,
  end_date date,
  base_currency text,
  admin_name text,
  out trip_id uuid,
  out join_code text,
  out session_token text
)
returns record
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  loop
    join_code := pg_catalog.upper(pg_catalog.encode(extensions.gen_random_bytes(6), 'hex'));
    insert into public.trips (name, origin, destination, start_date, end_date, base_currency, join_code)
      values ($1, $2, $3, $4, $5, coalesce($6, 'INR'), join_code)
      on conflict on constraint trips_join_code_key do nothing
      returning trips.id into trip_id;
    exit when found;
  end loop;

  session_token := pg_catalog.encode(extensions.gen_random_bytes(32), 'hex');
  insert into public.members (id, trip_id, display_name, role, joined_date, token_digest)
    values (pg_catalog.gen_random_uuid(), trip_id, $7, 'admin',
      (pg_catalog.now() at time zone 'UTC')::date,
      pg_catalog.encode(extensions.digest(session_token, 'sha256'), 'hex'));
end;
$$;

create function public.join_trip(
  join_code text,
  display_name text,
  out member_id uuid,
  out session_token text
)
returns record
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  target_trip_id uuid;
  target_status text;
begin
  select t.id, t.status into target_trip_id, target_status
    from public.trips as t
    where t.join_code = $1
    for update;

  if not found then
    raise exception 'Trip not found' using errcode = 'P0002';
  end if;
  if target_status = 'closed' then
    raise exception 'Trip is closed' using errcode = 'P0001';
  end if;

  member_id := pg_catalog.gen_random_uuid();
  session_token := pg_catalog.encode(extensions.gen_random_bytes(32), 'hex');
  insert into public.members (id, trip_id, display_name, joined_date, token_digest)
    values (member_id, target_trip_id, $2,
      (pg_catalog.now() at time zone 'UTC')::date,
      pg_catalog.encode(extensions.digest(session_token, 'sha256'), 'hex'));
end;
$$;

revoke execute on function public.create_trip(text, text, text, date, date, text, text)
  from public, anon, authenticated;
revoke execute on function public.join_trip(text, text)
  from public, anon, authenticated;
grant execute on function public.create_trip(text, text, text, date, date, text, text)
  to service_role;
grant execute on function public.join_trip(text, text)
  to service_role;

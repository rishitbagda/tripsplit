-- Demo seeding opt-in that works on managed Postgres (Supabase).
-- Migration 07 gated seed_demo_trip on ALTER DATABASE ... SET, which hosted
-- Postgres does not permit. The gate moves to an owner-only flag table.
create table public._internal_flags (
  name text primary key,
  enabled boolean not null default false
);
revoke all on public._internal_flags from public, anon, authenticated, service_role;

create or replace function public.seed_demo_trip(trip_id uuid, session_token text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  actor public.members := public._lock_trip($1, $2);
  demo record;
  riya record;
  karan record;
  neha record;
  members uuid[];
  first_three uuid[];
  delhi uuid;
  jaipur uuid;
  ajmer uuid;
  pushkar uuid;
  udaipur uuid;
  changed jsonb;
  version int := 1;
  day1 timestamptz := timestamptz '2026-12-12 09:00:00+05:30';
  day4 timestamptz := timestamptz '2026-12-15 09:00:00+05:30';
begin
  perform public._require_admin(actor);
  -- Only a flag row written by the database owner through direct SQL enables this.
  -- The flag table has no API role grants, so no request, role or session
  -- setting can enable the endpoint. (pg_db_role_setting is not writable on
  -- managed Postgres such as Supabase, so a GUC-based opt-in cannot work there.)
  if not exists (
    select 1 from public._internal_flags f
    where f.name = 'demo_seed' and f.enabled
  ) then
    raise sqlstate 'PT403' using message = 'Demo seeding is disabled';
  end if;

  members := array(select id from (
    select pg_catalog.gen_random_uuid() as id from generate_series(1, 4)
  ) generated order by id);
  first_three := members[1:3];
  select * into demo from public.create_trip('Rajasthan Trip', 'Delhi', 'Udaipur',
    date '2026-12-12', date '2026-12-17', 'INR', 'Aman', 'Asia/Kolkata', day1, members[1]);
  select * into riya from public.join_trip(demo.join_code, 'Riya', day1, members[2]);
  select * into karan from public.join_trip(demo.join_code, 'Karan', day1, members[3]);

  changed := public.add_stop(demo.trip_id, demo.session_token, version, 'Delhi', 0);
  delhi := (changed #>> '{stop,id}')::uuid;
  version := (changed ->> 'route_version')::int;
  changed := public.add_stop(demo.trip_id, demo.session_token, version, 'Jaipur', 1);
  jaipur := (changed #>> '{stop,id}')::uuid;
  version := (changed ->> 'route_version')::int;
  changed := public.add_stop(demo.trip_id, demo.session_token, version, 'Pushkar', 2);
  pushkar := (changed #>> '{stop,id}')::uuid;
  version := (changed ->> 'route_version')::int;
  changed := public.add_stop(demo.trip_id, demo.session_token, version, 'Udaipur', 3);
  udaipur := (changed #>> '{stop,id}')::uuid;
  version := (changed ->> 'route_version')::int;
  version := public.set_leg_mode(demo.trip_id, demo.session_token, delhi, jaipur, 'train', version);
  version := public.set_leg_mode(demo.trip_id, demo.session_token, pushkar, udaipur, 'bus', version);

  perform public.create_expense(demo.trip_id, demo.session_token, pg_catalog.gen_random_uuid(),
    'Hotel', members[1], 900000, date '2026-12-12', 'stay', 'equal', first_three, is_fixed => true);
  perform public.create_expense(demo.trip_id, riya.session_token, pg_catalog.gen_random_uuid(),
    'Dinner', members[2], 240000, date '2026-12-13', 'food', 'equal', first_three);

  -- Simulate the day-three route edit before Neha joins on day four.
  changed := public.add_stop(demo.trip_id, karan.session_token, version, 'Ajmer', 4);
  ajmer := (changed #>> '{stop,id}')::uuid;
  version := (changed ->> 'route_version')::int;
  version := public.reorder_stops(demo.trip_id, karan.session_token,
    array[delhi, jaipur, ajmer, pushkar, udaipur], version);
  perform public.set_leg_mode(demo.trip_id, karan.session_token, ajmer, pushkar, 'car', version);
  perform public.create_expense(demo.trip_id, demo.session_token, pg_catalog.gen_random_uuid(),
    'Chai', members[1], 40000, date '2026-12-14', 'food', 'equal', first_three);

  select * into neha from public.join_trip(demo.join_code, 'Neha', day4, members[4]);
  perform public.create_expense(demo.trip_id, karan.session_token, pg_catalog.gen_random_uuid(),
    'Scooter', members[3], 120000, date '2026-12-15', 'transport', 'equal', members);
  perform public.create_expense(demo.trip_id, riya.session_token, pg_catalog.gen_random_uuid(),
    'Cafe', members[2], 180000, date '2026-12-15', 'food', 'equal', members);
  perform public.create_expense(demo.trip_id, neha.session_token, pg_catalog.gen_random_uuid(),
    'Boat', members[4], 200000, date '2026-12-16', 'activities', 'equal', members);
  perform public.create_expense(demo.trip_id, demo.session_token, pg_catalog.gen_random_uuid(),
    'Palace', members[1], 120000, date '2026-12-16', 'activities', 'equal', members);

  -- Assign the generated demo activity to its simulated itinerary dates.
  with events as (
    select log.id, log.sequence_id, case
      when e.id is not null then e.expense_date
      when log.actor_member_id = members[4] then date '2026-12-15'
      when log.actor_member_id = members[3] and log.action <> 'join_trip' then date '2026-12-14'
      else date '2026-12-12'
    end as event_day
    from public.activity_log log
    left join public.expenses e on e.trip_id = log.trip_id and e.id::text = log.payload ->> 'expense_id'
    where log.trip_id = demo.trip_id
  ), timeline as (
    select id, ((event_day + time '09:00') at time zone 'Asia/Kolkata')
      + (row_number() over (partition by event_day order by sequence_id) - 1)
        * interval '1 minute' as event_at
    from events
  )
  update public.activity_log log set created_at = timeline.event_at
    from timeline where log.trip_id = demo.trip_id and log.id = timeline.id;

  return jsonb_build_object('trip_id', demo.trip_id, 'join_code', demo.join_code,
    'members', jsonb_build_object(
      'Aman', jsonb_build_object('id', members[1], 'session_token', demo.session_token),
      'Riya', jsonb_build_object('id', members[2], 'session_token', riya.session_token),
      'Karan', jsonb_build_object('id', members[3], 'session_token', karan.session_token),
      'Neha', jsonb_build_object('id', members[4], 'session_token', neha.session_token)));
end;
$$;

revoke execute on function public.seed_demo_trip(uuid,text) from public, anon, authenticated;
grant execute on function public.seed_demo_trip(uuid,text) to service_role;

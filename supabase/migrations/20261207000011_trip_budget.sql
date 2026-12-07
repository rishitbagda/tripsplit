create function public._valid_budget_categories(limits jsonb)
returns boolean language plpgsql immutable strict set search_path = public, pg_temp
as $$
declare
  entry record;
  amount numeric;
begin
  if jsonb_typeof(limits) <> 'object' then return false; end if;
  for entry in select key, value from jsonb_each(limits) loop
    if entry.key not in ('stay', 'food', 'transport', 'activities', 'shopping', 'other')
       or jsonb_typeof(entry.value) <> 'number' then
      return false;
    end if;
    amount := (entry.value #>> '{}')::numeric;
    if amount < 1 or amount > 9223372036854775807 or amount <> trunc(amount) then
      return false;
    end if;
  end loop;
  return true;
end;
$$;

revoke execute on function public._valid_budget_categories(jsonb) from public, anon, authenticated, service_role;

create table public.trip_budget (
  trip_id uuid primary key references public.trips,
  total_minor bigint check (total_minor > 0),
  category_minor jsonb not null default '{}'::jsonb check (public._valid_budget_categories(category_minor)),
  updated_by uuid,
  updated_at timestamptz default now(),
  foreign key (trip_id, updated_by) references public.members(trip_id, id),
  check (total_minor is not null or category_minor <> '{}'::jsonb)
);

alter table public.trip_budget enable row level security;
revoke all on public.trip_budget from public, anon, authenticated, service_role;

create function public.set_trip_budget(
  p_trip_id uuid, p_session_token text, p_total_minor bigint, p_category_minor jsonb
)
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  actor public.members := public._lock_trip(p_trip_id, p_session_token);
  limits jsonb := coalesce(p_category_minor, '{}'::jsonb);
begin
  if actor.role <> 'admin' then
    raise sqlstate 'PT403' using message = 'Only an active admin can change the trip budget.';
  end if;
  if p_total_minor <= 0 or not public._valid_budget_categories(limits) then
    raise sqlstate 'PT400' using message = 'Enter positive budget amounts for the total or supported categories.';
  end if;
  if p_total_minor is null and limits = '{}'::jsonb then
    delete from public.trip_budget b where b.trip_id = p_trip_id;
    return;
  end if;

  insert into public.trip_budget (trip_id, total_minor, category_minor, updated_by)
    values (p_trip_id, p_total_minor, limits, actor.id)
  on conflict (trip_id) do update
    set total_minor = excluded.total_minor, category_minor = excluded.category_minor,
        updated_by = excluded.updated_by, updated_at = clock_timestamp();
end;
$$;

create function public.get_trip_budget(p_trip_id uuid, p_session_token text)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp
as $$
begin
  perform public._trip_actor(p_trip_id, p_session_token);
  -- Transport minor units as strings so JSON clients preserve the whole bigint range.
  return (
    select jsonb_build_object('total_minor', b.total_minor::text, 'category_minor', coalesce((
      select jsonb_object_agg(l.key, ((l.value #>> '{}')::numeric::bigint)::text)
      from jsonb_each(b.category_minor) l
    ), '{}'::jsonb))
    from public.trip_budget b where b.trip_id = p_trip_id
  );
end;
$$;

revoke execute on function public.set_trip_budget(uuid,text,bigint,jsonb), public.get_trip_budget(uuid,text)
  from public, anon, authenticated;
grant execute on function public.set_trip_budget(uuid,text,bigint,jsonb), public.get_trip_budget(uuid,text)
  to service_role;

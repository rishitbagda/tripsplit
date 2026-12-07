alter table public.trips
  add column time_zone text not null default 'UTC',
  add column close_analysis jsonb;
alter table public.expenses
  add column notes text,
  add column split_mode text check (split_mode in ('equal', 'exact')),
  add column request_payload jsonb;
alter table public.activity_log
  add column sequence_id bigint generated always as identity;
create index stage2_activity_recent on public.activity_log (trip_id, sequence_id desc);
create index stage2_member_token on public.members (trip_id, token_digest);
create index stage2_active_expenses on public.expenses (trip_id, expense_date) where deleted_at is null;

create function public._trip_actor(target uuid, token text)
returns public.members language plpgsql stable
set search_path = public, pg_temp
as $$
declare actor public.members;
begin
  if token is null or token !~ '^[0-9a-f]{64}$' then
    raise sqlstate 'PT401' using message = 'Invalid trip session';
  end if;
  select m.* into actor from public.members m
    where m.trip_id = target
      and m.token_digest = pg_catalog.encode(extensions.digest(token, 'sha256'), 'hex');
  if not found then raise sqlstate 'PT401' using message = 'Invalid trip session'; end if;
  return actor;
end;
$$;

create function public._lock_trip(
  target uuid, token text, allow_closed boolean default false, allow_departed boolean default false
)
returns public.members language plpgsql
set search_path = public, pg_temp
as $$
declare
  trip_status text;
  actor public.members;
begin
  select t.status into trip_status from public.trips t where t.id = target for update;
  actor := public._trip_actor(target, token);
  if trip_status <> 'open' and not allow_closed then
    raise sqlstate 'PT409' using message = 'Trip is closed';
  end if;
  if actor.left_at is not null and not allow_departed then
    raise sqlstate 'PT403' using message = 'Member has left the trip';
  end if;
  return actor;
end;
$$;

create function public._activity(target uuid, actor uuid, action text, payload jsonb default null)
returns void language sql set search_path = public, pg_temp
as $$
  insert into public.activity_log (id, trip_id, actor_member_id, action, payload, created_at)
  values (pg_catalog.gen_random_uuid(), $1, $2, $3, $4, pg_catalog.clock_timestamp());
$$;

create function public._trip_date(value date)
returns boolean language sql immutable set search_path = public, pg_temp
as $$ select value between date '0001-01-01' and date '9999-12-31'; $$;

create function public.is_eligible(member public.members, expense_date date)
returns boolean language sql immutable strict set search_path = public, pg_temp
as $$
  select member.joined_date <= expense_date
    and (member.left_date is null or expense_date <= member.left_date);
$$;

create function public.suggest_participants(trip_id uuid, session_token text, expense_date date)
returns uuid[] language plpgsql stable security definer set search_path = public, pg_temp
as $$
begin
  perform public._trip_actor($1, $2);
  if public._trip_date($3) is not true then
    raise sqlstate 'PT400' using message = 'Invalid expense date';
  end if;
  return array(select m.id from public.members m
    where m.trip_id = $1 and public.is_eligible(m, $3) order by m.id);
end;
$$;

-- Mirrors lib/money splitEqual and splitExact at the transactional boundary.
create function public._split_shares(amount bigint, mode text, participants uuid[], shares jsonb)
returns table (member_id uuid, share_minor bigint)
language plpgsql immutable set search_path = public, pg_temp
as $$
declare
  participant_count int := coalesce(cardinality(participants), 0);
begin
  if amount is null or amount not between 0 and 9007199254740991
    or (mode = 'equal' and amount = 0)
    or participant_count = 0 or array_ndims(participants) <> 1
    or participant_count <> (select count(distinct id) from unnest(participants) as p(id))
    or mode is null or mode not in ('equal', 'exact') then
    raise sqlstate 'PT400' using message = 'Invalid amount, split mode or participant list';
  end if;
  if mode = 'equal' then
    if shares is not null then
      raise sqlstate 'PT400' using message = 'Exact shares require exact split mode';
    end if;
    return query select id, amount / participant_count
      + case when row_number() over (order by id) <= amount % participant_count then 1 else 0 end
      from unnest(participants) as p(id) order by id;
    return;
  end if;

  if jsonb_typeof(shares) is distinct from 'object' then
    raise sqlstate 'PT400' using message = 'Exact shares must be a member-to-paise object';
  end if;
  if (select count(*) from jsonb_object_keys(shares)) <> participant_count
    or exists (select 1 from unnest(participants) as p(id)
      where jsonb_typeof(shares -> id::text) is distinct from 'number') then
    raise sqlstate 'PT400' using message = 'Exact shares must match the selected participants';
  end if;
  if exists (select 1 from jsonb_each_text(shares) as e(id, value)
    where value::numeric not between 0 and 9007199254740991
       or trunc(value::numeric) <> value::numeric) then
    raise sqlstate 'PT400' using message = 'Each share must be a nonnegative safe integer in paise';
  end if;
  if (select sum(value::numeric) from jsonb_each_text(shares) as e(id, value)) <> amount then
    raise sqlstate 'PT400' using message = 'Shares must sum to the expense amount';
  end if;
  return query select id, (shares ->> id::text)::numeric::bigint
    from unnest(participants) as p(id) order by id;
end;
$$;

create function public._check_trip_spend(target uuid)
returns void language plpgsql set search_path = public, pg_temp
as $$
begin
  if (select sum(e.amount_minor) from public.expenses e
      where e.trip_id = target and e.deleted_at is null) > 9007199254740991 then
    raise sqlstate 'PT400' using message = 'Paise total exceeds the safe integer range';
  end if;
end;
$$;

create function public._expense_snapshot(target uuid, expense uuid)
returns jsonb language sql stable set search_path = public, pg_temp
as $$
  select (to_jsonb(e) - 'request_payload') || jsonb_build_object('splits', coalesce((
    select jsonb_agg(to_jsonb(s) order by s.member_id)
    from public.expense_splits s where s.trip_id = $1 and s.expense_id = $2
  ), '[]'::jsonb))
  from public.expenses e where e.trip_id = $1 and e.id = $2;
$$;

create function public._write_expense(
  target uuid, token text, expense uuid, expected_version int, request uuid,
  title text, payer uuid, amount bigint, day date, category text, mode text,
  participants uuid[], shares jsonb, notes text, fixed boolean
)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare
  actor public.members := public._lock_trip(target, token);
  existing public.expenses;
  payload jsonb;
  ineligible text;
  computed_shares jsonb;
  saved_id uuid := expense;
  action text;
begin
  if array_ndims(participants) > 1 then
    raise sqlstate 'PT400' using message = 'Participant list must be one-dimensional';
  end if;
  if expense is null and request is null then
    raise sqlstate 'PT400' using message = 'Request ID is required';
  end if;
  -- Picker order is immaterial. Keep duplicates in the fingerprint so invalid
  -- retries cannot be mistaken for the original payload.
  payload := jsonb_build_object('title', title, 'paid_by', payer, 'amount_paise', amount,
    'expense_date', day, 'category', category, 'split_mode', mode,
    'participants', array(select id from unnest(participants) as p(id) order by id),
    'exact_shares', shares, 'notes', notes, 'is_fixed', fixed);

  if expense is null then
    select e.* into existing from public.expenses e
      where e.trip_id = target and e.request_id = request::text;
    if found then
      if existing.request_payload is distinct from payload then
        raise sqlstate 'PT409' using message = 'Request ID already used with different expense data';
      end if;
      return public._expense_snapshot(target, existing.id);
    end if;
  else
    select e.* into existing from public.expenses e
      where e.trip_id = target and e.id = expense and e.deleted_at is null;
    if not found then raise sqlstate 'PT404' using message = 'Expense not found'; end if;
    if existing.version is distinct from expected_version then
      raise sqlstate 'PT409' using message = 'Expense version conflict';
    end if;
  end if;

  if nullif(btrim(title), '') is null or public._trip_date(day) is not true
    or category is null or category not in ('stay','food','transport','activities','shopping','other')
    or fixed is null then
    raise sqlstate 'PT400' using message = 'Invalid expense title, date, category or fixed flag';
  end if;
  if not exists (select 1 from public.members m where m.trip_id = target and m.id = payer) then
    raise sqlstate 'PT400' using message = 'Payer must belong to this trip';
  end if;
  if amount is null or amount <= 0 then
    raise sqlstate 'PT400' using message = 'Expense amount must be positive';
  end if;
  select jsonb_object_agg(s.member_id, s.share_minor) into computed_shares
    from public._split_shares(amount, mode, participants, shares) s;
  if cardinality(participants) <> (select count(*) from public.members m
    where m.trip_id = target and m.id = any(participants)) then
    raise sqlstate 'PT400' using message = 'Every participant must belong to this trip';
  end if;
  select string_agg(m.display_name, ', ' order by m.id) into ineligible from public.members m
    where m.trip_id = target and m.id = any(participants) and not public.is_eligible(m, day);
  if ineligible is not null and actor.role <> 'admin' then
    raise sqlstate 'PT403' using message = 'Ineligible members: ' || ineligible;
  end if;

  if expense is null then
    saved_id := pg_catalog.gen_random_uuid();
    insert into public.expenses (id, trip_id, title, paid_by_member_id, amount_minor,
      expense_date, category, split_mode, notes, is_fixed, request_id, request_payload, created_by)
    values (saved_id, target, title, payer, amount, day, category, mode, notes, fixed,
      request::text, payload, actor.id);
    action := 'create_expense';
  else
    update public.expenses e set title = $6, paid_by_member_id = payer, amount_minor = amount,
      expense_date = day, category = $10, split_mode = mode, notes = $14, is_fixed = fixed,
      version = e.version + 1
      where e.trip_id = target and e.id = saved_id;
    delete from public.expense_splits s where s.trip_id = target and s.expense_id = saved_id;
    action := 'edit_expense';
  end if;
  perform public._check_trip_spend(target);
  insert into public.expense_splits (id, trip_id, expense_id, member_id, share_minor, included_by_override)
    select pg_catalog.gen_random_uuid(), target, saved_id, m.id, s.share::bigint,
      not public.is_eligible(m, day)
    from jsonb_each_text(computed_shares) as s(member_id, share)
    join public.members m on m.trip_id = target and m.id = s.member_id::uuid;
  perform public._activity(target, actor.id, action, jsonb_build_object('expense_id', saved_id));
  return public._expense_snapshot(target, saved_id);
end;
$$;

create function public.create_expense(
  trip_id uuid, session_token text, request_id uuid, title text, paid_by uuid,
  amount_paise bigint, expense_date date, category text, split_mode text,
  participant_ids uuid[], exact_shares jsonb default null, notes text default null,
  is_fixed boolean default false
)
returns jsonb language sql security definer set search_path = public, pg_temp
as $$
  select public._write_expense($1, $2, null, null, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13);
$$;

create function public.edit_expense(
  trip_id uuid, session_token text, expense_id uuid, expected_version int, title text, paid_by uuid,
  amount_paise bigint, expense_date date, category text, split_mode text, participant_ids uuid[],
  exact_shares jsonb default null, notes text default null, is_fixed boolean default false
)
returns jsonb language sql security definer set search_path = public, pg_temp
as $$
  select public._write_expense($1, $2, $3, $4, null, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14);
$$;

create function public.delete_expense(trip_id uuid, session_token text, expense_id uuid, expected_version int)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  actor public.members := public._lock_trip($1, $2);
  current_version int;
begin
  select e.version into current_version from public.expenses e
    where e.trip_id = $1 and e.id = $3 and e.deleted_at is null;
  if not found then raise sqlstate 'PT404' using message = 'Expense not found'; end if;
  if current_version is distinct from $4 then
    raise sqlstate 'PT409' using message = 'Expense version conflict';
  end if;
  update public.expenses e set deleted_at = pg_catalog.clock_timestamp(), version = e.version + 1
    where e.trip_id = $1 and e.id = $3;
  perform public._activity($1, actor.id, 'delete_expense', jsonb_build_object('expense_id', $3));
  return public._expense_snapshot($1, $3);
end;
$$;

revoke execute on function
  public._trip_actor(uuid,text), public._lock_trip(uuid,text,boolean,boolean),
  public._activity(uuid,uuid,text,jsonb), public._trip_date(date),
  public._split_shares(bigint,text,uuid[],jsonb), public._check_trip_spend(uuid),
  public._expense_snapshot(uuid,uuid), public.is_eligible(public.members,date),
  public._write_expense(uuid,text,uuid,int,uuid,text,uuid,bigint,date,text,text,uuid[],jsonb,text,boolean)
from public, anon, authenticated, service_role;

revoke execute on function
  public.suggest_participants(uuid,text,date),
  public.create_expense(uuid,text,uuid,text,uuid,bigint,date,text,text,uuid[],jsonb,text,boolean),
  public.edit_expense(uuid,text,uuid,int,text,uuid,bigint,date,text,text,uuid[],jsonb,text,boolean),
  public.delete_expense(uuid,text,uuid,int)
from public, anon, authenticated;

grant execute on function
  public.suggest_participants(uuid,text,date),
  public.create_expense(uuid,text,uuid,text,uuid,bigint,date,text,text,uuid[],jsonb,text,boolean),
  public.edit_expense(uuid,text,uuid,int,text,uuid,bigint,date,text,text,uuid[],jsonb,text,boolean),
  public.delete_expense(uuid,text,uuid,int)
to service_role;

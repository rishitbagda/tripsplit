create function public._checked_paise(amount numeric)
returns bigint language plpgsql immutable strict set search_path = public, pg_temp
as $$
begin
  if abs(amount) > 9007199254740991 then
    raise sqlstate 'PT400' using message = 'Paise total exceeds the safe integer range';
  end if;
  return amount::bigint;
end;
$$;

create function public._trip_ledger(target uuid)
returns jsonb language sql stable set search_path = public, pg_temp
as $$
  with active as materialized (
    select e.id, e.paid_by_member_id, e.amount_minor, e.category, e.expense_date
      from public.expenses e where e.trip_id = $1 and e.deleted_at is null
  ), paid as (
    select paid_by_member_id as member_id, public._checked_paise(sum(amount_minor)) as amount
      from active group by paid_by_member_id
  ), consumed as (
    select s.member_id, public._checked_paise(sum(s.share_minor)) as amount
      from public.expense_splits s join active e on e.id = s.expense_id
      where s.trip_id = $1 group by s.member_id
  ), totals as (
    select m.id, m.display_name as name, coalesce(p.amount, 0) as paid,
      coalesce(c.amount, 0) as consumed,
      public._checked_paise(coalesce(p.amount, 0) - coalesce(c.amount, 0)) as net
      from public.members m
      left join paid p on p.member_id = m.id
      left join consumed c on c.member_id = m.id
      where m.trip_id = $1
  )
  select jsonb_build_object(
    'total_paise', coalesce((select public._checked_paise(sum(amount_minor)) from active), 0),
    'consumed_paise', coalesce((select public._checked_paise(sum(consumed)) from totals), 0),
    'per_person', coalesce((select jsonb_agg(jsonb_build_object('member_id', id, 'name', name,
      'paid_paise', paid, 'consumed_paise', consumed, 'net_paise', net) order by id) from totals), '[]'::jsonb),
    'net_balances', coalesce((select jsonb_object_agg(id, net) from totals), '{}'::jsonb),
    'by_category', coalesce((select jsonb_object_agg(category, amount) from (
      select category, public._checked_paise(sum(amount_minor)) as amount from active group by category
    ) categories), '{}'::jsonb),
    'by_day', coalesce((select jsonb_object_agg(to_char(expense_date, 'YYYY-MM-DD'), amount) from (
      select expense_date, public._checked_paise(sum(amount_minor)) as amount from active group by expense_date
    ) days), '{}'::jsonb)
  );
$$;

create function public.get_trip_state(trip_id uuid, session_token text)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare ledger jsonb;
begin
  perform public._trip_actor($1, $2);
  ledger := public._trip_ledger($1);
  return jsonb_build_object(
    'trip', (select to_jsonb(t) from public.trips t where t.id = $1),
    'stops', coalesce((select jsonb_agg(to_jsonb(s) order by s.position)
      from public.stops s where s.trip_id = $1), '[]'::jsonb),
    'legs', coalesce((select jsonb_agg(to_jsonb(l) order by s.position)
      from public.legs l join public.stops s on s.trip_id = l.trip_id and s.id = l.from_stop_id
      where l.trip_id = $1), '[]'::jsonb),
    'members', coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'name', m.display_name,
      'role', m.role, 'joined_at', m.joined_at, 'left_at', m.left_at,
      'joined_date', m.joined_date, 'left_date', m.left_date) order by m.id)
      from public.members m where m.trip_id = $1), '[]'::jsonb),
    'expenses', coalesce((select jsonb_agg(public._expense_snapshot(e.trip_id, e.id)
      order by e.expense_date, e.created_at, e.id)
      from public.expenses e where e.trip_id = $1 and e.deleted_at is null), '[]'::jsonb),
    'net_balances', ledger -> 'net_balances',
    'recent_activity', coalesce((select jsonb_agg(
      jsonb_build_object('type', recent.action, 'actor_name', m.display_name, 'created_at', recent.created_at)
      order by recent.sequence_id desc)
      from (select a.action, a.actor_member_id, a.created_at, a.sequence_id from public.activity_log a
        where a.trip_id = $1 order by a.sequence_id desc limit 50) recent
      left join public.members m on m.trip_id = $1 and m.id = recent.actor_member_id), '[]'::jsonb)
  );
end;
$$;

create function public.close_trip(trip_id uuid, session_token text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  actor public.members := public._lock_trip($1, $2, true, true);
  trip public.trips;
  analysis jsonb;
begin
  select t.* into trip from public.trips t where t.id = $1;
  if trip.status = 'closed' and trip.close_analysis is not null then return trip.close_analysis; end if;
  perform public._require_admin(actor);
  if actor.left_at is not null then raise sqlstate 'PT403' using message = 'Member has left the trip'; end if;
  analysis := public._trip_ledger($1);
  if analysis -> 'total_paise' <> analysis -> 'consumed_paise' then
    raise sqlstate 'PT409' using message = 'Expense shares do not balance';
  end if;
  analysis := (analysis - 'consumed_paise') || jsonb_build_object(
    'settlement', public._settle_balances(analysis -> 'net_balances'));
  update public.trips t set status = 'closed',
    closed_at = coalesce(t.closed_at, pg_catalog.clock_timestamp()), close_analysis = analysis
    where t.id = $1;
  perform public._activity($1, actor.id, 'close_trip');
  return analysis;
end;
$$;

revoke execute on function public._checked_paise(numeric), public._trip_ledger(uuid)
from public, anon, authenticated, service_role;
revoke execute on function public.get_trip_state(uuid,text), public.close_trip(uuid,text)
from public, anon, authenticated;
grant execute on function public.get_trip_state(uuid,text), public.close_trip(uuid,text)
to service_role;

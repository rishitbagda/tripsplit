create table public.settlement_payments (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  trip_id uuid not null references public.trips (id),
  from_member_id uuid not null,
  to_member_id uuid not null,
  amount_minor bigint not null check (amount_minor > 0),
  recorded_by_member_id uuid not null,
  request_id uuid not null,
  created_at timestamptz not null default now(),
  voided_at timestamptz,
  voided_by_member_id uuid,
  unique (trip_id, request_id),
  foreign key (trip_id, from_member_id) references public.members (trip_id, id),
  foreign key (trip_id, to_member_id) references public.members (trip_id, id),
  foreign key (trip_id, recorded_by_member_id) references public.members (trip_id, id),
  foreign key (trip_id, voided_by_member_id) references public.members (trip_id, id),
  check (from_member_id <> to_member_id),
  check ((voided_at is null) = (voided_by_member_id is null))
);

create index settlement_payments_active_pair
  on public.settlement_payments (trip_id, from_member_id, to_member_id) where voided_at is null;

alter table public.settlement_payments enable row level security;
revoke all on public.settlement_payments from public, anon, authenticated, service_role;

create function public.record_settlement_payment(
  p_trip_id uuid, p_session_token text, p_from_member_id uuid, p_to_member_id uuid,
  p_amount_minor bigint, p_request_id uuid
)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  actor public.members := public._lock_trip(p_trip_id, p_session_token, true, true);
  trip public.trips;
  payment public.settlement_payments;
  planned numeric;
  recorded numeric;
begin
  select t.* into trip from public.trips t where t.id = p_trip_id;
  if trip.status <> 'closed' then
    raise sqlstate 'PT409' using message = 'Payments can only be recorded on a closed trip.';
  end if;
  if p_amount_minor is null or p_amount_minor <= 0 then
    raise sqlstate 'PT400' using message = 'Enter a positive payment amount.';
  end if;
  if p_request_id is null or p_from_member_id is null or p_to_member_id is null then
    raise sqlstate 'PT400' using message = 'Payment details are required.';
  end if;
  if actor.id not in (p_from_member_id, p_to_member_id)
      and not (actor.role = 'admin' and actor.left_at is null) then
    raise sqlstate 'PT403' using message = 'Only the payer, recipient or an active admin can record this payment.';
  end if;

  select p.* into payment from public.settlement_payments p
    where p.trip_id = p_trip_id and p.request_id = p_request_id;
  if found then
    if (payment.from_member_id, payment.to_member_id, payment.amount_minor, payment.recorded_by_member_id)
        is distinct from (p_from_member_id, p_to_member_id, p_amount_minor, actor.id) then
      raise sqlstate 'PT409' using message = 'This payment request was already used with different details.';
    end if;
    return to_jsonb(payment);
  end if;

  select sum((transfer ->> 'amountPaise')::bigint) into planned
    from jsonb_array_elements(trip.close_analysis #> '{settlement,transfers}') as edges(transfer)
    where transfer ->> 'from' = p_from_member_id::text and transfer ->> 'to' = p_to_member_id::text;
  if planned is null then
    raise sqlstate 'PT400' using message = 'This transfer is not in the settlement plan.';
  end if;
  select coalesce(sum(p.amount_minor), 0) into recorded from public.settlement_payments p
    where p.trip_id = p_trip_id and p.from_member_id = p_from_member_id
      and p.to_member_id = p_to_member_id and p.voided_at is null;
  if p_amount_minor > planned - recorded then
    raise sqlstate 'PT409' using message = 'That is more than is still owed.';
  end if;

  insert into public.settlement_payments
    (trip_id, from_member_id, to_member_id, amount_minor, recorded_by_member_id, request_id)
    values (p_trip_id, p_from_member_id, p_to_member_id, p_amount_minor, actor.id, p_request_id)
    returning * into payment;
  return to_jsonb(payment);
end;
$$;

create function public.void_settlement_payment(p_trip_id uuid, p_session_token text, p_payment_id uuid)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  actor public.members := public._lock_trip(p_trip_id, p_session_token, true, true);
  payment public.settlement_payments;
begin
  if not exists (select 1 from public.trips t where t.id = p_trip_id and t.status = 'closed') then
    raise sqlstate 'PT409' using message = 'Payments can only be voided on a closed trip.';
  end if;
  select p.* into payment from public.settlement_payments p where p.trip_id = p_trip_id and p.id = p_payment_id;
  if not found then raise sqlstate 'PT404' using message = 'Payment not found.'; end if;
  if actor.id <> payment.recorded_by_member_id and not (actor.role = 'admin' and actor.left_at is null) then
    raise sqlstate 'PT403' using message = 'Only the recorder or an active admin can void this payment.';
  end if;
  if payment.voided_at is null then
    update public.settlement_payments p set voided_at = pg_catalog.clock_timestamp(), voided_by_member_id = actor.id
      where p.trip_id = p_trip_id and p.id = p_payment_id returning p.* into payment;
  end if;
  return to_jsonb(payment);
end;
$$;

create function public.list_settlement_payments(p_trip_id uuid, p_session_token text)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp
as $$
begin
  perform public._trip_actor(p_trip_id, p_session_token);
  return coalesce((select jsonb_agg(to_jsonb(p) order by p.created_at desc, p.id desc)
    from public.settlement_payments p where p.trip_id = p_trip_id), '[]'::jsonb);
end;
$$;

revoke execute on function public.record_settlement_payment(uuid,text,uuid,uuid,bigint,uuid),
  public.void_settlement_payment(uuid,text,uuid), public.list_settlement_payments(uuid,text)
  from public, anon, authenticated;
grant execute on function public.record_settlement_payment(uuid,text,uuid,uuid,bigint,uuid),
  public.void_settlement_payment(uuid,text,uuid), public.list_settlement_payments(uuid,text)
  to service_role;

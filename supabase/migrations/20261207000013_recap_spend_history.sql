create or replace function public.get_recap_by_token(p_token text)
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
      join public.members recipient on recipient.trip_id = t.id and recipient.id = (move.transfer ->> 'to')::uuid),
    -- Spend history: names and amounts only, never member ids or session data.
    'expenses', (select coalesce(jsonb_agg(jsonb_build_object(
      'date', e.expense_date, 'title', e.title, 'category', e.category,
      'paid_by', payer.display_name, 'amount_paise', e.amount_minor,
      'split_mode', e.split_mode,
      'split', (select coalesce(jsonb_agg(jsonb_build_object('name', sm.display_name, 'paise', sp.share_minor)
          order by sm.display_name collate "C", sm.id), '[]'::jsonb)
        from public.expense_splits sp join public.members sm on sm.trip_id = sp.trip_id and sm.id = sp.member_id
        where sp.trip_id = e.trip_id and sp.expense_id = e.id and sp.share_minor > 0)
      ) order by e.expense_date, e.created_at, e.id), '[]'::jsonb)
      from public.expenses e join public.members payer on payer.trip_id = e.trip_id and payer.id = e.paid_by_member_id
      where e.trip_id = t.id and e.deleted_at is null)
  )
  from shared t
  cross join lateral (select count(*) as stop_count, jsonb_agg(s.name order by s.position) as names
    from public.stops s where s.trip_id = t.id) route;
$$;


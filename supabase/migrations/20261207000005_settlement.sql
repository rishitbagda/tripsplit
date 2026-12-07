-- Settlement policy PENDING final decision.
-- This owner-only implementation mirrors lib/money inside the close transaction.
-- A fixed-width edge encoding compares numeric amounts and UUID-sorted indices.
create function public._settlement_edge(payer int, payee int, amount bigint)
returns text language sql immutable set search_path = public, pg_temp
as $$
  select lpad(payer::text, 2, '0') || lpad(payee::text, 2, '0') || lpad(amount::text, 16, '0');
$$;

create function public._settlement_tree(amounts bigint[], slots int, deadline timestamptz)
returns text[] language plpgsql set search_path = public, pg_temp
as $$
declare
  payer int;
  payee int;
  payers int[] := array(select i from generate_subscripts(amounts, 1) i where amounts[i] < 0);
  payees int[] := array(select i from generate_subscripts(amounts, 1) i where amounts[i] > 0);
  remaining bigint[];
  amount bigint;
  candidate text[];
  best text[];
begin
  if pg_catalog.clock_timestamp() >= deadline then
    raise sqlstate 'TS001' using message = 'Exact settlement deadline reached';
  end if;
  if cardinality(payers) = 0 and slots = 0 then return '{}'::text[]; end if;
  if slots < greatest(cardinality(payers), cardinality(payees))
    or slots >= cardinality(payers) + cardinality(payees) then return null; end if;
  foreach payer in array payers loop
    foreach payee in array payees loop
      amount := least(-amounts[payer], amounts[payee]);
      remaining := amounts;
      remaining[payer] := remaining[payer] + amount;
      remaining[payee] := remaining[payee] - amount;
      candidate := public._settlement_tree(remaining, slots - 1, deadline);
      if candidate is not null then
        candidate := array(select edge
          from unnest(candidate || public._settlement_edge(payer, payee, amount)) edge
          order by edge collate "C");
        if best is null or candidate collate "C" < best collate "C" then best := candidate; end if;
      end if;
    end loop;
  end loop;
  return best;
end;
$$;

create function public._settle_balances(balances jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare
  deadline timestamptz := pg_catalog.clock_timestamp() + interval '2 seconds';
  ids uuid[];
  amounts bigint[];
  n int;
  limit_mask int;
  mask int;
  bits int;
  first_bit int;
  member_index int;
  sums bigint[];
  partitions smallint[];
  best int;
  paid numeric;
  owed numeric;
  payer int;
  payee int;
  i int;
  amount bigint;
  plan text[];
  transfers jsonb := '[]'::jsonb;
begin
  if jsonb_typeof(balances) is distinct from 'object'
    or exists (select 1 from jsonb_each(balances) b where jsonb_typeof(b.value) <> 'number') then
    raise sqlstate 'PT400' using message = 'Invalid settlement balances';
  end if;
  if exists (select 1 from jsonb_each_text(balances) b
      where abs(b.value::numeric) > 9007199254740991
      or trunc(b.value::numeric) <> b.value::numeric) then
    raise sqlstate 'PT400' using message = 'Invalid settlement balances';
  end if;
  select coalesce(sum(net) filter (where net > 0), 0),
    -coalesce(sum(net) filter (where net < 0), 0),
    coalesce(array_agg(id order by id), '{}'::uuid[]),
    coalesce(array_agg(net::bigint order by id), '{}'::bigint[])
  into paid, owed, ids, amounts
  from (select key::uuid as id, value::numeric as net from jsonb_each_text(balances)) b where net <> 0;
  if paid <> owed or paid > 9007199254740991 then
    raise sqlstate 'PT400' using message = 'Invalid settlement balances';
  end if;
  n := cardinality(ids);
  if n <= 22 and pg_catalog.clock_timestamp() < deadline then
    begin
      limit_mask := (1 << n) - 1;
      sums := array_fill(0::bigint, array[limit_mask + 1], array[0]);
      partitions := array_fill(0::smallint, array[limit_mask + 1], array[0]);
      -- Maximize zero-sum prefix boundaries over all subset orderings.
      for mask in 1..limit_mask loop
        if (mask & 255) = 0 and pg_catalog.clock_timestamp() >= deadline then
          raise sqlstate 'TS001' using message = 'Exact settlement deadline reached';
        end if;
        first_bit := mask & -mask;
        member_index := length(ltrim(first_bit::bit(32)::text, '0'));
        sums[mask] := sums[mask # first_bit] + amounts[member_index];
        best := 0;
        bits := mask;
        while bits <> 0 loop
          best := greatest(best, partitions[mask # (bits & -bits)]);
          bits := bits & (bits - 1);
        end loop;
        partitions[mask] := best + (sums[mask] = 0)::int;
      end loop;
      -- Every minimum plan is a forest. Peel each possible leaf to find
      -- the lexicographically first plan with exactly the DP transfer count.
      plan := public._settlement_tree(amounts, n - partitions[limit_mask], deadline);
      if plan is null then raise exception 'Could not reconstruct an optimal settlement'; end if;
      if pg_catalog.clock_timestamp() >= deadline then
        raise sqlstate 'TS001' using message = 'Exact settlement deadline reached';
      end if;
      select coalesce(jsonb_agg(jsonb_build_object(
        'from', ids[substring(edge, 1, 2)::int], 'to', ids[substring(edge, 3, 2)::int],
        'amountPaise', substring(edge, 5)::bigint) order by ordinality), '[]'::jsonb)
      into transfers from unnest(plan) with ordinality as edges(edge, ordinality);
      return jsonb_build_object('algorithm', 'exact', 'simplified', false, 'transfers', transfers);
    exception when sqlstate 'TS001' then
      -- Fall through with the original balances.
    end;
  end if;

  loop
    payer := null;
    payee := null;
    for i in 1..n loop
      if amounts[i] < coalesce(amounts[payer], 0) then payer := i; end if;
      if amounts[i] > coalesce(amounts[payee], 0) then payee := i; end if;
    end loop;
    exit when payer is null;
    amount := least(-amounts[payer], amounts[payee]);
    amounts[payer] := amounts[payer] + amount;
    amounts[payee] := amounts[payee] - amount;
    transfers := transfers || jsonb_build_object('from', ids[payer], 'to', ids[payee], 'amountPaise', amount);
  end loop;
  return jsonb_build_object('algorithm', 'greedy', 'simplified', true, 'transfers', transfers);
end;
$$;

revoke execute on function public._settlement_edge(int,int,bigint),
  public._settlement_tree(bigint[],int,timestamptz), public._settle_balances(jsonb)
from public, anon, authenticated, service_role;

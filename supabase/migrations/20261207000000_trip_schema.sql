create table public.trips (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  name text not null,
  origin text,
  destination text,
  start_date date,
  end_date date,
  base_currency text not null default 'INR',
  join_code text unique not null,
  status text not null default 'open' check (status in ('open', 'closed')),
  closed_at timestamptz,
  route_version int not null default 1,
  created_at timestamptz not null default pg_catalog.now()
);

create table public.members (
  id uuid primary key,
  trip_id uuid not null references public.trips (id),
  display_name text not null,
  role text not null default 'member' check (role in ('admin', 'member')),
  joined_date date not null,
  left_date date,
  joined_at timestamptz not null default pg_catalog.now(),
  left_at timestamptz,
  token_digest text not null,
  unique (trip_id, display_name),
  unique (trip_id, id)
);

create table public.stops (
  id uuid primary key,
  trip_id uuid not null references public.trips (id),
  name text not null,
  position int not null,
  planned_arrival timestamptz,
  planned_departure timestamptz,
  stay_duration interval,
  notes text,
  unique (trip_id, position) deferrable initially deferred,
  unique (trip_id, id)
);

create table public.legs (
  id uuid primary key,
  trip_id uuid not null references public.trips (id),
  from_stop_id uuid not null,
  to_stop_id uuid not null,
  mode text not null check (mode in ('car', 'bus', 'train', 'flight', 'bike', 'walk')),
  unique (trip_id, from_stop_id, to_stop_id),
  foreign key (trip_id, from_stop_id) references public.stops (trip_id, id),
  foreign key (trip_id, to_stop_id) references public.stops (trip_id, id)
);

create table public.expenses (
  id uuid primary key,
  trip_id uuid not null references public.trips (id),
  title text not null,
  amount_minor bigint not null check (amount_minor > 0),
  category text not null check (category in ('stay', 'food', 'transport', 'activities', 'shopping', 'other')),
  expense_date date not null,
  paid_by_member_id uuid not null,
  is_fixed boolean not null default false,
  version int not null default 1,
  request_id text,
  deleted_at timestamptz,
  created_by uuid,
  created_at timestamptz not null default pg_catalog.now(),
  unique (trip_id, request_id),
  unique (trip_id, id),
  foreign key (trip_id, paid_by_member_id) references public.members (trip_id, id),
  foreign key (trip_id, created_by) references public.members (trip_id, id)
);

create table public.expense_splits (
  id uuid primary key,
  trip_id uuid not null references public.trips (id),
  expense_id uuid not null,
  member_id uuid not null,
  share_minor bigint not null check (share_minor >= 0),
  included_by_override boolean not null default false,
  unique (expense_id, member_id),
  foreign key (trip_id, expense_id) references public.expenses (trip_id, id),
  foreign key (trip_id, member_id) references public.members (trip_id, id)
);

create table public.activity_log (
  id uuid primary key,
  trip_id uuid not null references public.trips (id),
  actor_member_id uuid,
  action text not null,
  payload jsonb,
  created_at timestamptz not null default pg_catalog.now(),
  foreign key (trip_id, actor_member_id) references public.members (trip_id, id)
);

alter table public.trips enable row level security;
alter table public.members enable row level security;
alter table public.stops enable row level security;
alter table public.legs enable row level security;
alter table public.expenses enable row level security;
alter table public.expense_splits enable row level security;
alter table public.activity_log enable row level security;

revoke all on table public.trips, public.members, public.stops, public.legs,
  public.expenses, public.expense_splits, public.activity_log
  from public, anon, authenticated;
grant select, insert, update, delete on table public.trips, public.members,
  public.stops, public.legs, public.expenses, public.expense_splits, public.activity_log
  to service_role;

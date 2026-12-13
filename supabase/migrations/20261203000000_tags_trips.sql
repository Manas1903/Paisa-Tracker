-- Tags: free labels on a transaction, on top of its one category (no double counting). Private to the owner.
-- Trips: a holiday with optional destination, dates and budget; expenses point at it. Solo for now
-- (sharing a trip with friends is a later step and will add members).

alter table public.transactions
  add column tags text[] not null default '{}' check (cardinality(tags) <= 20 and length(array_to_string(tags, ',')) <= 400);
create index on public.transactions using gin (tags);

create table public.trips (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  name text not null check (length(trim(name)) between 1 and 60),
  destination text check (destination is null or length(destination) <= 80),
  starts_on date,
  ends_on date check (ends_on is null or starts_on is null or ends_on >= starts_on),
  budget numeric(12, 2) check (budget is null or budget > 0),
  created_at timestamptz not null default now()
);
create index on public.trips (user_id);

-- A row may only point at a trip of the same user (same pattern as recurring_id in 20261126010000).
create unique index trips_id_user_id_key on public.trips (id, user_id);
alter table public.transactions
  add column trip_id uuid,
  add constraint transactions_trip_owner_fkey foreign key (trip_id, user_id)
    references public.trips (id, user_id) on delete set null (trip_id);
create index on public.transactions (user_id, trip_id) where trip_id is not null;

alter table public.trips enable row level security;
create policy "own rows" on public.trips for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
grant select, insert, update, delete on public.trips to authenticated;
revoke all on public.trips from anon;

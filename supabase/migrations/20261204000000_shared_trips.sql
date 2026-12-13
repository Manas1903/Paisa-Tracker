-- Shared trips: a trip has members (the creator plus friends they add). Members see the trip and every
-- shared bill on it; each member's own non-split trip expenses stay private to them.

create table public.trip_members (
  trip_id uuid not null references public.trips on delete cascade,
  user_id uuid not null references auth.users on delete cascade,
  added_at timestamptz not null default now(),
  primary key (trip_id, user_id)
);
create index on public.trip_members (user_id);

create function public.is_trip_member(p_trip uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.trip_members where trip_id = p_trip and user_id = (select auth.uid()));
$$;

-- Creators are members of their own trips (existing ones too).
insert into public.trip_members (trip_id, user_id) select id, user_id from public.trips on conflict do nothing;
create function public.trip_add_creator() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.trip_members (trip_id, user_id) values (new.id, new.user_id) on conflict do nothing;
  return new;
end $$;
create trigger trip_add_creator after insert on public.trips for each row execute function public.trip_add_creator();

-- Trips: members read and edit details; only the creator deletes. Owner (user_id) can't be changed.
drop policy "own rows" on public.trips;
create policy "members read" on public.trips for select to authenticated
  using (user_id = (select auth.uid()) or public.is_trip_member(id)); -- creator also covers the moment before the trigger runs
create policy "create own" on public.trips for insert to authenticated with check (user_id = (select auth.uid()));
create policy "members edit" on public.trips for update to authenticated using (public.is_trip_member(id)) with check (public.is_trip_member(id));
create policy "creator deletes" on public.trips for delete to authenticated using (user_id = (select auth.uid()));
revoke update on public.trips from authenticated;
grant update (name, destination, starts_on, ends_on, budget) on public.trips to authenticated;

alter table public.trip_members enable row level security;
create policy "members read" on public.trip_members for select to authenticated using (public.is_trip_member(trip_id));
revoke all on public.trip_members from anon, authenticated;
grant select on public.trip_members to authenticated;

-- Any member adds one of their friends.
create function public.add_trip_member(p_trip uuid, p_friend uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_trip_member(p_trip) then raise exception 'Not your trip'; end if;
  if not exists (select 1 from public.friendships where user_id = (select auth.uid()) and friend_id = p_friend) then
    raise exception 'You can only add friends to a trip';
  end if;
  insert into public.trip_members (trip_id, user_id) values (p_trip, p_friend) on conflict do nothing;
end $$;

-- Leave a trip yourself, or the creator removes someone. The creator can't leave (delete the trip instead).
-- The person's own expenses stop pointing at the trip; shared bills stay as they are.
create function public.remove_trip_member(p_trip uuid, p_user uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare creator uuid;
begin
  select user_id into creator from public.trips where id = p_trip;
  if creator is null or not public.is_trip_member(p_trip) then raise exception 'Not your trip'; end if;
  if p_user = creator then raise exception 'The trip''s creator can''t leave; delete the trip instead'; end if;
  if p_user <> (select auth.uid()) and creator <> (select auth.uid()) then raise exception 'Only the trip''s creator can remove people'; end if;
  delete from public.trip_members where trip_id = p_trip and user_id = p_user;
  update public.transactions set trip_id = null where user_id = p_user and trip_id = p_trip;
end $$;

-- Your own expenses may point at any trip you are a member of (was: only trips you created).
alter table public.transactions drop constraint transactions_trip_owner_fkey;
drop index public.trips_id_user_id_key;
alter table public.transactions add constraint transactions_trip_fkey foreign key (trip_id) references public.trips on delete set null;
create function public.check_txn_trip() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.trip_id is not null and (tg_op = 'INSERT' or new.trip_id is distinct from old.trip_id)
     and not exists (select 1 from public.trip_members where trip_id = new.trip_id and user_id = new.user_id) then
    raise exception 'Not a member of that trip';
  end if;
  return new;
end $$;
create trigger check_txn_trip before insert or update of trip_id on public.transactions for each row execute function public.check_txn_trip();

-- Shared bills on a trip.
alter table public.splits add column trip_id uuid references public.trips on delete set null;
create index on public.splits (trip_id) where trip_id is not null;

-- A split is visible to its participants and, when on a trip, to the trip's members.
create function public.can_see_split(p_split uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.is_participant(p_split) or exists (
    select 1 from public.splits s join public.trip_members m on m.trip_id = s.trip_id
    where s.id = p_split and m.user_id = (select auth.uid()));
$$;
drop policy "participants read" on public.splits;
create policy "participants and trip members read" on public.splits for select to authenticated using (public.can_see_split(id));
drop policy "participants read" on public.split_shares;
create policy "participants and trip members read" on public.split_shares for select to authenticated using (public.can_see_split(split_id));

-- Trip members see each other's names.
drop policy "friends and co-participants read" on public.people;
create policy "friends, co-participants and trip members read" on public.people for select to authenticated
  using (public.is_friend(user_id) or exists (
    select 1 from public.split_shares a join public.split_shares b on a.split_id = b.split_id
    where a.user_id = (select auth.uid()) and b.user_id = people.user_id) or exists (
    select 1 from public.trip_members a join public.trip_members b on a.trip_id = b.trip_id
    where a.user_id = (select auth.uid()) and b.user_id = people.user_id));

-- save_split gains p_trip: the caller and every participant must be members of that trip.
drop function public.save_split(uuid, uuid, numeric, timestamptz, text, text, jsonb);
create function public.save_split(
  p_id uuid, p_payer uuid, p_total numeric, p_date timestamptz, p_merchant text, p_category text, p_shares jsonb, p_trip uuid default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); sid uuid := p_id; old_snap jsonb; new_ids uuid[]; old_ids uuid[]; tot numeric;
begin
  if me is null then raise exception 'Sign in first'; end if;
  select array_agg((e->>'user_id')::uuid), sum((e->>'amount')::numeric) into new_ids, tot from jsonb_array_elements(p_shares) e;
  if new_ids is null or array_length(new_ids, 1) < 2 then raise exception 'A split needs at least two people'; end if;
  if (select count(distinct x) from unnest(new_ids) x) <> array_length(new_ids, 1) then raise exception 'Someone is listed twice'; end if;
  if not (me = any(new_ids)) then raise exception 'You must be part of the split'; end if;
  if not (p_payer = any(new_ids)) then raise exception 'The payer must be part of the split'; end if;
  if abs(tot - p_total) > 0.01 then raise exception 'Shares must add up to the total'; end if;
  if p_trip is not null and exists (select 1 from unnest(new_ids) x
     where not exists (select 1 from public.trip_members m where m.trip_id = p_trip and m.user_id = x)) then
    raise exception 'Everyone in a trip bill must be on the trip';
  end if;

  if sid is null then
    old_ids := array[me];
  else
    if not public.is_participant(sid) then raise exception 'Not your split'; end if;
    old_snap := public.split_snapshot(sid);
    select array_agg(user_id) into old_ids from public.split_shares where split_id = sid;
  end if;
  -- anyone being added must be a friend of the person adding them, or on the same trip
  if exists (select 1 from unnest(new_ids) x where x <> me and not (x = any(old_ids))
             and not exists (select 1 from public.friendships f where f.user_id = me and f.friend_id = x)
             and (p_trip is null or not exists (select 1 from public.trip_members m where m.trip_id = p_trip and m.user_id = x))) then
    raise exception 'You can only add friends to a split';
  end if;

  if sid is null then
    insert into public.splits (created_by, payer, total, date, merchant, category, trip_id)
      values (me, p_payer, p_total, p_date, p_merchant, p_category, p_trip) returning id into sid;
  else
    update public.splits set payer = p_payer, total = p_total, date = p_date, merchant = p_merchant, category = p_category, trip_id = p_trip, updated_at = now()
      where id = sid;
    delete from public.split_shares where split_id = sid and not (user_id = any(new_ids));
    -- a new payer must not inherit the old payer's private payment method
    delete from public.split_private where split_id = sid and user_id <> p_payer;
  end if;
  insert into public.split_shares (split_id, user_id, amount)
    select sid, (e->>'user_id')::uuid, (e->>'amount')::numeric from jsonb_array_elements(p_shares) e
  on conflict (split_id, user_id) do update set amount = excluded.amount, settled = least(public.split_shares.settled, excluded.amount);
  -- the payer's own share is never "owed"
  update public.split_shares set settled = 0 where split_id = sid and user_id = p_payer;

  insert into public.split_history (split_id, actor, action, before, after, participants)
    values (sid, me, case when old_snap is null then 'added' else 'edited' end, old_snap, public.split_snapshot(sid),
            (select array(select distinct x from unnest(new_ids || old_ids) x)));
  return sid;
end $$;

revoke execute on function public.is_trip_member, public.trip_add_creator, public.add_trip_member, public.remove_trip_member,
  public.check_txn_trip, public.can_see_split, public.save_split from public, anon, authenticated;
grant execute on function public.is_trip_member, public.add_trip_member, public.remove_trip_member, public.can_see_split, public.save_split to authenticated;

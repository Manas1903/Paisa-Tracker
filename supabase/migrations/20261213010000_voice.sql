-- Voice entry (iPhone Shortcut): a personal token stands in for the login session.
-- See docs/adr/0002-voice-acts-as-user.md. The server (anon key, no session) calls voice_read / voice_write with the token;
-- both act as the token's owner for that one transaction and reuse the app's own functions and limits.

create table public.voice_tokens (
  user_id uuid primary key default auth.uid() references auth.users on delete cascade,
  token_hash text not null unique,            -- sha256 hex of the token; the token itself is never stored
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  uses_day date,                              -- IST day the counter belongs to
  uses int not null default 0,                -- voice_read calls that day (each one is a Gemini call)
  last_undo jsonb                             -- ops that reverse the last voice write ("undo")
);
alter table public.voice_tokens enable row level security;
create policy "own row" on public.voice_tokens for select to authenticated using (user_id = (select auth.uid()));
create policy "own row delete" on public.voice_tokens for delete to authenticated using (user_id = (select auth.uid()));
revoke all on public.voice_tokens from anon, authenticated; -- the hash and undo ops stay unreadable, even to the owner
grant select (user_id, created_at, last_used_at), delete on public.voice_tokens to authenticated;

-- New token for the signed-in user (replaces any old one). Returned once; only its hash is kept.
create function public.create_voice_token() returns text
language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); t text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
begin
  if me is null then raise exception 'Sign in first'; end if;
  insert into public.voice_tokens (user_id, token_hash) values (me, encode(sha256(convert_to(t, 'UTF8')), 'hex'))
  on conflict (user_id) do update set token_hash = excluded.token_hash, created_at = now(), last_used_at = null, uses = 0, uses_day = null, last_undo = null;
  return t;
end $$;
revoke all on function public.create_voice_token() from public, anon;
grant execute on function public.create_voice_token() to authenticated;

-- Token -> owner; from here on auth.uid() is the owner for this transaction. Internal: never granted to anyone.
create function public.voice_become(p_token text, p_count boolean) returns uuid
language plpgsql security definer set search_path = '' as $$
declare uid uuid; n int; today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if p_count then
    update public.voice_tokens set uses = case when uses_day = today then uses + 1 else 1 end, uses_day = today, last_used_at = now()
      where token_hash = encode(sha256(convert_to(coalesce(p_token, ''), 'UTF8')), 'hex') returning user_id, uses into uid, n;
  else
    update public.voice_tokens set last_used_at = now()
      where token_hash = encode(sha256(convert_to(coalesce(p_token, ''), 'UTF8')), 'hex') returning user_id into uid;
  end if;
  if uid is null then raise exception 'voice: bad token'; end if;
  if n > 50 then raise exception 'voice: daily limit'; end if;
  perform set_config('request.jwt.claim.sub', uid::text, true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
  return uid;
end $$;
revoke all on function public.voice_become(text, boolean) from public, anon, authenticated;

-- Everything the voice server needs to plan an expense action, in the same row shapes the app reads.
create function public.voice_read(p_token text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare uid uuid := public.voice_become(p_token, true);
begin
  return jsonb_build_object(
    'user_id', uid,
    'txns', (select coalesce(jsonb_agg(to_jsonb(t) - 'user_id' - 'created_at' || jsonb_build_object('created_at', t.created_at) order by t.date desc), '[]')
             from public.transactions t where t.user_id = uid and t.date > now() - interval '400 days'),
    'recurring', (select coalesce(jsonb_agg(to_jsonb(r) - 'user_id'), '[]') from public.recurring r where r.user_id = uid),
    'profile', (select jsonb_build_object('cards', p.cards, 'custom_options', p.custom_options) from public.profiles p where p.user_id = uid),
    'trips', (select coalesce(jsonb_agg(to_jsonb(t) || jsonb_build_object('trip_members',
                (select coalesce(jsonb_agg(jsonb_build_object('user_id', m.user_id)), '[]') from public.trip_members m where m.trip_id = t.id))), '[]')
              from public.trips t where public.is_trip_member(t.id)),
    'friends', (select coalesce(jsonb_agg(f.friend_id), '[]') from public.friendships f where f.user_id = uid),
    'people', (select coalesce(jsonb_object_agg(p.user_id, p.display_name), '{}') from public.people p
               where p.user_id = uid or p.user_id in (select friend_id from public.friendships where user_id = uid)
                  or p.user_id in (select sh.user_id from public.split_shares sh where public.is_participant(sh.split_id))),
    'splits', (select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'payer', s.payer, 'total', s.total, 'date', s.date, 'merchant', s.merchant,
                 'category', s.category, 'trip_id', s.trip_id, 'created_at', s.updated_at,
                 'split_shares', (select jsonb_agg(jsonb_build_object('user_id', sh.user_id, 'amount', sh.amount, 'settled', sh.settled)) from public.split_shares sh where sh.split_id = s.id),
                 'mine', (select jsonb_build_object('mode', sp.mode, 'account', sp.account) from public.split_private sp where sp.split_id = s.id and sp.user_id = uid))), '[]')
               from public.splits s where public.is_participant(s.id)),
    'last_undo', (select v.last_undo from public.voice_tokens v where v.user_id = uid)
  );
end $$;
revoke all on function public.voice_read(text) from public;
grant execute on function public.voice_read(text) to anon, authenticated;

-- Apply one confirmed voice action as the owner, all or nothing. Each op is what the app itself would do:
--   txn_insert / txn_update {row}  own transactions row (same columns the app writes)
--   txn_delete {id}                own row
--   save_split {args}              public.save_split (participant/friend/trip checks inside)
--   split_payment {split_id, mode, account}   payer's private payment method
--   delete_split {id}              public.delete_split
--   settle {items}                 public.settle_shares
--   profile {cards?, custom_options?}
-- p_undo replaces the stored undo ops (null = nothing to undo). Returns the owner's id (for analytics).
create function public.voice_write(p_token text, p_ops jsonb, p_undo jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare uid uuid := public.voice_become(p_token, false); op jsonb; r jsonb; a jsonb; new_split uuid;
begin
  if jsonb_typeof(p_ops) <> 'array' or jsonb_array_length(p_ops) = 0 or jsonb_array_length(p_ops) > 30 then raise exception 'voice: bad ops'; end if;
  for op in select * from jsonb_array_elements(p_ops) loop
    -- "$new_split" = the id of a split created earlier in this same action (its payment method, settles, and the undo use it)
    if new_split is not null then op := replace(op::text, '"$new_split"', to_jsonb(new_split::text)::text)::jsonb; end if;
    r := op->'row'; a := op->'args';
    case op->>'op'
    when 'txn_insert' then
      insert into public.transactions (id, user_id, date, amount, type, category, merchant, mode, is_refund, recurring_id, account, split,
        annual_rate, tenure_months, institution, product, compounding_frequency, payout_frequency, maturity_amount, maturity_date,
        maturity_instruction, stock_symbol, stock_quantity, stock_unit_price, import_id, import_label, tags, trip_id)
      select coalesce(x.id, gen_random_uuid()), uid, x.date, x.amount, x.type, x.category, x.merchant, x.mode, coalesce(x.is_refund, false), x.recurring_id, x.account, x.split,
        x.annual_rate, x.tenure_months, x.institution, x.product, x.compounding_frequency, x.payout_frequency, x.maturity_amount, x.maturity_date,
        x.maturity_instruction, x.stock_symbol, x.stock_quantity, x.stock_unit_price, x.import_id, x.import_label, coalesce(x.tags, '{}'), x.trip_id
      from jsonb_populate_record(null::public.transactions, r) x
      on conflict (id) do nothing;  -- a retried save never duplicates
    when 'txn_update' then
      update public.transactions t set (date, amount, type, category, merchant, mode, is_refund, recurring_id, account, split,
        annual_rate, tenure_months, institution, product, compounding_frequency, payout_frequency, maturity_amount, maturity_date,
        maturity_instruction, stock_symbol, stock_quantity, stock_unit_price, import_id, import_label, tags, trip_id)
      = (x.date, x.amount, x.type, x.category, x.merchant, x.mode, coalesce(x.is_refund, false), x.recurring_id, x.account, x.split,
        x.annual_rate, x.tenure_months, x.institution, x.product, x.compounding_frequency, x.payout_frequency, x.maturity_amount, x.maturity_date,
        x.maturity_instruction, x.stock_symbol, x.stock_quantity, x.stock_unit_price, x.import_id, x.import_label, coalesce(x.tags, '{}'), x.trip_id)
      from jsonb_populate_record(null::public.transactions, r) x
      where t.id = x.id and t.user_id = uid;
      if not found then raise exception 'That entry is gone'; end if;
    when 'txn_delete' then
      delete from public.transactions where id = (op->>'id')::uuid and user_id = uid;
    when 'save_split' then
      new_split := public.save_split((a->>'p_id')::uuid, (a->>'p_payer')::uuid, (a->>'p_total')::numeric, (a->>'p_date')::timestamptz,
        a->>'p_merchant', a->>'p_category', a->'p_shares', (a->>'p_trip')::uuid);
    when 'split_payment' then
      if not exists (select 1 from public.splits s where s.id = (op->>'split_id')::uuid and s.payer = uid) then raise exception 'Only the payer sets how they paid'; end if;
      insert into public.split_private (split_id, user_id, mode, account) values ((op->>'split_id')::uuid, uid, op->>'mode', op->>'account')
      on conflict (split_id, user_id) do update set mode = excluded.mode, account = excluded.account;
    when 'delete_split' then
      perform public.delete_split((op->>'id')::uuid);
    when 'settle' then
      perform public.settle_shares(op->'items');
    when 'profile' then
      update public.profiles set cards = coalesce(op->'cards', cards), custom_options = coalesce(op->'custom_options', custom_options) where user_id = uid;
    else
      raise exception 'voice: unknown op %', op->>'op';
    end case;
  end loop;
  if new_split is not null then p_undo := replace(p_undo::text, '"$new_split"', to_jsonb(new_split::text)::text)::jsonb; end if;
  update public.voice_tokens set last_undo = p_undo where user_id = uid;
  return uid;
end $$;
revoke all on function public.voice_write(text, jsonb, jsonb) from public;
grant execute on function public.voice_write(text, jsonb, jsonb) to anon, authenticated;

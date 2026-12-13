-- Voice entry: several actions in one sentence. Undo ops can name each split created in the action as "$new_split_1", "$new_split_2" …
create or replace function public.voice_write(p_token text, p_ops jsonb, p_undo jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare uid uuid := public.voice_become(p_token, false); op jsonb; r jsonb; a jsonb; new_split uuid; made int := 0; k text; ids jsonb := '{}';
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
      if a->>'p_id' is null then made := made + 1; ids := ids || jsonb_build_object('$new_split_' || made, new_split); end if;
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
  -- undo refers to splits made here: "$new_split_N" = the Nth one (several actions at once), "$new_split" = the latest
  for k in select jsonb_object_keys(ids) loop
    p_undo := replace(p_undo::text, to_jsonb(k)::text, to_jsonb(ids->>k)::text)::jsonb;
  end loop;
  if new_split is not null then p_undo := replace(p_undo::text, '"$new_split"', to_jsonb(new_split::text)::text)::jsonb; end if;
  update public.voice_tokens set last_undo = p_undo where user_id = uid;
  return uid;
end $$;
revoke all on function public.voice_write(text, jsonb, jsonb) from public;
grant execute on function public.voice_write(text, jsonb, jsonb) to anon, authenticated;

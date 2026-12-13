-- "Saving": a monthly transfer to your own savings account, counted as a commitment.
alter table public.recurring drop constraint if exists recurring_kind_check;
alter table public.recurring add constraint recurring_kind_check
  check (kind in ('Salary', 'EMI', 'SIP', 'FD', 'RD', 'Subscription', 'Bill', 'Rent', 'Saving'));

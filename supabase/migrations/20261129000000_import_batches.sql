-- Statement imports: every row saved by one import shares an import_id, so a whole import can be removed at once.
-- import_label is the file name the rows came from (shown in the Import sheet). Old rows stay null.
alter table public.transactions
  add column import_id uuid,
  add column import_label text check (import_label is null or length(import_label) <= 120);
create index on public.transactions (user_id, import_id) where import_id is not null;

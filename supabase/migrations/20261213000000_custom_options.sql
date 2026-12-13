-- Custom categories and payment modes a user adds: per user (own profile row, same RLS), on every device.
-- Shape: { "expense": [..], "income": [..], "invest": [..], "mode": [..] }. Before this they lived in each device's localStorage.
alter table public.profiles
  add column custom_options jsonb not null default '{}'::jsonb
  check (jsonb_typeof(custom_options) = 'object' and pg_column_size(custom_options) <= 16384);

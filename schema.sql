-- QuickReply keeps everything in one table: the shop, each customer chat, payments and sales.
-- Run once in the Supabase SQL editor of QuickReply's own Supabase project.
create table if not exists qr_kv (
  k  text primary key,
  v  jsonb not null,
  at timestamptz not null default now()
);
alter table qr_kv enable row level security; -- no policies: only the server (service role key) can read or write

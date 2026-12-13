-- Shared drawing markups, comments and Claude's circuit reads for job prints.
-- Run once in Supabase (SQL Editor > New query > paste > Run). Safe to run again.
-- Needs schema.sql and jobs.sql to have been run first (it uses public.is_staff()).

create table if not exists public.markups (id text primary key, data jsonb not null, updated_at timestamptz not null default now());
alter table public.markups enable row level security;
drop policy if exists staff_all on public.markups;
create policy staff_all on public.markups for all to authenticated using (public.is_staff()) with check (public.is_staff());
do $$ begin
  alter publication supabase_realtime add table public.markups;
exception when duplicate_object then null; end $$;

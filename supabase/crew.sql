-- Crew scheduling and jobs (business suite): run once in Supabase (SQL Editor > New query > paste > Run).
-- Safe to run again. Needs schema.sql and jobs.sql to have been run first (it uses public.is_staff()).
-- One row per person, per job, per day. Employees stay in the existing people table, jobs in the
-- existing jobs table, tools and materials in items, and the crew rules in meta (row id 'crew').

create table if not exists public.crew_assign (
  id text primary key,
  data jsonb not null,
  updated_at timestamptz not null default now()
);
alter table public.crew_assign enable row level security;
drop policy if exists staff_all on public.crew_assign;
create policy staff_all on public.crew_assign for all to authenticated using (public.is_staff()) with check (public.is_staff());
do $$ begin
  alter publication supabase_realtime add table public.crew_assign;
exception when duplicate_object then null;
end $$;

-- Lets the schedule load one date range quickly as the history grows.
create index if not exists crew_assign_date on public.crew_assign ((data->>'date'));

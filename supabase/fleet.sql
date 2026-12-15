-- Fleet maintenance (business suite): run once in Supabase (SQL Editor > New query > paste > Run).
-- Safe to run again. Needs schema.sql to have been run first (it uses public.is_staff()).
-- One row per vehicle; the whole vehicle (schedule, service history, photo) is a JSON document.

create table if not exists public.fleet_vehicles (
  id text primary key,
  data jsonb not null,
  updated_at timestamptz not null default now()
);
alter table public.fleet_vehicles enable row level security;
drop policy if exists staff_all on public.fleet_vehicles;
create policy staff_all on public.fleet_vehicles for all to authenticated using (public.is_staff()) with check (public.is_staff());
do $$ begin
  alter publication supabase_realtime add table public.fleet_vehicles;
exception when duplicate_object then null;
end $$;

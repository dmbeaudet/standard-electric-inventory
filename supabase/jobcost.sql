-- Job performance dashboard (business suite): run once in Supabase (SQL Editor > New query > paste > Run).
-- Safe to run again. Needs schema.sql and time.sql to have been run first (it uses public.is_staff(),
-- public.is_time_manager() and the time_entries table).
--
-- job_costs   dollars for each job, managers only: contract value, material and other budgets,
--             other direct costs (rentals, subs, permits...). One row per job (id = the job's id),
--             plus one row with id '_rates' for labor cost per hour by level.
-- job_hours() hours charged to each job per week, for everyone on the staff list. Crew can only read
--             their own time entries, so this is how they see how their job is doing (hours only,
--             never dollars or who charged what).

create table if not exists public.job_costs (
  id text primary key,
  data jsonb not null,
  updated_at timestamptz not null default now()
);
alter table public.job_costs enable row level security;
drop policy if exists mgr_all on public.job_costs;
create policy mgr_all on public.job_costs for all to authenticated
  using (public.is_time_manager()) with check (public.is_time_manager());
do $$ begin
  alter publication supabase_realtime add table public.job_costs;
exception when duplicate_object then null;
end $$;

create or replace function public.job_hours() returns table (job_id text, wk date, hours numeric)
language sql stable security definer set search_path = public as $$
  select data ->> 'jobId', date_trunc('week', (data ->> 'date')::date)::date, sum(coalesce((data ->> 'hours')::numeric, 0))
  from public.time_entries
  where public.is_staff() and data ->> 'kind' = 'job' and coalesce(data ->> 'jobId', '') <> ''
  group by 1, 2;
$$;
revoke all on function public.job_hours() from public, anon;
grant execute on function public.job_hours() to authenticated;

-- Check: this should return without an error (and list hours once time has been charged to jobs).
select * from public.job_hours() limit 5;

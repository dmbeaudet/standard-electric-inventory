-- Time keeping (business suite): run once in Supabase (SQL Editor > New query > paste > Run).
-- Safe to run again. Needs schema.sql to have been run first (it uses public.staff and public.is_staff()).
--
-- time_entries   one row per time entry (date, hours, job or category, note), entered by hand
-- pto_grants     PTO and sick hours a manager adds (or takes away); PTO and sick entries subtract
-- time_managers  who can see everyone's time and add PTO/sick hours
--
-- Crew members can only see and change their own time. Managers see and change everyone's.

create table if not exists public.time_managers (
  email text primary key
);

create or replace function public.is_time_manager() returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_staff() and exists (select 1 from public.time_managers where lower(email) = lower(auth.jwt() ->> 'email'));
$$;

-- The people rows (the crew list) that belong to whoever is signed in: matched by email, or by the name on the staff list.
create or replace function public.time_my_pids() returns setof text
language sql stable security definer set search_path = public as $$
  select p.id from public.people p
  where lower(coalesce(p.data ->> 'email', '')) = lower(auth.jwt() ->> 'email')
     or lower(p.data ->> 'name') = (select lower(s.name) from public.staff s where lower(s.email) = lower(auth.jwt() ->> 'email') limit 1);
$$;

do $$
declare t text;
begin
  foreach t in array array['time_entries','pto_grants'] loop
    execute format('create table if not exists public.%I (id text primary key, data jsonb not null, updated_at timestamptz not null default now())', t);
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists staff_all on public.%I', t);
    execute format('drop policy if exists own_read on public.%I', t);
    execute format('drop policy if exists own_write on public.%I', t);
    execute format('drop policy if exists mgr_write on public.%I', t);
    begin
      execute format('alter publication supabase_realtime add table public.%I', t);
    exception when duplicate_object then null;
    end;
  end loop;
end $$;

-- Read: your own rows, or everything if you are a manager.
create policy own_read on public.time_entries for select to authenticated using (
  public.is_time_manager()
  or (public.is_staff() and (lower(data ->> 'email') = lower(auth.jwt() ->> 'email') or data ->> 'pid' in (select public.time_my_pids()))));
create policy own_read on public.pto_grants for select to authenticated using (
  public.is_time_manager()
  or (public.is_staff() and (lower(data ->> 'email') = lower(auth.jwt() ->> 'email') or data ->> 'pid' in (select public.time_my_pids()))));

-- Write time: your own entries, or anyone's if you are a manager.
create policy own_write on public.time_entries for all to authenticated
  using (public.is_time_manager() or (public.is_staff() and (lower(data ->> 'email') = lower(auth.jwt() ->> 'email') or data ->> 'pid' in (select public.time_my_pids()))))
  with check (public.is_time_manager() or (public.is_staff() and (lower(data ->> 'email') = lower(auth.jwt() ->> 'email') or data ->> 'pid' in (select public.time_my_pids()))));

-- Only managers add or remove PTO and sick hours.
create policy mgr_write on public.pto_grants for all to authenticated
  using (public.is_time_manager()) with check (public.is_time_manager());

alter table public.time_managers enable row level security;
drop policy if exists staff_read on public.time_managers;
drop policy if exists mgr_write on public.time_managers;
create policy staff_read on public.time_managers for select to authenticated using (public.is_staff());
create policy mgr_write on public.time_managers for all to authenticated using (public.is_time_manager()) with check (public.is_time_manager());

create index if not exists time_entries_date on public.time_entries ((data ->> 'date'));
create index if not exists time_entries_pid on public.time_entries ((data ->> 'pid'));

-- First manager: whoever on the staff list is named Dave. Add others from the app (Team > Settings),
-- or here, e.g.  insert into public.time_managers (email) values ('someone@example.com') on conflict do nothing;
insert into public.time_managers (email)
  select lower(email) from public.staff where name ilike 'dave%'
  on conflict do nothing;

-- If nobody is a manager yet, the first staff member to tap "Make me the manager" in the app becomes one.
create or replace function public.claim_time_manager() returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if public.is_staff() and not exists (select 1 from public.time_managers) then
    insert into public.time_managers (email) values (lower(auth.jwt() ->> 'email')) on conflict do nothing;
  end if;
  return public.is_time_manager();
end $$;
revoke all on function public.claim_time_manager() from public, anon;
grant execute on function public.claim_time_manager() to authenticated;

-- Check: this should list at least one email. If it is empty, add yours with the insert line above.
select email as time_managers from public.time_managers;

-- Standard Electric Inventory: run once in Supabase (SQL Editor > New query > paste > Run).
-- Each collection is a table of JSON documents, matching the app's storage layer.

create table if not exists public.staff (
  email text primary key,
  name  text
);

create or replace function public.is_staff() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.staff where lower(email) = lower(auth.jwt() ->> 'email'));
$$;

do $$
declare t text;
begin
  foreach t in array array['items','people','log','meta','jobs'] loop
    execute format('create table if not exists public.%I (id text primary key, data jsonb not null, updated_at timestamptz not null default now())', t);
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists staff_all on public.%I', t);
    execute format('create policy staff_all on public.%I for all to authenticated using (public.is_staff()) with check (public.is_staff())', t);
    begin
      execute format('alter publication supabase_realtime add table public.%I', t);
    exception when duplicate_object then null;
    end;
  end loop;
end $$;

alter table public.staff enable row level security;
drop policy if exists staff_read on public.staff;
create policy staff_read on public.staff for select to authenticated using (public.is_staff());

-- Add each employee who should have access (repeat for all ~10):
-- insert into public.staff (email, name) values ('someone@example.com', 'Jack');

-- Saved jobs also need the prints storage bucket: run supabase/jobs.sql as well.

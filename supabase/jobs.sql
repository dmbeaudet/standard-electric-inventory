-- Saved jobs and print storage. Run once in Supabase (SQL Editor > New query > paste > Run).
-- Safe to run again. Needs schema.sql to have been run first (it uses public.is_staff()).

create table if not exists public.jobs (id text primary key, data jsonb not null, updated_at timestamptz not null default now());
alter table public.jobs enable row level security;
drop policy if exists staff_all on public.jobs;
create policy staff_all on public.jobs for all to authenticated using (public.is_staff()) with check (public.is_staff());
do $$ begin
  alter publication supabase_realtime add table public.jobs;
exception when duplicate_object then null; end $$;

-- Private storage bucket for uploaded prints (PDFs and photos), 50 MB per file
insert into storage.buckets (id, name, public, file_size_limit)
values ('prints', 'prints', false, 52428800)
on conflict (id) do nothing;

drop policy if exists prints_staff on storage.objects;
create policy prints_staff on storage.objects for all to authenticated
  using (bucket_id = 'prints' and public.is_staff())
  with check (bucket_id = 'prints' and public.is_staff());

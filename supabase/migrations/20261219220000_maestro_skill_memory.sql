-- Maestro persistent skill memory (2026-12-19). NOT YET APPLIED: owner
-- approves production migrations. Additive only: one new table, no change to
-- any existing table, price, credit or Stripe object.
--
-- One row per user: the folded preference profile and Academy progress from
-- lib/maestro/skill-memory.js. The app writes it with the service role from
-- /api/maestro/memory; users may read only their own row.
create table if not exists public.maestro_skill_memory (
  user_id uuid primary key references auth.users (id) on delete cascade,
  memory jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  constraint maestro_skill_memory_size check (pg_column_size(memory) < 65536)
);

alter table public.maestro_skill_memory enable row level security;

drop policy if exists "maestro_skill_memory_owner_read" on public.maestro_skill_memory;
create policy "maestro_skill_memory_owner_read"
  on public.maestro_skill_memory for select
  to authenticated
  using ((select auth.uid()) = user_id);

-- One-of-a-kind Maestro characters (2026-12-19). NOT YET APPLIED: owner
-- approves production migrations. Additive only: one new table, no change to
-- any existing table, price, credit or Stripe object.
--
-- One row per saved character look: a fingerprint (exact-copy check) and a
-- small number vector (near-copy check) from lib/maestro/uniqueness.js. No
-- rig, name or story is stored. Written by the app with the service role
-- from /api/maestro/looks; creators may read only their own rows.
create table if not exists public.maestro_character_looks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  asset_id text not null,
  fingerprint text not null,
  vector jsonb not null,
  created_at timestamptz not null default now(),
  constraint maestro_character_looks_asset unique (user_id, asset_id),
  constraint maestro_character_looks_vector_size check (pg_column_size(vector) < 4096)
);

create index if not exists maestro_character_looks_fingerprint_idx on public.maestro_character_looks (fingerprint);

alter table public.maestro_character_looks enable row level security;

drop policy if exists "maestro_character_looks_owner_read" on public.maestro_character_looks;
create policy "maestro_character_looks_owner_read"
  on public.maestro_character_looks for select
  to authenticated
  using ((select auth.uid()) = user_id);

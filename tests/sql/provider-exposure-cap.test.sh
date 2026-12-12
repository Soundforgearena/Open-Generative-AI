#!/usr/bin/env bash
# Real-Postgres test for public.reserve_provider_credits_v1.
#
# Starts a throwaway local Postgres, loads the production column layout of the
# credit tables, the repository's own reserve_credits_v2 / reserve_paid_credits_v1
# definitions and the new capped wrapper, then proves:
#   1. 12 concurrent 101-credit starts against a 500-cent cap: exactly 4 succeed
#      and outstanding exposure never exceeds the cap.
#   2. 8 concurrent retries with one idempotency key: one reservation, one debit.
#   3. A rejected start writes no reservation, ledger entry or wallet debit.
#   4. Cap 0 (owner disabled) rejects every start.
#   5. A retry of an existing reservation succeeds even when the cap is full.
#   6. Paid-only mode still requires purchased credits.
# No network, credentials or provider calls. Usage: bash tests/sql/provider-exposure-cap.test.sh
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
PGBIN="${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)}"
[ -x "$PGBIN/postgres" ] || { echo "SKIP: no local postgres server binaries"; exit 0; }

WORK="$(mktemp -d)"
PORT="${PGPORT_TEST:-55439}"
RUN=()
if [ "$(id -u)" = 0 ]; then chown postgres "$WORK"; RUN=(runuser -u postgres --); fi
cleanup() { "${RUN[@]}" "$PGBIN/pg_ctl" -D "$WORK/data" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$WORK"; }
trap cleanup EXIT

"${RUN[@]}" "$PGBIN/initdb" -D "$WORK/data" -U postgres -A trust >/dev/null
"${RUN[@]}" "$PGBIN/pg_ctl" -D "$WORK/data" -o "-p $PORT -k $WORK -c listen_addresses=''" -l "$WORK/log" -w start >/dev/null
PSQL=(psql -X -q -v ON_ERROR_STOP=1 -h "$WORK" -p "$PORT" -U postgres -d postgres)

extract() { # file function-name -> last "create or replace function public.<name>(" .. "$$;"
  awk -v name="$2" '
    tolower($0) ~ "^create or replace function public\\." name "\\(" { buf=""; on=1 }
    on { buf = buf $0 "\n" }
    on && /^\$\$;/ { last=buf; on=0 }
    END { printf "%s", last }' "$1"
}

{
  cat <<'SQL'
create role anon; create role authenticated; create role service_role;
create table public.credit_wallets (
  user_id uuid primary key, balance integer not null default 0,
  lifetime_purchased integer not null default 0, lifetime_consumed integer not null default 0,
  updated_at timestamptz not null default now(), net_cents_per_credit numeric not null default 0);
create table public.credit_reservations (
  id uuid primary key default gen_random_uuid(), user_id uuid not null, generation_job_id uuid,
  credits integer not null, status text not null default 'reserved',
  expires_at timestamptz not null default now() + interval '2 hours',
  created_at timestamptz not null default now(), operation text, estimated_credits integer,
  max_reservation_credits integer, settled_credits integer, released_credits integer,
  pricing_policy_version text, idempotency_key text, updated_at timestamptz not null default now());
create unique index credit_reservations_user_idempotency_idx on public.credit_reservations(user_id, idempotency_key);
create table public.payment_records (
  id uuid primary key default gen_random_uuid(), user_id uuid not null, provider text not null,
  amount_cents integer not null, credits integer not null, status text not null,
  created_at timestamptz not null default now(), available_credits integer not null default 0);
create table public.reservation_credit_allocations (
  allocation_order bigserial unique, reservation_id uuid not null, payment_record_id uuid not null,
  allocated_credits integer not null, consumed_credits integer not null default 0,
  released_credits integer not null default 0, primary key (reservation_id, payment_record_id));
create table public.credit_ledger (
  id uuid primary key default gen_random_uuid(), user_id uuid not null, amount integer not null,
  entry_type text not null, reference_id text, description text, created_at timestamptz not null default now());
SQL
  extract "$ROOT/supabase/migrations/20260907043922_transaction_integrity_hardening.sql" reserve_credits_v2
  extract "$ROOT/supabase/migrations/20261002210757_director_paid_credits_only.sql" reserve_paid_credits_v1
  cat "$ROOT"/supabase/migrations/*_atomic_provider_exposure_cap.sql
} | "${PSQL[@]}" >/dev/null

fail() { echo "FAIL: $*"; exit 1; }
q() { "${PSQL[@]}" -tA -c "$1"; }
reset() {
  q "truncate credit_reservations, credit_ledger, reservation_credit_allocations, payment_records, credit_wallets;
     insert into credit_wallets(user_id, balance)
       select ('00000000-0000-0000-0000-0000000000' || lpad(i::text, 2, '0'))::uuid, 1100 from generate_series(1, 12) i;" >/dev/null
}
reserve() { # user-number key cap [paid_only]
  "${PSQL[@]}" -tA -c "select id from reserve_provider_credits_v1(${4:-false}, $3, 1,
    '00000000-0000-0000-0000-0000000000$(printf %02d "$1")', 'video', 101, 101, 'test', '$2');" 2>&1 || true
}

# 1. Concurrent starts from 12 users cannot exceed a $5 cap together.
reset
for i in $(seq 1 12); do reserve "$i" "k$i" 500 > "$WORK/c$i" & done; wait
ok=$(q "select count(*) from credit_reservations where status='reserved'")
sum=$(q "select coalesce(sum(max_reservation_credits),0) from credit_reservations where status='reserved'")
limited=$(cat "$WORK"/c* | grep -c PROVIDER_EXPOSURE_LIMIT || true)
[ "$ok" = 4 ] || fail "expected 4 concurrent reservations under the cap, got $ok"
[ "$sum" -le 500 ] || fail "outstanding exposure $sum exceeds cap 500"
[ "$limited" = 8 ] || fail "expected 8 PROVIDER_EXPOSURE_LIMIT rejections, got $limited"
debited=$(q "select count(*) from credit_wallets where balance = 999")
[ "$debited" = 4 ] || fail "expected exactly 4 wallets debited, got $debited"
echo "PASS concurrent starts: 4 of 12 reserved, outstanding ${sum}c <= 500c, 8 rejected"

# 2. Concurrent retries with one key debit once.
reset
for i in $(seq 1 8); do reserve 1 same-key 500 > "$WORK/r$i" & done; wait
ids=$(cat "$WORK"/r* | grep -E '^[0-9a-f-]{36}$' | sort -u | wc -l)
rows=$(q "select count(*) from credit_reservations")
bal=$(q "select balance from credit_wallets where user_id='00000000-0000-0000-0000-000000000001'")
ledger=$(q "select count(*) from credit_ledger")
[ "$ids" = 1 ] && [ "$rows" = 1 ] && [ "$bal" = 999 ] && [ "$ledger" = 1 ] \
  || fail "retries: ids=$ids rows=$rows balance=$bal ledger=$ledger"
echo "PASS concurrent retries: 1 reservation, 1 ledger debit, balance 1100 -> 999"

# 3. A rejected start takes nothing.
reset
q "insert into credit_reservations(user_id, credits, max_reservation_credits, status, idempotency_key)
   values ('00000000-0000-0000-0000-000000000012', 450, 450, 'reserved', 'existing')" >/dev/null
out=$(reserve 1 rejected 500)
echo "$out" | grep -q PROVIDER_EXPOSURE_LIMIT || fail "expected rejection, got: $out"
[ "$(q "select balance from credit_wallets where user_id='00000000-0000-0000-0000-000000000001'")" = 1100 ] || fail "rejected start debited the wallet"
[ "$(q "select count(*) from credit_ledger")" = 0 ] || fail "rejected start wrote a ledger row"
[ "$(q "select count(*) from credit_reservations where idempotency_key='rejected'")" = 0 ] || fail "rejected start created a reservation"
echo "PASS rejected start: no reservation, no ledger row, balance unchanged"

# 4. Owner setting 0 disables provider spend.
reset
reserve 1 zero 0 | grep -q PROVIDER_EXPOSURE_LIMIT || fail "cap 0 allowed a reservation"
echo "PASS cap 0 rejects every start"

# 5. Retry of an existing reservation succeeds while the cap is full.
reset
first=$(reserve 1 mine 500)
q "insert into credit_reservations(user_id, credits, max_reservation_credits, status, idempotency_key)
   values ('00000000-0000-0000-0000-000000000012', 399, 399, 'reserved', 'fill')" >/dev/null
again=$(reserve 1 mine 500)
[ "$first" = "$again" ] || fail "retry under a full cap returned '$again', expected '$first'"
[ "$(q "select count(*) from credit_ledger")" = 1 ] || fail "retry under a full cap debited again"
echo "PASS retry under a full cap returns the original reservation without a second debit"

# 6. Paid-only mode keeps the purchased-credits rule.
reset
reserve 1 paid 500 true | grep -q INSUFFICIENT_PAID_CREDITS || fail "paid-only reserved unpaid credits"
echo "PASS paid-only mode still requires purchased credits"

# 7. Only the service role can call it.
[ "$(q "select has_function_privilege('authenticated', 'reserve_provider_credits_v1(boolean,integer,integer,uuid,text,integer,integer,text,text,integer)', 'execute')")" = f ] || fail "authenticated can execute"
[ "$(q "select has_function_privilege('service_role', 'reserve_provider_credits_v1(boolean,integer,integer,uuid,text,integer,integer,text,text,integer)', 'execute')")" = t ] || fail "service_role cannot execute"
echo "PASS only service_role may execute"
echo "ALL PASS"

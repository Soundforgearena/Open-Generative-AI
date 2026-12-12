-- Atomic provider-exposure cap for credit reservations that lead to provider
-- spend (videos and stills).
--
-- The server computes the cap (35% of trailing 30-day real revenue, or the
-- owner's starting allowance of at most $5 when real revenue is zero) and
-- passes it in. This function enforces it under one global advisory lock, so
-- concurrent starts cannot each see the same "remaining" capacity and together
-- exceed the cap. A retry with an existing idempotency key is never counted
-- again: it falls through to the underlying reservation function, which returns
-- the original reservation (or raises IDEMPOTENCY_KEY_CONFLICT) without a debit.
-- A rejected start raises before any wallet, ledger or reservation write.
--
-- Additive only: reserve_credits_v2 and reserve_paid_credits_v1 are unchanged.

create or replace function public.reserve_provider_credits_v1(
  p_paid_only boolean,
  p_exposure_cap_cents integer,
  p_credit_usd_cents integer,
  p_user_id uuid,
  p_operation text,
  p_estimated_credits integer,
  p_max_reservation_credits integer,
  p_pricing_policy_version text,
  p_idempotency_key text,
  p_ttl_seconds integer default 900
)
returns public.credit_reservations
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_outstanding_credits bigint;
  v_row public.credit_reservations;
begin
  if p_paid_only is null
     or p_exposure_cap_cents is null or p_exposure_cap_cents < 0
     or p_credit_usd_cents is null or p_credit_usd_cents < 0
     or p_idempotency_key is null or length(p_idempotency_key) = 0 then
    raise exception 'Invalid provider exposure request';
  end if;

  -- One global lock for every capped reservation. Held until this
  -- transaction commits, so the next caller sees this reservation.
  perform pg_advisory_xact_lock(hashtext('cinexvideo.provider_exposure_cap')::bigint);

  if not exists (
    select 1 from public.credit_reservations
     where user_id = p_user_id and idempotency_key = p_idempotency_key
  ) then
    select coalesce(sum(greatest(0, coalesce(max_reservation_credits, credits))), 0)
      into v_outstanding_credits
      from public.credit_reservations
     where status = 'reserved';

    if (v_outstanding_credits + greatest(0, coalesce(p_max_reservation_credits, 0)))
         * p_credit_usd_cents > p_exposure_cap_cents then
      raise exception 'PROVIDER_EXPOSURE_LIMIT';
    end if;
  end if;

  if p_paid_only then
    v_row := public.reserve_paid_credits_v1(
      p_user_id, p_operation, p_estimated_credits, p_max_reservation_credits,
      p_pricing_policy_version, p_idempotency_key, p_ttl_seconds);
  else
    v_row := public.reserve_credits_v2(
      p_user_id, p_operation, p_estimated_credits, p_max_reservation_credits,
      p_pricing_policy_version, p_idempotency_key, p_ttl_seconds);
  end if;
  return v_row;
end;
$function$;

revoke all on function public.reserve_provider_credits_v1(
  boolean, integer, integer, uuid, text, integer, integer, text, text, integer
) from public, anon, authenticated;
grant execute on function public.reserve_provider_credits_v1(
  boolean, integer, integer, uuid, text, integer, integer, text, text, integer
) to service_role;

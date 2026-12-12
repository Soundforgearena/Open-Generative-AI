# Starting provider-exposure allowance

The owner may opt into a small provider-exposure allowance before real revenue
exists. This does not grant credits, authorize a generation, or bypass other gates.

## Policy

- With zero trailing 30-day real revenue, the cap is the server-configured allowance,
  defaulting to zero and never exceeding 500 cents ($5 USD).
- With any positive trailing 30-day real revenue, the cap remains
  `Math.round(trailingRevenueCents * 0.35)`. The allowance is ignored, not added or
  used as a minimum.
- All outstanding reserved credits, converted to USD cents by the existing
  accounting, reduce the remaining capacity. This is an outstanding-exposure limit,
  not a lifetime spending budget; settled or released reservations free capacity.
- Requests above remaining capacity are blocked. The existing near-limit queue,
  risk checks, credit requirements, reservations, and idempotency stay unchanged.

## Owner configuration

Set `CINEXVIDEO_STARTING_PROVIDER_ALLOWANCE_CENTS` on the production Railway
`studio` service. Only unsigned decimal integer strings representing safe integers
are accepted: `0` disables; `250` permits up to $2.50; `500` permits up to $5.
Larger valid integers are clamped to 500. Missing, empty, signed, whitespace-padded,
fractional, scientific-notation, malformed, and unsafe-integer values disable it.

The setting is read at server runtime in `loadRuntimeSafetySignals`, then passed
to the shared exposure guard. It is not a `NEXT_PUBLIC_*` variable, build-time
browser configuration, request field, or editable `app_settings` row. The previous
unmerged `provider_exposure_floor` database proposal is not used.

## Rollout and rollback

Merge only after CI passes. Wait for Railway to deploy the merged revision
successfully, then set the production variable to `500` and let the configuration
deployment complete. Confirm health and the deployed revision without starting
a generation. Keep maintenance enabled and Stripe in test mode throughout.

To disable, set the variable to `0` (or remove it) and deploy that configuration.
No migration, secret rotation, payment-mode change, or video generation is needed.

## Atomic enforcement (2026-12)

The JavaScript guard above reads outstanding reservations and then reserves, so
two starts arriving together could both see the same remaining capacity and
together exceed the cap. Every reservation that leads to provider spend (Studio
videos in `app/api/generate` and scene stills in `lib/generation/still-job.js`)
now goes through `public.reserve_provider_credits_v1`, which:

- takes one global transaction advisory lock, so capped reservations run one at a time;
- recomputes all outstanding `reserved` credits inside that lock and raises
  `PROVIDER_EXPOSURE_LIMIT` before any wallet, ledger or reservation write when
  `outstanding + requested` would exceed the server-computed cap;
- skips the cap check for a retry whose idempotency key already has a reservation,
  then delegates to the unchanged `reserve_credits_v2` / `reserve_paid_credits_v1`,
  which return the original reservation without a second debit;
- is executable by `service_role` only. The cap is computed on the server
  (35% of trailing real revenue, or this allowance at zero revenue) and is never
  taken from the request.

The route also no longer blocks a retry of an existing reservation with
"temporarily at capacity" because of that reservation's own exposure.

Real-Postgres proof: `bash tests/sql/provider-exposure-cap.test.sh` (also in CI).

Rollout order: apply migration `20261212001500_atomic_provider_exposure_cap.sql`
to production **before** the app revision that calls it is deployed; otherwise
every new generation fails with "Could not reserve credits". The migration is
additive and safe to apply ahead of the code.

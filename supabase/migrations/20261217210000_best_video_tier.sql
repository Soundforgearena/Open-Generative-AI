-- Best video quality (2026-12-17): Seedance 2.5, the top-ranked
-- image-to-video model (Artificial Analysis arena, Nov 2026), always made at
-- 1080p. Every non-sung shot uses seedance-2.5-image-to-video and dance shots
-- use seedance-2.5-omni-reference (the still + the song slice). Sung shots
-- keep Kling Avatar 2.0 Pro for lip sync on every tier.
-- MUAPI playground pages (checked 2026-12-17): $0.85/s at 1080p for both.
-- Per-second prices live in lib/billing/provider-pricing.js; the rule cost is
-- a floor (a 4 s clip at 1080p). Same overheads, fees and 65% margin as the
-- other tiers.
insert into public.model_cost_rules (
  provider, model, operation, customer_label, active, customer_visible,
  provider_cost_cents, max_duration_seconds, max_references, max_resolution,
  fixed_overhead_cents, variable_overhead_percent, payment_fee_fixed_cents, payment_fee_percent,
  target_margin_percent, minimum_customer_price_cents
)
select v.provider, v.model, 'video', v.label, true, false,
       v.cost, v.max_seconds, 1, null,
       0.25, 5, 0.3, 3.5,
       65, 2
from (values
  ('muapi', 'seedance-2.5-image-to-video', 'Best video', 340::numeric, 12),
  ('muapi', 'seedance-2.5-omni-reference', 'Best dance shot', 340::numeric, 15)
) as v(provider, model, label, cost, max_seconds)
where not exists (
  select 1 from public.model_cost_rules r where r.model = v.model and r.operation = 'video'
);

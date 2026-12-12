-- Video quality tiers (owner decision 2026-12-12): Budget keeps Seedance 1.5
-- Pro; Standard (default) is Gemini Omni Flash 1.2; Premium is Grok Imagine
-- Video 1.5. Per-second prices live in lib/billing/provider-pricing.js; the
-- rule cost is a floor (a 4 s clip at 720p), like the Seedance rule.
-- Same overheads, fees and 65% margin as the existing Seedance rule.
insert into public.model_cost_rules (
  provider, model, operation, customer_label, active, customer_visible,
  provider_cost_cents, customer_price_cents, max_duration_seconds, max_references, max_resolution,
  fixed_overhead_cents, variable_overhead_percent, payment_fee_fixed_cents, payment_fee_percent,
  target_margin_percent, minimum_customer_price_cents
)
select v.provider, v.model, 'video', v.label, true, false,
       v.cost, round(v.cost / 0.35, 4), 12, 1, null,
       0.25, 5, 0.3, 3.5,
       65, 2
from (values
  ('muapi', 'gemini-omni-flash-1-2-image-to-video', 'Standard video', 28::numeric),
  ('muapi', 'grok-imagine-video-1-5-image-to-video', 'Premium video', 56::numeric)
) as v(provider, model, label, cost)
where not exists (
  select 1 from public.model_cost_rules r where r.model = v.model and r.operation = 'video'
);

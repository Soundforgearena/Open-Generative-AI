-- Sung and talking scenes move to Kling Avatar 2.0 Pro ($0.15/s of audio,
-- https://muapi.ai/ai-avatar-lipsync-api, checked 2026-12-14). The separate
-- video-to-video lip sync step (VEED / Creatify) is retired: it repainted the
-- mouth and left it hazy. Must be applied before the code that uses it deploys.
insert into public.model_cost_rules (
  provider, model, operation, provider_cost_cents,
  target_margin_percent, payment_fee_percent, payment_fee_fixed_cents,
  fixed_overhead_cents, variable_overhead_percent, minimum_customer_price_cents,
  max_duration_seconds, max_references, max_resolution, customer_visible, customer_label, active
) values (
  'muapi', 'kling-v2-avatar-pro', 'video', 75,
  65, 3.5, 0.3, 0.25, 5, 2,
  60, 1, null, false, 'Sung performance', true
)
on conflict (provider, model, operation) do update set active = true, provider_cost_cents = excluded.provider_cost_cents;

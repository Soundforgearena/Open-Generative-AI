# CinexVideo Maestro — implementation tracker

Version-controlled tracker for the Maestro, Showrunner, Toon Studio and CINEX ZERO work
(GitHub Issues is disabled on this repository). Every agent updates this file on its own
branch; nobody edits another agent's rows without asking in the PR.

| Field | Value |
| --- | --- |
| Owner | ISHYWAL5 (approves merges, production migrations, deploys, prices) |
| Implementation | Claude (Claude Code), branch `claude/project-thread-ust7kd` |
| Independent review | ChatGPT (architecture, pricing, security, deployment readiness, on request) |
| Started | 2026-12-19 |
| Production status | **Not deployed.** Merged code is inert in production until feature flags are set (see Deployment). |

## 0. Source of requirements

The owner's kickoff message (2026-12-19) refers to an "approved master directive". The
full directive text is **not in this repository or in the project files** available to
Claude, so this first increment is built from the kickoff message itself:

- Enhanced Showrunner Skill, Maestro Academy, persistent skill memory
- Visual Production Bible, professional reusable character assets
- Native animation (Toon Studio) and CINEX ZERO (local, no compulsory generation API fees)
- Transparent pay-as-you-go cloud and hybrid pricing with configurable margins and spend safeguards
- Preserve existing studios, auth, projects, Stripe, credits, continuity; no new Stripe prices
- Real animated demonstration footage, acceptance tests with evidence

**Action for ChatGPT / owner:** commit the approved directive as `docs/CINEX-MAESTRO-DIRECTIVE.md`
so gaps between it and section 4 below can be reconciled line by line.

## 1. Coordination protocol (Claude + ChatGPT)

- One branch per agent and per workstream. Claude: `claude/*`. Suggested for ChatGPT: `chatgpt/*`.
- Never force-push or rebase another agent's branch. Propose changes to another agent's
  files as a PR comment or a separate PR.
- Each PR records here: branch, commit SHA, tests run (with counts), what is unverified.
- Shared production services (Railway `studio`, Supabase prod, Stripe, R2) are changed only
  with the owner's explicit approval in the project thread.

| Workstream | Owner | Branch | Status |
| --- | --- | --- | --- |
| Maestro core libraries, Toon Studio, CINEX ZERO renderer, Maestro page | Claude | `claude/project-thread-ust7kd` | PR 137 open, awaiting review |
| Directive reconciliation, architecture/pricing/security review | ChatGPT | — | Waiting for request |
| Staging environment | Owner decision | — | Blocked (see section 7) |

## 2. Existing-platform audit (done before any change)

Audited `main` at `14a62bb` (2026-12-19). Findings that shaped the design:

| Area | Where | Finding | Impact on Maestro |
| --- | --- | --- | --- |
| Studios | `app/studio`, `app/music-video/*`, `app/create/*` (story, script, director, series, project, review), `app/editor`, `app/premieres` | Live AI-video studios on MUAPI providers, quality tiers, Director (OpenAI) | Untouched. Maestro is a new route `/maestro`. |
| Auth | `middleware.js`, `lib/cinexvideo-server.js` `guard()`, Supabase Google sign-in | Bearer-token guard, admin/super-admin roles, maintenance gate | New API route reuses `guard()` unchanged. |
| Projects | `projects`, `scenes`, `scene_versions`, `project_assets` tables | Series = projects sharing `visual_identity.series.id` | Not modified. Maestro plans live client-side / in local files for now. |
| Stripe | `app/api/billing/*`, `lib/billing/payment-mode*.js` | Packs use inline `price_data`; live keys exist; test mode active | **No Stripe calls, prices or products added.** |
| Credits | `credit_wallets`, `credit_ledger`, `credit_reservations`, `reserve_provider_credits_v1`, `lib/billing/*` | 1 credit = 1 cent, 67.5% target margin, at-cost for super admins, spend guard (`under-cost.js`) | Maestro pricing **imports** `MARGIN_POLICY` and `NET_CENTS_PER_CREDIT`; changes none of them. |
| Continuity | `lib/continuity/*`, `lib/director/series.js` (bible, `lockCharacters`), PR 132 hand-off frames | Text character cards for AI models | Maestro adds a *visual* bible with hashed rigs; existing continuity untouched. |
| Runtime | `Dockerfile` (node 22 bookworm, ffmpeg, python whisper) | ffmpeg already present in production image; sharp ships with Next | CINEX ZERO needs no new production dependency. espeak-ng is optional. |

Result of the first commit: **only new files were added**. Later commits make three small,
flag-gated edits to shared files (owner chose the Maestro-only staging service and said
"Proceed" on 2026-12-19):

- `Dockerfile`: declares the `NEXT_PUBLIC_CINEX_MAESTRO` build arg (unset in production, so no change there).
- `lib/billing/director-pricing.js`: adds a `maestro_dialogue` token budget; no existing kind's price changes.
- `app/api/director/route.js` + `lib/cinexvideo-client.js`: a new `mode: 'maestro_dialogue'` that returns 404 unless `CINEX_MAESTRO_DIRECTOR=on`; existing modes untouched.

## 3. Architecture decisions

| # | Decision | Why |
| --- | --- | --- |
| ADR-1 | All Maestro logic is pure, dependency-free ESM in `lib/maestro/` | Same code runs in the browser preview, Next routes and the local renderer, so preview == render. |
| ADR-2 | Characters are parametric rigs (JSON) with a content hash; assets version only when the look changes | Exact continuity for toons, reusable across shots/episodes/series, auditable. |
| ADR-3 | Frames are SVG; locally rasterised with sharp (librsvg) and piped to ffmpeg | No GPU, no paid API; deterministic; ~50 s wall per output minute on 4 vCPU. |
| ADR-4 | Lip sync is driven by the recorded voice's RMS envelope, mouth shapes by text visemes | Real sync to whatever local voice engine is present. |
| ADR-5 | Voices: espeak-ng if installed, else a built-in synthesised toon voice; browser preview uses the browser's own speech engine | Zero compulsory fees; works on any machine. |
| ADR-6 | The local Showrunner is a deterministic template engine that grades itself against `SKILL_RULES`; `toDirectorBrief()` hands the same rules to the existing paid Director for cloud mode | Free planning offline; one craft standard for both paths. |
| ADR-7 | Skill memory is an event-folded profile with three stores (localStorage, local JSON file, one Supabase row) | Persistent without schema churn; reducer is pure and tested. |
| ADR-8 | Maestro pricing is a separate **proposal** module; existing prices pass through as `existing-price` lines | Owner rule: keep commercial pricing until real costs are measured; no Stripe changes. |
| ADR-9 | Everything ships behind flags: `NEXT_PUBLIC_CINEX_MAESTRO=on` (page), `CINEX_MAESTRO_MEMORY=on` (API) | Merging cannot change production behaviour. |

## 4. Components and status

| Component | Files | Status | Evidence |
| --- | --- | --- | --- |
| Reusable character assets | `lib/maestro/characters.js` | Done (v1): rig schema, normalisation, hash, versioning, 9 poses, 7 expressions, 7 visemes, 8 hair styles, 6 outfits, 5 accessories, model sheets | Tests 1–3; `character-*.png` |
| Toon Studio animation engine | `lib/maestro/toon/{timeline,frame,locations}.js` | Done (v1): blocking/walks, camera framings (wide/two/medium/close/over) and moves (push/pull/pan), blinks, breathing, gestures, subtitles, title cards, fades, 6 parallax set kits | Tests 4–7; demo footage |
| Showrunner Skill | `lib/maestro/showrunner.js` | Done (v1): premise → series/cast/locations/episodes/scenes/shots/lines; runtime fitting; writers'-room review against 10 rules incl. "fresh" (no replayed dialogue) | Tests 8–11; demo plan score 100/100 |
| Persistent skill memory | `lib/maestro/skill-memory.js`, `app/api/maestro/memory/route.js`, migration `20261219220000_maestro_skill_memory.sql` | Done in code. Browser + local file stores live; Supabase store **off** until migration applied | Tests 11–13 |
| Maestro Academy | `lib/maestro/academy.js` | Done (v1): 3 courses, 9 graded lessons, XP and 6 levels | Test 14; UI check |
| Visual Production Bible | `lib/maestro/production-bible.js` | Done (v1): locked assets, sets, palette, rules, continuity verifier, one-page sheet | Test 18; `production-bible.png` |
| CINEX ZERO renderer | `lib/maestro/zero/{render,audio}.js`, `scripts/cinex-zero.mjs` | Done (v1): voices → retimed shots → score + ducked mix → frames → H.264/AAC MP4 + manifest with metering | Test 20 (real MP4); demo footage |
| Cloud / hybrid pricing + safeguards | `lib/maestro/pricing.js` | **Proposal** (not wired to billing) | Tests 15–17 |
| Cloud dialogue via the AI Director | `lib/maestro/director-dialogue.js`, `/api/director` mode `maestro_dialogue`, Showrunner button | Done in code, **off** (`CINEX_MAESTRO_DIRECTOR=on` + `NEXT_PUBLIC_CINEX_MAESTRO_DIRECTOR=on`). Uses the existing reserve → settle → release path, moderation of the creator's text, idempotent replay. Live OpenAI call **unverified** | Tests 21–22 |
| Maestro page | `app/maestro/*`, `components/maestro/MaestroStudio.js` | Done behind flag: Showrunner, Bible, Toon Studio player, Academy, ZERO & pricing | Browser run (section 6) |

## 5. Pricing proposal (for owner + ChatGPT review — not live)

- **ZERO (local):** 0 credits, $0 external cost, always. Paid cloud items are refused in ZERO and listed as warnings.
- **Cloud:** new items priced from cost: `credits = ceil(cost / (NET_CENTS_PER_CREDIT × (1 − margin)))`, floored at cost; default margin = existing target 67.5%.
- **Hybrid:** local render + chosen cloud items; default margin 65% (existing minimum).
- **Existing priced items** (AI video tiers, Director, exports) pass through with their current credits, unchanged.
- **Safeguards:** per-job cap 2,500 credits, daily cap 6,000, confirmation at ≥150, balance check; never below cost. All configurable.
- **Measured operating cost (CINEX ZERO render, this dev container, 4 vCPU Xeon 2.1 GHz):** episode 1 used 110.7 s node CPU + 47.4 s ffmpeg CPU for 61.6 s of 720p24 output ≈ 2.6 vCPU-minutes per output minute. At Railway's listed $0.000463 per vCPU-minute that is ≈ $0.0012 (0.12¢) of CPU per output minute, before memory. The proposal's placeholder `cloudRenderCentsPerOutputMinute: 4` is therefore very conservative; it stays marked `estimate` until measured on the Railway service itself.
- **Open:** cloud voice provider not chosen (placeholder 3¢ per 1,000 characters); no Stripe price is needed because credits are already sold.

## 6. Acceptance tests and evidence (2026-12-19, commit in section 8)

| Test | Result |
| --- | --- |
| `node --test tests/maestro.test.js` | 20/20 pass (includes a real 320×180 MP4 render with ffprobe duration check) |
| `npm test` (whole suite) | 596/596 pass |
| `next lint` on new code | No warnings or errors |
| `npm run build` with and without `NEXT_PUBLIC_CINEX_MAESTRO=on` | Both compile; `/maestro` 31.9 kB, `/api/maestro/memory` |
| Browser run (`next dev`, Playwright Chromium) | All five tabs work; plan → feedback re-plan; Toon Studio played to 4.1 s of 60.8 s; Academy lesson graded (+40 XP); Cloud quote 38 credits for 117 s. Only console error: local env has no Supabase URL (site-gate log), unrelated |
| Demo render: "One Package Job", 2 episodes, target 75 s | Ep 1 "Midnight, Otis's Place" 61.64 s, 1,479 frames, 22 shots; Ep 2 "No Return Address" 62.27 s, 1,495 frames, 21 shots; 1280×720, 24 fps, H.264 + AAC 44.1 kHz; −20.3 LUFS integrated; voice engine espeak-ng 1.51; external API calls 0; credits 0 |
| Continuity | Bible `bible_716dd5ef`; 0 continuity issues across both episodes |
| Render metering | Ep 1: 51.6 s wall / 110.7 s node CPU / 47.4 s ffmpeg CPU; Ep 2: 54.2 s / 121.0 s / 43.0 s |
| Demo file SHA-256 (as rendered) | ep1 `daca7394…8ba96161`, ep2 `28730383…12e820616`, joined `c0a175b6…ecb230b6` |

Demo files are in the project's shared files under `maestro-demo/` (the file store adds
metadata, so its copies hash differently; contents and durations are identical).

Reproduce: `node scripts/cinex-zero.mjs --premise "A bike courier discovers the package she is delivering is a talking robot cat that someone wants back." --cast "Juno Park:bike courier,Otis Bell:best friend,Mara Quinn:the landlord" --episodes 2 --seconds 75 --out out/demo`

## 7. Blockers, gaps and honest limits

1. **Staging (owner chose option b, 2026-12-19):** Railway service `maestro-staging`
   (`b4f02d6a-…`) in project sparkling-vibrancy, deploying branch `claude/project-thread-ust7kd`,
   with one variable only (`NEXT_PUBLIC_CINEX_MAESTRO=on`): no Stripe, Supabase, OpenAI,
   MUAPI or R2 settings. URL: https://maestro-staging-production-d19de6b8.up.railway.app/maestro.
   Sign-in, credits and the paid Director cannot work there by design.
   Verified 2026-12-19 23:25Z on commit ef0a1a9: all five tabs load and work in headless
   Chromium with no console errors; Toon Studio played; Academy grading and quotes work.
2. **Migration not applied.** `maestro_skill_memory` needs owner approval for prod; until then
   the memory API stays off and memory is per device.
3. **Directive text missing** (section 0); some directive items may not be covered.
4. Local Showrunner is template-based: good structure and continuity, limited line variety.
   Series beyond 2–3 episodes or episodes over ~120 s start replaying exchanges; the
   writers' room flags this (`fresh`). Cloud fix is built (AI Director writes fresh
   dialogue per episode, earlier lines sent as "avoid") but switched off and not yet run
   against the live Director: it needs OpenAI + Supabase, which the staging service
   deliberately does not have. First live test should be one paid call on the owner's
   at-cost admin account after merge, with the flag on.
5. No visual rig editor yet (rigs are generated or edited as JSON); no in-browser MP4 export
   (the browser previews; MP4 renders via the local CLI).
6. espeak-ng is not in the production Docker image (only matters for server-side rendering,
   which is not enabled).
7. Animation style is 2D toon only (6 set kits, 9 poses). No 3D, no AI-video hybrid shots yet.

## 8. Branches, commits and deployment log

| Date (UTC) | Branch | Commit | What | Deployed |
| --- | --- | --- | --- | --- |
| 2026-12-19 | `claude/project-thread-ust7kd` | 1de2f3f ([PR 137](https://github.com/Soundforgearena/Open-Generative-AI/pull/137)) | Maestro v1: libraries, renderer, page, tests, migration (unapplied), this tracker | No |

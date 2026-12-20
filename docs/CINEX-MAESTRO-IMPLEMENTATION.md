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
| ADR-10 | Characters v2: rebuilt renderer (`toon/character-art.js`), ~6-head proportions, outline + fill + cel-shade crescent, 4 views (front, three-quarter, side, back), 14 expressions, 6 hand poses; rig schema v2 adds build, face, wardrobe, voice accent/delivery, acting, references | Owner rejected v1 art (2026-12-19) and supplied studio model-sheet examples. |
| ADR-11 | Characters come three ways: built-in (free, code-drawn), AI-designed by the Director (`maestro_character`, priced first), or uploaded by the creator (stays on device in IndexedDB, rights confirmation required) | Owner: "These can be generated by AI or uploaded by user." |
| ADR-12 | Unique looks: look vector + weighted distance (`MIN_LOOK_DISTANCE` 4) + quantised fingerprint; server registry `maestro_character_looks` stores only fingerprint and vector; famous character names blocked | Owner: no two creators get the same character, no copyrighted characters. |
| ADR-13 | Free render runs in the browser (WebCodecs H.264 + AAC/Opus, mp4-muxer MIT); customers never see command-line steps | Owner: "Why is this showing?" (CLI box). |
| ADR-14 | New flags: `CINEX_MAESTRO_LOOKS` + `NEXT_PUBLIC_CINEX_MAESTRO_LOOKS` (registry); Director modes `maestro_concept`, `maestro_character` share the existing `CINEX_MAESTRO_DIRECTOR` flags | Merge stays behaviour-neutral. |
| ADR-15 | **Owner decision 2026-12-20: finished episodes are AI video; the code-drawn cartoon is a free storyboard preview.** Maestro hands the plan to the existing Studio series pipeline (`/api/maestro/studio`, flag `CINEX_MAESTRO_STUDIO` + `NEXT_PUBLIC_CINEX_MAESTRO_STUDIO`). Sending is free; every still and take is priced and confirmed in the Studio exactly as today | Owner: robotic voices and puppet animation were not acceptable; only AI video reaches the reference quality. |
| ADR-16 | Animated render style: `visual_identity.render_style = 'animated'` (set only by the Maestro hand-off) swaps the live-action still prompt, still check, video motion rule and take check for animation versions (`lib/generation/render-style.js`). Projects without the field are byte-for-byte unchanged (tested) | The Studio was hard-wired to photoreal ("real skin with pores"), which would turn a cartoon into live action. |
| ADR-17 | Cast sheet as the picture reference: the server draws one sheet of the whole cast from the saved rigs (sharp) and stores it in R2; `resolveCastReference` uses it for animated projects instead of the first approved still. Same existing price as cast-matched stills | Characters match from the first scene, with no upload from the creator's device. |
| ADR-18 | Natural voices: Kokoro-82M (Apache-2.0) runs on the creator's device. Engine (`public/vendor/kokoro/kokoro.web.js`, 2 MB) and its ONNX WebAssembly runtime (pinned devDependency `onnxruntime-web`, copied by `scripts/vendor-voice-runtime.mjs` at build) are served from our site; only model files (92 MB, once, cached) come from Hugging Face, allowed in CSP on `/maestro` only. Node render uses `kokoro-js` when installed, else espeak-ng, else toon voice | Free, no API, no account; replaces espeak. |
| ADR-19 | Final (acted) voices: ElevenLabs Text to Dialogue v3 through MUAPI (existing provider, no new account). One request per scene with all its lines (natural back-and-forth), v3 audio tags from each line's expression, split back into lines at the pauses (`splitTurns`). Server route `/api/maestro/voices` (flag `CINEX_MAESTRO_VOICES`, UI `NEXT_PUBLIC_CINEX_MAESTRO_VOICES`): reserve max in purchased credits, settle at MUAPI's reported `cost.amount_usd` plus the 67.5% target margin, capped at the max, released if nothing records; at cost for super admins. Kokoro stays as the free **draft voice**, labelled as such everywhere (owner 2026-12-20) | Owner: Kokoro "not natural"; chose free draft + paid final |
| ADR-20 | No draft voices (owner 2026-12-20: "it will put people off"). Kokoro removed from the browser (engine, vendored runtime, CSP allowance, build step). Free preview = subtitles + music; the only voice anyone hears is the final acted voice | Owner |
| ADR-21 | One step (owner: "don't have too many steps"). With `CINEX_MAESTRO_VOICES=on`, "Send to the Studio" records every scene's voices (one reservation for the whole show), splits them into lines, builds each episode as one scene per speaking turn (`studioVoicedEpisodePlan`: establishing wide, then the speaker in their own shot; ≤12 scenes, merges shortest same-scene turns if needed), writes the episode's dialogue track to storage (`visual_identity.dialogue_track`, not a project asset, so exports don't lay it under the cut) and sets each speaking scene `lip_sync` + its window. The Studio's existing one-step performance path (Kling Avatar 2.0 Pro) then lip-syncs each speaking scene to that slice; vocal separation is skipped for it; animated scenes get a talking prompt instead of the singing one. Released if any scene's voice fails twice | Owner |
| ADR-22 | Animated look = modern Japanese TV anime (owner's reference video, 2026-12-20): crisp line art, cel shading, lush hand-painted backgrounds, cinematic angles, dynamic action with speed lines and energy effects. Style only; original characters (the reference shows an existing franchise character, which is not copied). The code-drawn cast sheet is no longer sent as the picture reference (it pulled the look back to flat toon art); each character's first approved still is the reference | Owner |
| ADR-23 | "Make my cartoon" (owner 2026-12-20: reference images in, cartoon out, story written by the creator or the AI Director): new first tab `components/maestro/QuickCartoon.js`. Cast (name, who they are, voice, up to 3 reference pictures, rights confirmation) + story (own storyline, or AI Director `maestro_concept` from an idea) + episodes/length/quality/shape. "See the price" (Studio estimate incl. voices + Director prices) then "Make my cartoon": Director concept → Showrunner plan with the creator's saved preferences → Director dialogue per episode → `/api/maestro/studio` create (voices recorded; pictures composed into one labelled reference sheet, `lib/maestro/reference-sheet.js`, stored in R2 as `visual_identity.cast_sheet`) → opens the Studio with `make=1`, which opens "Make my episode" with its exact price for one confirming tap | Owner |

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
| Characters v2 + Character Studio | `lib/maestro/toon/character-art.js`, `lib/maestro/character-package.js`, `components/maestro/CharacterStudio.js` | Done: editor (presets, Surprise me, Give me options, body/face/hair/outfit/wardrobe/voice/acting), package sheets (model, turnaround, 14 expressions, mouth shapes, hands, poses, wardrobe), JSON package | Tests 23–25; `maestro-demo/v2/characters/*` |
| AI Director on Maestro page | `lib/maestro/director-concept.js`, `/api/director` modes `maestro_concept`, `maestro_character` | Done in code, **off**. Strict JSON schemas; briefs forbid real people, existing characters, brands. Live call **unverified** | Tests 27–28 |
| Unique, non-copyrighted looks | `lib/maestro/uniqueness.js`, `app/api/maestro/looks/route.js`, migration `20261219235500_maestro_character_looks.sql` | Done in code, **off** until migration applied; local option generation works now | Test 26 |
| Download my video (browser) | `lib/maestro/zero/browser-render.js` | Done: one button, progress, cancel; no developer steps shown | Playwright run below |
| Studio hand-off + animated mode | `lib/maestro/studio-handoff.js`, `app/api/maestro/studio/route.js`, `lib/generation/render-style.js`, edits in `lib/music/likeness.js`, `lib/generation/{still-job,video-tiers,take-quality}.js`, `app/api/generate/route.js`, `app/api/jobs/[requestId]/route.js` | Done in code, **off**. Never run against Supabase/MUAPI (no paid renders by Claude, owner rule) | Tests 32–34 |
| Natural voices | `lib/maestro/voices.js`, `lib/maestro/zero/natural-voice-browser.js`, `lib/maestro/zero/render.js`, `middleware.js` (CSP, `/maestro` only) | Done | Tests 30–31; browser + Node renders below |
| Final voices (paid) | `lib/maestro/cloud-voices.js`, voice table in `lib/maestro/voices.js`, `app/api/maestro/voices/route.js`, `lib/maestro/zero/final-voice-browser.js`, `voicesFromSceneTakes` in browser-render | Done in code, **off**. Live MUAPI call **never run** (no key or MUAPI access in the dev container; needs the owner's go-ahead) | Tests 35–36; browser screenshot |

## 5. Pricing proposal (for owner + ChatGPT review — not live)

- **ZERO (local):** 0 credits, $0 external cost, always. Paid cloud items are refused in ZERO and listed as warnings.
- **Cloud:** new items priced from cost: `credits = ceil(cost / (NET_CENTS_PER_CREDIT × (1 − margin)))`, floored at cost; default margin = existing target 67.5%.
- **Hybrid:** local render + chosen cloud items; default margin 65% (existing minimum).
- **Existing priced items** (AI video tiers, Director, exports) pass through with their current credits, unchanged.
- **Safeguards:** per-job cap 2,500 credits, daily cap 6,000, confirmation at ≥150, balance check; never below cost. All configurable.
- **Measured operating cost (CINEX ZERO render, this dev container, 4 vCPU Xeon 2.1 GHz):** episode 1 used 110.7 s node CPU + 47.4 s ffmpeg CPU for 61.6 s of 720p24 output ≈ 2.6 vCPU-minutes per output minute. At Railway's listed $0.000463 per vCPU-minute that is ≈ $0.0012 (0.12¢) of CPU per output minute, before memory. The proposal's placeholder `cloudRenderCentsPerOutputMinute: 4` is therefore very conservative; it stays marked `estimate` until measured on the Railway service itself.
- **Cloud voice:** ElevenLabs v3 dialogue on MUAPI, list $0.10 per 1,000 characters (2026-12-20; one MUAPI page says per generation, so the reservation covers 10¢ per scene). Charged at MUAPI's reported cost + margin. A typical 60 s episode (~900 characters) ≈ 9¢ cost ≈ 28 credits. To be confirmed on the first live call. No Stripe price is needed because credits are already sold.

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
| **Round 2 (2026-12-20)** `npm test` | 605/605 pass; `node --test tests/maestro.test.js` 29/29; lint clean on maestro dirs + director route |
| Build with `NEXT_PUBLIC_CINEX_MAESTRO=on NEXT_PUBLIC_CINEX_MAESTRO_DIRECTOR=on` | Compiles; `/maestro` 60.1 kB; `/api/maestro/looks` |
| Browser "Download my video" (headless Chromium) | Ep 1 MP4 in 55.75 s: H.264 1280×720 24 fps, 62.29 s, Opus 48 kHz (headless Chromium lacks AAC; real Chrome/Safari use AAC); no console errors |
| Character Studio layout | Desktop 1280 and iPhone 13 (390) with no horizontal scroll |
| Uniqueness | Copy and rename refused; random pairs p1 distance 8.3, median 14; options pairwise distinct; "Homer Simpson", "Mario" blocked, "Mario Lopez" allowed |
| Demo v2 render (new characters) | Ep 1 62.54 s / 1,501 frames / 68.7 s wall; Ep 2 63.41 s / 1,522 frames / 81.5 s wall; espeak-ng; 0 API calls; 0 credits. Files in `maestro-demo/v2/` |
| **Round 3 (2026-12-20)** `npm test` | 610/610 pass; `tests/maestro.test.js` 34/34; lint: no errors |
| Kokoro in Node (this container, 4 vCPU) | Model load 2.7 s; 3 lines in 1.6–2.9 s each; demo ep 1 66.34 s / 1,592 frames / 97 s wall, ep 2 66.38 s / 97.1 s wall; voice engine `kokoro`. One-time model download from Hugging Face (not a generation API, $0) |
| Kokoro in the browser (headless Chromium, `next start`) | First attempt blocked by CSP, then by the CDN runtime: fixed (CSP on `/maestro`, runtime self-hosted). Final run: 92 MB model download, 19 lines recorded in ~115 s (WASM, no GPU), 58.6 s preview MP4 in 164 s total, 0 console errors |
| Hand-off converter | Demo plan → 9 + 9 Studio scenes of 6–10 s (68 s / 69 s vs 68 s estimated); every scene passes `normalizeDirectorPlan`; cards include look, outfit and voice |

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
5. Character Studio and in-browser MP4 export are built (round 2). The browser video uses the
   built-in toon voice with subtitles (browser speech cannot be recorded); fully spoken voices
   need the local render or a future cloud voice.
8. Code-drawn characters reach a clean TV-cartoon standard, not a hand-drawn studio sheet.
   AI-made reference *images* (identity conditioning for generative video) are not built yet;
   AI-designed rigs and creator uploads are.
12. Voiced hand-off never run live. Unverified until the first live test: that MUAPI's dialogue v3 output and cost fields match the documented schema, that the ElevenLabs voice ids are valid on MUAPI, and that Kling Avatar animates a 2D cartoon face well (it is tuned for realistic faces). Two-speaker scenes (only when an episode needs more than 12 scenes) lip-sync one face. Episodes over ~90 s hit the 12-scene limit.
10. Studio hand-off never run end to end (needs Supabase + R2 + the owner's go-ahead for paid stills/takes). First live test: owner's at-cost admin account, one short episode on Budget tier.
11. Browser voices on phones: WASM speech is slow on older phones (~6 s per line here); the preview falls back to cartoon voices if the model can't load.
9. `maestro_character_looks` migration not applied (owner approval needed); until then the
   uniqueness check is per device only.
6. espeak-ng is not in the production Docker image (only matters for server-side rendering,
   which is not enabled).
7. Animation style is 2D toon only (6 set kits, 9 poses). No 3D, no AI-video hybrid shots yet.

## 8. Branches, commits and deployment log

| Date (UTC) | Branch | Commit | What | Deployed |
| --- | --- | --- | --- | --- |
| 2026-12-19 | `claude/project-thread-ust7kd` | 1de2f3f ([PR 137](https://github.com/Soundforgearena/Open-Generative-AI/pull/137)) | Maestro v1: libraries, renderer, page, tests, migration (unapplied), this tracker | No |

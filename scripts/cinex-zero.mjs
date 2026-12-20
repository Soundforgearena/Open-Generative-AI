#!/usr/bin/env node
// CINEX ZERO: plan and render an animated toon episode on this machine,
// with no generation API fees.
//
//   node scripts/cinex-zero.mjs --premise "A bike courier discovers ..." \
//     --cast "Juno Park:bike courier,Otis Bell:best friend,Mara Quinn:the landlord" \
//     --seconds 75 --episodes 1 --out out/zero-demo
//
// Options: --plan plan.json (render an existing plan), --episode N,
// --width 1280 --height 720 --fps 24, --memory path (skill memory JSON),
// --title, --object, --goal, --genre, --seed, --plan-only.

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import fs from 'node:fs/promises';
import path from 'node:path';
import { planProduction } from '../lib/maestro/showrunner.js';
import { buildBible, bibleSheetSvg } from '../lib/maestro/production-bible.js';
import { characterPackage, characterSheetSvg } from '../lib/maestro/character-package.js';
import { createFileStore } from '../lib/maestro/skill-memory.js';
import { quoteProduction } from '../lib/maestro/pricing.js';
import { renderEpisode } from '../lib/maestro/zero/render.js';

function args(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (!a.startsWith('--')) continue;
    const key = a.slice(2);
    const next = argv[i + 1];
    if (!next || next.startsWith('--')) out[key] = true;
    else {
      out[key] = next;
      i += 1;
    }
  }
  return out;
}

const opts = args(process.argv.slice(2));
const outDir = path.resolve(opts.out || 'out/cinex-zero');
await mkdir(outDir, { recursive: true });
const sharp = (await import('sharp')).default;

const memoryStore = createFileStore(path.resolve(opts.memory || path.join(outDir, 'skill-memory.json')), fs);
const memory = await memoryStore.load('local');

let plan;
if (opts.plan) {
  plan = JSON.parse(await readFile(opts.plan, 'utf8'));
} else {
  const cast = String(opts.cast || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => {
      const [name, role] = s.split(':');
      return { name: name?.trim(), role: role?.trim() };
    });
  plan = planProduction(
    {
      premise: opts.premise,
      title: opts.title,
      genre: opts.genre,
      episodes: Number(opts.episodes) || 1,
      episodeSeconds: Number(opts.seconds) || 75,
      object: opts.object,
      goal: opts.goal,
      seed: opts.seed,
      cast,
    },
    { memory },
  );
}
await writeFile(path.join(outDir, 'plan.json'), JSON.stringify(plan, null, 2));

const bible = buildBible(plan);
await writeFile(path.join(outDir, 'production-bible.json'), JSON.stringify(bible, null, 2));
await sharp(Buffer.from(bibleSheetSvg(bible))).png().toFile(path.join(outDir, 'production-bible.png'));
for (const c of bible.characters) await sharp(Buffer.from(characterSheetSvg(c.rig))).png().toFile(path.join(outDir, `character-${c.id}.png`));
// The full character package (turnaround, expressions, mouth shapes, hands,
// poses, wardrobe) for every cast member, drawn from the same rigs.
await mkdir(path.join(outDir, 'characters'), { recursive: true });
for (const c of plan.cast) {
  const pkg = characterPackage({ rig: c.rig, asset_id: c.asset_id, version: c.asset_version });
  for (const [sheet, svg] of Object.entries(pkg.sheets)) await sharp(Buffer.from(svg)).png().toFile(path.join(outDir, 'characters', `${c.id}-${sheet}.png`));
  const { sheets, ...meta } = pkg;
  void sheets;
  await writeFile(path.join(outDir, 'characters', `${c.id}-package.json`), JSON.stringify(meta, null, 2));
}

const quote = quoteProduction(plan, { mode: 'zero' });
await writeFile(path.join(outDir, 'quote-zero.json'), JSON.stringify(quote, null, 2));
console.log(`Plan ${plan.id}: "${plan.series.title}", ${plan.episodes.length} episode(s); writers' room score ${plan.review.score}/100`);
for (const c of plan.review.checks.filter((x) => !x.passed)) console.log(`  note: ${c.rule} ${c.note}`);
console.log(`ZERO quote: ${quote.total_credits} credits, external cost $${(quote.external_cost_cents / 100).toFixed(2)}`);

if (!opts['plan-only']) {
  const episodes = opts.episode ? [Number(opts.episode)] : plan.episodes.map((e) => e.number);
  for (const n of episodes) {
    const manifest = await renderEpisode(plan, {
      episode: n,
      outDir,
      width: Number(opts.width) || 1280,
      height: Number(opts.height) || 720,
      fps: Number(opts.fps) || 24,
      sharp,
      onProgress: (p) => {
        if (p.stage === 'frames') process.stdout.write(`\r  episode ${n}: frame ${p.done}/${p.total}`);
        else console.log(`  episode ${n}: ${p.stage}${p.engine ? ` (${p.engine})` : ''}`);
      },
    });
    process.stdout.write('\n');
    console.log(`  wrote ${path.join(outDir, manifest.output.video)} — ${manifest.output.seconds}s, ${manifest.output.frames} frames, ${manifest.metering.wall_seconds}s wall, external API calls: ${manifest.external_api_calls}`);
    await memoryStore.record('local', { type: 'render_finished', data: { seconds: manifest.output.seconds } });
  }
}

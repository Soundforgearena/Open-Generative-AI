import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseSignText, signWords, suggestedSignWords, textRule, TEXT_MOTION_RULE } from '../lib/director/signage.js';
import { buildProviderPrompt } from '../lib/studio/studio-model.js';
import { keyframePrompt, likenessMotionPrompt, makeKeyframe, makeStill, stillPrompt, FaceMismatchError, StillQualityError } from '../lib/music/likeness.js';
import { beatDancePrompt } from '../lib/music/beat-dance.js';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('signs get real words that fit the place, or the creator\'s own', () => {
  // Nothing asked for: no writing at all (prevents invented lettering).
  assert.deepEqual(signWords('Caribbean street party at night'), []);
  assert.deepEqual(signWords('a hospital corridor'), []);
  assert.match(textRule([]), /no readable writing anywhere/);
  assert.deepEqual(suggestedSignWords('a hospital corridor'), ['EMERGENCY', 'EXIT']);
  // Words the description puts on a sign are used exactly.
  assert.deepEqual(signWords('a neon bar sign reading "RUM BAR" over the door'), ['RUM BAR']);
  assert.deepEqual(signWords('She says "Run" and leaves'), []);
  // The server keeps the Studio's no-writing choice.
  assert.deepEqual(signWords(`scene. ${textRule([])}`), []);
  assert.deepEqual(signWords('club', 'Act Normal Now, Rum Bar'), ['Act Normal Now', 'Rum Bar']);
  assert.deepEqual(parseSignText('a,b,c,d'), ['a', 'b', 'c']);
  assert.equal(parseSignText('<script>x').includes('<'), false);
  // The server reuses the words the Studio already wrote into the prompt.
  assert.deepEqual(signWords(`scene. ${textRule(['Act Normal Now'])}`), ['Act Normal Now']);
});

test('every prompt path carries the real-writing rule (music videos and episodes)', () => {
  const p = buildProviderPrompt({ prompt: 'A rainy police precinct', controls: {}, style: 'noir' });
  assert.match(p, /Writing in frame: no readable writing anywhere/);
  assert.match(p, /Never invented letters, gibberish/);
  assert.ok(p.includes(TEXT_MOTION_RULE));
  assert.match(buildProviderPrompt({ prompt: 'x', controls: {}, signText: 'Act Normal Now' }), /"Act Normal Now"/);
  for (const s of [stillPrompt('street party'), keyframePrompt('street party', { singing: true })]) {
    assert.match(s, /Writing in frame:/);
    assert.doesNotMatch(s, /No text,/);
  }
  assert.ok(likenessMotionPrompt('x').includes(TEXT_MOTION_RULE));
  assert.match(beatDancePrompt({ scenePrompt: 'x'.repeat(5000) }), /writing stay exactly as in the first frame/);
});

function fakeMuapi(prompts = []) {
  let n = 0;
  globalThis.fetch = async (url, init) => {
    if (String(url).includes('/predictions/')) return new Response(JSON.stringify({ status: 'completed', outputs: [`https://cdn/x${n}.jpg`] }));
    try { prompts.push(JSON.parse(init?.body || '{}').prompt || ''); } catch { prompts.push(''); }
    n += 1;
    return new Response(JSON.stringify({ request_id: `r${n}` }));
  };
}

test('gibberish writing is retried once, then refunded', async () => {
  const realFetch = globalThis.fetch;
  process.env.MUAPI_POLL_MS = '1';
  try {
    fakeMuapi();
    let calls = 0;
    const url = await makeStill({ base: 'https://m', apiKey: 'k', scenePrompt: 'street party', aspectRatio: '16:9', check: async () => (++calls > 1 ? { ok: true } : { ok: false, textOk: false, textIssue: 'TEMIS' }) });
    assert.ok(url);
    assert.equal(calls, 2);
    fakeMuapi();
    await assert.rejects(makeStill({ base: 'https://m', apiKey: 'k', scenePrompt: 'x', aspectRatio: '16:9', check: async () => ({ ok: false, textOk: false, textIssue: 'TEMIS' }) }), StillQualityError);
    fakeMuapi();
    const args = { base: 'https://m', apiKey: 'k', asset: { id: 'a', name: 'A' }, scenePrompt: 'x', aspectRatio: '16:9', resolution: '720p', signedPhotoUrl: 'https://p' };
    await assert.rejects(makeKeyframe({ ...args, check: async () => ({ ok: false, faceOk: true, textOk: false, textIssue: 'TEMIS' }) }), StillQualityError);
    fakeMuapi();
    await assert.rejects(makeKeyframe({ ...args, check: async () => ({ ok: false, faceOk: false, textOk: true, reason: 'different person' }) }), FaceMismatchError);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('checks, refunds and the Director all enforce real writing', () => {
  const lk = read('lib/music/likeness.js');
  assert.match(lk, /text_ok: \{ type: 'boolean' \}/);
  assert.match(lk, /export async function checkStill/);
  assert.match(read('lib/generation/still-job.js'), /StillQualityError \? 'text_quality'/);
  assert.match(read('app/api/generate/route.js'), /providerError instanceof StillQualityError/);
  assert.match(read('app/api/director/route.js'), /Keep readable writing out of shots.*a sign reading "WORD"/);
  assert.match(read('lib/director-actions.js'), /correctly spelled and makes sense/);
  assert.match(read('app/api/projects/[id]/route.js'), /next\.sign_text/);
  assert.match(read('components/studio/Studio.js'), /Words on signs/);
});

test('writing that fails twice gets a third try with no writing at all', async () => {
  const realFetch = globalThis.fetch;
  process.env.MUAPI_POLL_MS = '1';
  try {
    const prompts = [];
    fakeMuapi(prompts);
    let calls = 0;
    const url = await makeStill({ base: 'https://m', apiKey: 'k', scenePrompt: stillPrompt('a midnight alley'), aspectRatio: '16:9',
      check: async () => (++calls > 2 ? { ok: true } : { ok: false, textOk: false, textIssue: 'PHMRRNMCY' }) });
    assert.ok(url);
    assert.equal(calls, 3);
    assert.match(prompts[1], /writing in the last attempt was not real \(PHMRRNMCY\)/);
    assert.match(prompts[2], /show no writing anywhere/);
    assert.doesNotMatch(prompts[2], /Writing in frame:/);
    // A hands problem gets a simpler-hands third try, then is reported.
    const anatomyPrompts = [];
    fakeMuapi(anatomyPrompts);
    let faceCalls = 0;
    await assert.rejects(makeStill({ base: 'https://m', apiKey: 'k', scenePrompt: 'x', aspectRatio: '16:9',
      check: async () => { faceCalls += 1; return { ok: false, textOk: true, malformed: true, reason: 'extra finger' }; } }),
    (e) => e instanceof StillQualityError && e.url === null);
    assert.equal(faceCalls, 3);
    assert.match(anatomyPrompts[2], /hands relaxed and simple/);
    // Only background writing still off after three tries: the last frame is
    // handed back so the creator is not blocked.
    fakeMuapi();
    await assert.rejects(makeStill({ base: 'https://m', apiKey: 'k', scenePrompt: 'x', aspectRatio: '16:9',
      check: async () => ({ ok: false, textOk: false, malformed: false, textIssue: 'OBHI' }) }),
    (e) => e instanceof StillQualityError && /^https:\/\/cdn\//.test(e.url));
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('when only the writing is wrong, the frame itself is edited to fix the lettering', async () => {
  const realFetch = globalThis.fetch;
  process.env.MUAPI_POLL_MS = '1';
  try {
    const bodies = [];
    let n = 0;
    globalThis.fetch = async (url, init) => {
      if (String(url).includes('/predictions/')) return new Response(JSON.stringify({ status: 'completed', outputs: [`https://cdn/x${n}.jpg`] }));
      bodies.push({ url: String(url), body: JSON.parse(init?.body || '{}') });
      n += 1;
      return new Response(JSON.stringify({ request_id: `r${n}` }));
    };
    let calls = 0;
    const url = await makeStill({ base: 'https://m', apiKey: 'k', scenePrompt: 'a midnight alley', aspectRatio: '16:9',
      check: async () => (++calls > 3 ? { ok: true } : { ok: false, textOk: false, malformed: false, textIssue: 'OBHI' }) });
    assert.equal(calls, 4);
    assert.equal(url, 'https://cdn/x4.jpg');
    const edit = bodies[3];
    assert.match(edit.url, /nano-banana-2-edit/);
    assert.deepEqual(edit.body.images_list, ['https://cdn/x3.jpg']);
    assert.match(edit.body.prompt, /Change ONLY the writing \(OBHI\)/);
    assert.match(edit.body.prompt, /be completely blank, with no letters at all/);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('the lettering fix is quoted up front and charged only when it runs', async () => {
  const { LETTERING_FIX_CREDITS } = await import('../lib/music/likeness.js');
  assert.equal(LETTERING_FIX_CREDITS, 12);
  const job = read('lib/generation/still-job.js');
  // Customers pay LETTERING_FIX_CREDITS; super admins pay its cost (lib/generation/lettering-fix.js).
  assert.match(job, /lettering_fix_credits: fixCredits\(atCost\)/);
  assert.match(job, /max_credits: q\.credits \+ fixCredits\(atCost\)/);
  assert.match(job, /Number\(body\.confirmed_max_credits\) < maxCredits/);
  assert.match(job, /p_max_reservation_credits: maxCredits/);
  assert.match(job, /const charged = q\.credits \+ \(letteringFixed \? fixCredits\(atCost\) : 0\)/);
  assert.match(job, /p_settled_credits: charged/);
  // Revenue is recognized from credits_reserved, which ends as the real charge.
  assert.match(job, /credits_reserved: q\.credits,/);
  assert.match(job, /credits_reserved: charged \}/);
  const studio = read('components/studio/Studio.js');
  assert.match(studio, /const most = Number\(q\.credits_required\) \+ fix/);
  assert.match(studio, /charged only if its sign lettering has to be corrected/);
});

test('makeStill reports when the lettering edit was used', async () => {
  const realFetch = globalThis.fetch;
  process.env.MUAPI_POLL_MS = '1';
  try {
    fakeMuapi();
    let calls = 0; let fixed = 0;
    await makeStill({ base: 'https://m', apiKey: 'k', scenePrompt: 'x', aspectRatio: '16:9', onLetteringFix: () => { fixed += 1; },
      check: async () => (++calls > 3 ? { ok: true } : { ok: false, textOk: false, malformed: false, textIssue: 'OBHI' }) });
    assert.equal(fixed, 1);
    fakeMuapi();
    fixed = 0;
    await makeStill({ base: 'https://m', apiKey: 'k', scenePrompt: 'x', aspectRatio: '16:9', onLetteringFix: () => { fixed += 1; }, check: async () => ({ ok: true }) });
    assert.equal(fixed, 0);
  } finally {
    globalThis.fetch = realFetch;
  }
});

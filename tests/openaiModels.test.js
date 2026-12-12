import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { DIRECTOR_DEFAULT_MODEL, REWRITE_DEFAULT_MODEL, directorModel, liveModel, rewriteModel } from '../lib/openai-models.js';
import { ratesFor, maxDirectorCredits } from '../lib/billing/director-pricing.js';

test('retired OpenAI models are never sent, even if Railway still names them', () => {
  assert.equal(directorModel({}), 'gpt-6.2-sol');
  assert.equal(directorModel({ OPENAI_DIRECTOR_MODEL: 'gpt-5' }), 'gpt-6.2-sol');
  assert.equal(directorModel({ OPENAI_DIRECTOR_MODEL: ' gpt-5 ' }), 'gpt-6.2-sol');
  assert.equal(directorModel({ OPENAI_DIRECTOR_MODEL: 'o3' }), 'gpt-6.2-sol');
  assert.equal(directorModel({ OPENAI_DIRECTOR_MODEL: 'gpt-6-sol' }), 'gpt-6-sol');
  assert.equal(rewriteModel({}), 'gpt-6.1-terra');
  assert.equal(rewriteModel({ OPENAI_SAFE_REWRITE_MODEL: 'gpt-5-mini' }), 'gpt-6.1-terra');
  assert.equal(liveModel('', 'x'), 'x');
});

test('the default models have rate cards, so Director prices are not guessed', () => {
  for (const model of [DIRECTOR_DEFAULT_MODEL, REWRITE_DEFAULT_MODEL]) assert.equal(ratesFor(model).known, true, model);
  assert.ok(maxDirectorCredits('assist', DIRECTOR_DEFAULT_MODEL) > 0);
});

test('no code path still defaults to a retired model', async () => {
  for (const path of ['app/api/director/route.js', 'app/api/pricing/route.js', 'lib/moderation/alternative.js', 'components/studio/StudioDirector.js', 'lib/music/likeness.js']) {
    const src = await readFile(new URL(`../${path}`, import.meta.url), 'utf8');
    assert.doesNotMatch(src, /\|\| 'gpt-5(-mini)?'/, path);
    assert.doesNotMatch(src, /\('assist', 'gpt-5'\)/, path);
  }
});

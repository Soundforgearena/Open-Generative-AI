import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { titleFromIdea } from '../lib/studio/title-from-idea.js';

const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');

test('an idea names the project when the title is left empty', () => {
  assert.equal(titleFromIdea('  two sisters find a hidden letter that changes everything.'), 'Two sisters find a hidden letter');
  assert.equal(titleFromIdea('A heist.'), 'A heist');
  assert.equal(titleFromIdea(''), '');
});

test('the Studio opens in Simple view with one guided next step', () => {
  const s = read('components/studio/Studio.js');
  assert.match(s, /const ADVANCED_KEY = 'cinex-studio-advanced-v1'/);
  assert.match(s, /const \[advanced, setAdvanced\] = useState\(false\)/);
  for (const step of ['describe', 'picture', 'approve', 'move', 'working', 'done']) assert.match(s, new RegExp(`${step}: `));
  assert.match(s, /\['Looks good, make it move', \(\) => approveAndAnimate\(scene\.id\)\]/);
  // Approving then animating still goes through the priced confirmation.
  assert.match(s, /setAnimateAfterApprove\(''\);\n      openGenerate\(\);/);
  // Extra controls stay available behind the switch.
  assert.match(s, /\{advanced && <Section icon=\{Icon\.Camera\} title="Camera"/);
  assert.match(s, /\{advanced && <div className="sx-shot sx-panel"/);
});

test('the start page asks one question; the rest has defaults', () => {
  const b = read('components/DemoProjectBuilder.js');
  assert.match(b, /What is your video about\?/);
  assert.match(b, /<details className="cinex-more-options">/);
  assert.match(b, /validateProjectInput\(effective\(\)\)/);
  assert.match(read('components/studio/StudioTour.js'), /cinex-studio-tour-v2/);
});

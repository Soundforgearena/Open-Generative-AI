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
  assert.match(s, /setOpenAfter\(null\);\n      openGenerate\(\);/);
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

test('a new or remade picture shows in the scene and leads to "make it move"', () => {
  const s = read('components/studio/Studio.js');
  assert.match(s, /function stillIsNewest\(keyframeUrl, keyframeAt, versions\)/);
  assert.match(s, /s\.still_pending \? \(s\.keyframe_approved \? 'move' : 'approve'\)/);
  assert.match(s, /\{scene\?\.still_pending \? \(\n\s+<img key=\{`\$\{scene\.id\}-still`\}/);
  assert.match(s, /keyframe_at: new Date\(\)\.toISOString\(\), still_pending: true, thumbnail_url: r\.keyframe_url/);
});

test('a new video replaces the old one in the scene and the finished episode', () => {
  const s = read('components/studio/Studio.js');
  assert.match(s, /async function adoptNewTakes\(ids, fresh\)/);
  assert.match(s, /updateScene\(id, \{ approve_version: version \}\)/);
  assert.equal((s.match(/await adoptNewTakes\(/g) || []).length, 3);
});

test('every finished scene can be remade, and an old download is flagged as out of date', () => {
  const s = read('components/studio/Studio.js');
  assert.match(s, /async function remakePicture\(id\)/);
  // Music videos remake; episodes get a priced redo (one price, one confirmation).
  assert.match(s, /\['Redo this scene', \(\) => openRedo\(scene\.id\)\] : \['Remake this scene', \(\) => remakePicture\(scene\.id\)\]/);
  assert.match(s, /extra: redoThis/);
  assert.match(s, /const finalCutStale = /);
  assert.match(s, /<dt>Video quality<\/dt>/);
  assert.doesNotMatch(s, /then press Generate\./);
});
test('made-up characters match the first approved picture unless the project turns it off', async () => {
  const { castMatchingOn, castStillPrompt } = await import('../lib/music/likeness.js');
  assert.equal(castMatchingOn({}), true);
  assert.equal(castMatchingOn(undefined), true);
  assert.equal(castMatchingOn({ match_characters: false }), false);
  const p = castStillPrompt('Mara climbs the lighthouse stairs at dusk.');
  assert.match(p, /keeps exactly the same face, age, skin tone, hair, build and outfit/);
  assert.match(p, /add no people the description does not mention/);
  assert.match(p, /This shot: Mara climbs the lighthouse stairs at dusk\./);
  const job = read('lib/generation/still-job.js');
  // Priced as an edit only when a signed reference exists; real faces win.
  assert.match(job, /const ref = likeness \? null : await resolveCastReference\(sceneId\);/);
  assert.match(job, /const cast = ref && refUrl \?/);
  assert.match(job, /const cost = edit \? keyframeCents\(res\)/);
  assert.match(job, /matches_characters: Boolean\(q\.cast\)/);
  assert.match(read('app/api/projects/[id]/route.js'), /typeof vi\.match_characters === 'boolean'/);
  assert.match(read('components/studio/Studio.js'), /Keep characters looking the same in every scene/);
});

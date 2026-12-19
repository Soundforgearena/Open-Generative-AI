import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');

test('only the owner can delete a project, and only once nothing is being made', () => {
  const route = read('../app/api/projects/[id]/route.js');
  const del = route.slice(route.indexOf('export async function DELETE'));
  assert.match(del, /ownedProject\(id, user, false, 'write'\)/);
  assert.match(del, /body\.confirm !== true/);
  assert.match(del, /status: 'in\.\(queued,running\)'/);
  assert.match(del, /status: 'eq\.generating'/);
  assert.match(del, /deleteRows\('projects', \{ id: `eq\.\$\{id\}`, owner_id: `eq\.\$\{user\.id\}` \}\)/);
});

test('scenes, takes and references go with the project; billing history stays', () => {
  const schema = read('../supabase/migrations/20260903160707_cinexvideo_creative_schema.sql');
  assert.equal((schema.match(/references public\.projects\(id\) on delete cascade/g) || []).length, 2);
  assert.match(schema, /scene_id uuid not null references public\.scenes\(id\) on delete cascade/);
  assert.match(schema, /project_id uuid references public\.projects\(id\) on delete set null/);
});

test('the client sends the confirmation and both screens ask first', () => {
  assert.match(read('../lib/cinexvideo-client.js'), /deleteProject = \(id\) => api\(`\/projects\/\$\{id\}`, \{ method: 'DELETE', body: \{ confirm: true \} \}\)/);
  const studio = read('../components/studio/Studio.js');
  assert.match(studio, /Delete this project/);
  assert.match(studio, /This cannot be undone/);
  assert.match(studio, /clearJournal\(id\)/);
  const dashboard = read('../app/dashboard/page.js');
  assert.match(dashboard, /Delete for good/);
  assert.match(dashboard, /setConfirmId\(draft\.id\)/);
});

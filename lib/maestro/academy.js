// Maestro Academy: short, hands-on lessons that teach showrunning and toon
// animation by grading the creator's own plan. Every grader is a pure
// function over a Showrunner plan (or a small input), so lessons work offline
// and progress is stored in skill memory.

import { arr } from './util.js';
import { estimateEpisodeSeconds, reviewPlan } from './showrunner.js';
import { estimateLineSeconds } from './toon/timeline.js';
import { quoteProduction } from './pricing.js';

const result = (checks) => {
  const passed = checks.filter((c) => c.ok).length;
  const score = Math.round((passed / Math.max(1, checks.length)) * 100);
  return { score, passed: score >= 70, feedback: checks.map((c) => `${c.ok ? '✓' : '✗'} ${c.msg}`) };
};

export const COURSES = [
  {
    id: 'showrunner-fundamentals',
    title: 'Showrunner Fundamentals',
    lessons: [
      {
        id: 'logline',
        title: 'Write a logline',
        xp: 40,
        teaches: 'A logline names who the story is about, what they want and what is in the way, in one sentence.',
        exercise: 'Type a premise of 35 words or fewer that names a character, a goal or object, and a problem.',
        grade: ({ plan }) => {
          const p = plan?.input?.premise || '';
          const words = p.split(/\s+/).filter(Boolean).length;
          return result([
            { ok: words > 5 && words <= 35, msg: `${words} words (aim for 6 to 35).` },
            { ok: /\b(a|an|the)\s+\w+/i.test(p), msg: 'Names a character or thing.' },
            { ok: /(discover|must|wants?|finds?|tries|has to|needs?|lose|steal|hid|secret|but)/i.test(p), msg: 'Has a want or a problem.' },
          ]);
        },
      },
      {
        id: 'cold-open',
        title: 'Hook them in 15 seconds',
        xp: 50,
        teaches: 'The cold open poses a question the audience needs answered. Get to it before they scroll away.',
        exercise: 'Plan an episode and make sure a question or surprise lands in the first scene.',
        grade: ({ plan }) => {
          const ep = plan?.episodes?.[0];
          const first = ep?.scenes?.[0];
          let t = 0;
          let hookAt = null;
          for (const l of arr(first?.lines)) {
            t += estimateLineSeconds(l.text) + 0.3;
            if (hookAt === null && /[?!]/.test(l.text)) hookAt = t;
          }
          return result([
            { ok: hookAt !== null, msg: hookAt !== null ? 'The first scene asks a question or lands a surprise.' : 'No question or surprise in the first scene.' },
            { ok: hookAt !== null && hookAt <= 15, msg: hookAt !== null ? `Hook lands at about ${Math.round(hookAt)}s.` : 'Hook timing unknown.' },
            { ok: first?.purpose === 'hook', msg: 'Scene one is built as a hook.' },
          ]);
        },
      },
      {
        id: 'character-bible',
        title: 'Characters who want things',
        xp: 50,
        teaches: 'Every character needs a goal and a flaw, and a locked look so they never drift between shots.',
        exercise: 'Give each cast member a goal and a flaw, and lock their look in the Production Bible.',
        grade: ({ plan }) =>
          result(arr(plan?.cast).flatMap((c) => [
            { ok: Boolean(c.goal), msg: `${c.short || c.name} has a goal.` },
            { ok: Boolean(c.flaw), msg: `${c.short || c.name} has a flaw.` },
            { ok: Boolean(c.asset_hash), msg: `${c.short || c.name}'s look is a locked asset.` },
          ])),
      },
      {
        id: 'scene-turns',
        title: 'Every scene turns',
        xp: 50,
        teaches: 'A scene earns its place when something changes: hope to setback, calm to alarm.',
        exercise: 'Review your episode: every scene should list a turn.',
        grade: ({ plan }) => result(arr(plan?.episodes?.[0]?.scenes).map((s) => ({ ok: Boolean(s.turn), msg: `Scene ${s.number} (${s.purpose}): ${s.turn || 'no turn'}` }))),
      },
      {
        id: 'cliffhanger',
        title: 'End on a question',
        xp: 40,
        teaches: 'Unless it is the finale, the last beat should leave something open so viewers come back.',
        exercise: 'Make a two-episode series and check episode one ends open.',
        grade: ({ plan }) => {
          const eps = arr(plan?.episodes);
          return result([
            { ok: eps.length >= 2, msg: `${eps.length} episode(s) planned (need 2+).` },
            ...eps.filter((e) => !e.finale).map((e) => ({ ok: arr(e.scenes).at(-1)?.purpose === 'cliffhanger', msg: `Episode ${e.number} ends on ${arr(e.scenes).at(-1)?.purpose}.` })),
          ]);
        },
      },
    ],
  },
  {
    id: 'toon-direction',
    title: 'Directing Animation',
    lessons: [
      {
        id: 'coverage',
        title: 'Wide, medium, close',
        xp: 50,
        teaches: 'Establish where we are with a wide, cover the talk with mediums and two-shots, and save close-ups for turns.',
        exercise: 'Check your shot list: each scene opens wide and no framing repeats three times running.',
        grade: ({ plan }) => {
          const scenes = arr(plan?.episodes?.[0]?.scenes);
          return result([
            ...scenes.map((s) => ({ ok: s.shots?.[0]?.framing === 'wide', msg: `Scene ${s.number} opens on a ${s.shots?.[0]?.framing}.` })),
            { ok: reviewPlan(plan).checks.filter((c) => c.id === 'coverage').every((c) => c.passed), msg: 'Framing varies shot to shot.' },
          ]);
        },
      },
      {
        id: 'pacing',
        title: 'Pacing to the clock',
        xp: 50,
        teaches: 'Short-form episodes live or die on runtime. Land within a quarter of your target.',
        exercise: 'Set a target length and adjust pacing until the estimate fits.',
        grade: ({ plan }) =>
          result(arr(plan?.episodes).map((e) => {
            const est = estimateEpisodeSeconds(e);
            return { ok: Math.abs(est - e.target_seconds) / e.target_seconds <= 0.25, msg: `Episode ${e.number}: ${Math.round(est)}s against ${e.target_seconds}s.` };
          })),
      },
      {
        id: 'lip-sync',
        title: 'Readable dialogue',
        xp: 40,
        teaches: 'Lines that run faster than about three words a second are hard to lip-sync and hard to read.',
        exercise: 'Keep every line readable.',
        grade: ({ plan }) => result(reviewPlan(plan).checks.filter((c) => c.id === 'readability').map((c) => ({ ok: c.passed, msg: c.note }))),
      },
    ],
  },
  {
    id: 'cinex-zero',
    title: 'Producing with CINEX ZERO',
    lessons: [
      {
        id: 'zero-budget',
        title: 'Make an episode for $0',
        xp: 60,
        teaches: 'Local toon rendering uses your own computer: no generation API fees. Cloud and hybrid add paid steps, priced up front.',
        exercise: 'Quote your episode in ZERO mode and confirm the external cost is zero.',
        grade: ({ plan }) => {
          const q = quoteProduction(plan, { mode: 'zero' });
          return result([
            { ok: q.external_cost_cents === 0, msg: `External generation cost: $${(q.external_cost_cents / 100).toFixed(2)}.` },
            { ok: q.total_credits === 0, msg: `Credits charged: ${q.total_credits}.` },
          ]);
        },
      },
    ],
  },
];

export function allLessons() {
  return COURSES.flatMap((c) => c.lessons.map((l) => ({ ...l, course: c.id, courseTitle: c.title })));
}

export function gradeLesson(lessonId, input) {
  const lesson = allLessons().find((l) => l.id === lessonId);
  if (!lesson) return { error: 'Unknown lesson.' };
  const r = lesson.grade(input || {});
  return { lesson: lesson.id, title: lesson.title, xp: lesson.xp, ...r };
}

/** Academy progress view for a memory profile. */
export function academyProgress(memory) {
  const lessons = allLessons();
  const done = lessons.filter((l) => memory?.lessons?.[l.id]?.score >= 70);
  return { completed: done.length, total: lessons.length, percent: Math.round((done.length / lessons.length) * 100), next: lessons.find((l) => !done.includes(l))?.id || null };
}
